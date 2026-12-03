from __future__ import annotations

from decimal import Decimal
import hashlib
from importlib.metadata import PackageNotFoundError, version as package_version
import json
import re

from django.conf import settings
from mql_audit import AuditOptions, audit_ir

from courses.models import CatalogVersion, Course
from worksheets.models import WorksheetMajor

from .catalog import ProgramAsset
from .models import AuditRun


# How many cached solver runs to keep per user (issue #126).
AUDIT_RUNS_PER_USER = 5

def _installed_version(name: str) -> str:
    try:
        return package_version(name)
    except PackageNotFoundError:  # pragma: no cover - only in unusual installs
        return "unknown"


# mql_audit (the solver) is installed from the mql-audit repo; pylibmql compiles
# the requirement IR. Either upgrading can change audit results.
SOLVER_VERSION = f"mql-audit={_installed_version('mql-audit')};pylibmql={_installed_version('pylibmql')}"


class AuditDataConflict(ValueError):
    pass


def normalize_code(department: str, number: str) -> str:
    return f"{department}{number}".replace(" ", "").upper()


def _course_codes(course: Course) -> list[str]:
    return sorted({
        normalize_code(code.department, code.number)
        for instance in course.courseinstance_set.all()
        for code in instance.course_codes.all()
    })


def _instance_codes(instance) -> list[str]:
    return sorted({
        normalize_code(code.department, code.number)
        for code in instance.course_codes.all()
    })


def build_catalog() -> tuple[dict, dict[int, list[str]]]:
    records_by_id = {}
    ranks_by_id = {}
    codes_by_course: dict[int, list[str]] = {}
    courses = Course.objects.prefetch_related(
        "distributionals", "course_tags", "courseinstance_set__course_codes"
    )
    for course in courses:
        codes = _course_codes(course)
        codes_by_course[course.pk] = codes
        if course.credits <= 0:
            continue
        latest_offering = max(
            (
                (instance.year, {"SP": 1, "SU": 2, "FA": 3}.get(instance.season, 0))
                for instance in course.courseinstance_set.all()
            ),
            default=(0, 0),
        )
        rank = (*latest_offering, course.pk)
        attributes = sorted(tag.name for tag in course.course_tags.all())
        distributionals = sorted(str(item) for item in course.distributionals.all())
        credits = int(Decimal(course.credits) * 2)
        for canonical_id in codes:
            match = re.match(r"^([^0-9]+)([0-9]+)", canonical_id)
            if match is None:
                raise AuditDataConflict(f"cannot normalize course code {canonical_id}")
            subject, digits = match.groups()
            if rank <= ranks_by_id.get(canonical_id, (-1, -1, -1)):
                continue
            records_by_id[canonical_id] = {
                "canonical_course_id": canonical_id,
                "subject": subject,
                "number": int(digits or 0),
                "code": canonical_id,
                "codes": codes,
                "credit_units": credits,
                "attributes": attributes,
                "distributions": distributionals,
                "format": course.format,
                "language": course.language or None,
                "source_course_id": course.pk,
            }
            ranks_by_id[canonical_id] = rank
    records = []
    for record in records_by_id.values():
        record.pop("source_course_id", None)
        records.append(record)
    return {"schema_version": "0.2.0", "credit_scale": 2, "courses": records}, codes_by_course


_catalog_memo: dict = {"version": None, "value": None}


def get_catalog(catalog_version: int) -> tuple[dict, dict[int, list[str]]]:
    """Return build_catalog(), rebuilding only when the course data version changes."""
    if _catalog_memo["version"] != catalog_version:
        _catalog_memo["value"] = build_catalog()
        _catalog_memo["version"] = catalog_version
    return _catalog_memo["value"]


def _year_of_study(selected: WorksheetMajor, worksheet_class) -> int:
    if worksheet_class.year_of_study_override:
        return worksheet_class.year_of_study_override
    class_year = selected.worksheet.user.class_year
    if not class_year:
        raise AuditDataConflict("class year is required to derive year of study")
    semester = worksheet_class.worksheet_semester
    academic_year_end = semester.year + (1 if semester.season == "FA" else 0)
    year = 4 - (class_year - academic_year_end)
    if year not in {1, 2, 3, 4}:
        raise AuditDataConflict(
            f"cannot derive year of study for worksheet class {worksheet_class.pk}"
        )
    return year


def _custom_course_code(custom: dict) -> str:
    return f"{custom['code'] or custom['title']}*"


def build_transcript(selected: WorksheetMajor, codes_by_course: dict[int, list[str]]) -> dict:
    approvals = {
        item.worksheet_class_id: item.approved_for
        for item in selected.attempt_approvals.all()
    }
    attempts = []
    classes = selected.worksheet.userworksheetsemester_set.filter(
        is_completed=True
    ).prefetch_related(
        "userworksheetclass_set__course",
        "userworksheetclass_set__course_instance__course",
        "userworksheetclass_set__course_instance__course_codes",
    )
    for semester in classes:
        for item in semester.userworksheetclass_set.all():
            custom = item.custom_course
            course = None if custom else item.course or item.course_instance.course
            possible = [f"CUSTOM{item.pk}"] if custom else (
                _instance_codes(item.course_instance)
                if item.course_instance_id
                else codes_by_course.get(course.pk, [])
            )
            enrolled = possible[0] if custom else item.enrolled_course_code.replace(" ", "").upper()
            if not enrolled:
                if not possible:
                    raise AuditDataConflict(
                        f"worksheet class {item.pk} has no catalog course code"
                    )
                enrolled = possible[0]
            if enrolled not in possible:
                raise AuditDataConflict(
                    f"worksheet class {item.pk} has invalid enrolled course code {enrolled}"
                )
            attempts.append({
                "attempt_id": str(item.pk),
                "canonical_course_id": enrolled,
                "earned_credit_units": int(Decimal(str(custom['credits']) if custom else course.credits) * 2),
                "grade": item.grade,
                "grading_mode": "crdf" if item.creditdf else item.grading_mode,
                "graduate_grade": item.graduate_grade,
                "source": item.source,
                "term": f"{semester.year}{semester.season}",
                "year_of_study": _year_of_study(selected, item),
                "enrolled_subject": "CUSTOM" if custom else "".join(ch for ch in enrolled if not ch.isdigit()),
                "enrolled_under_code": _custom_course_code(custom) if custom else enrolled,
                "approved_for": approvals.get(item.pk, []),
            })
    # The queryset above is unordered; sort so the audit fingerprint is stable.
    attempts.sort(key=lambda attempt: (attempt["term"], int(attempt["attempt_id"])))
    return {"schema_version": "0.2.0", "credit_scale": 2, "attempts": attempts}


def build_profile(selected: WorksheetMajor, asset: ProgramAsset) -> dict:
    facts_by_id = {str(f["meta"]["id"]): f for f in asset.ir.get("facts", [])}
    unknown = sorted(set(selected.fact_ids) - set(facts_by_id))
    if unknown:
        raise AuditDataConflict(f"unknown fact ids: {unknown}")
    facts = [
        {"fact_type": facts_by_id[fid]["fact_type"], "parameters": facts_by_id[fid].get("parameters", {})}
        for fid in selected.fact_ids
    ]
    declared_choices = dict(selected.declared_choices)
    choices_by_id = {str(choice["meta"]["id"]): choice for choice in asset.ir.get("choices", [])}
    language_choice = choices_by_id.get("language_start")
    language_requirement = selected.worksheet.user.language_requirement
    if (
        language_choice
        and language_choice.get("owner") == "DECLARED"
        and "language_start" not in declared_choices
        and language_requirement in language_choice.get("alternatives", [])
    ):
        declared_choices["language_start"] = language_requirement

    return {
        "schema_version": "0.2.0",
        "class_year": selected.worksheet.user.class_year,
        "declared_choices": declared_choices,
        "facts": facts,
    }


def _custom_catalog_entries(selected: WorksheetMajor) -> list[dict]:
    """Catalog records for the user's completed custom courses."""
    entries = []
    for class_id, custom in selected.worksheet.userworksheetsemester_set.filter(
        is_completed=True
    ).values_list('userworksheetclass__id', 'userworksheetclass__custom_course'):
        if custom is None:
            continue
        # Custom entries have their own identity; a typed code cannot impersonate a catalog course.
        entries.append({
            'canonical_course_id': f"CUSTOM{class_id}",
            'subject': 'CUSTOM',
            'number': class_id,
            'code': _custom_course_code(custom),
            'codes': [_custom_course_code(custom)],
            'credit_units': int(Decimal(str(custom['credits'])) * 2),
            'attributes': [],
            'distributions': [custom['distribution']],
            'format': 'lecture',
            'language': None,
        })
    entries.sort(key=lambda entry: entry['number'])
    return entries


def audit_fingerprint(
    asset: ProgramAsset, majors_revision: str, catalog_version: int,
    custom_courses: list[dict], transcript: dict, profile: dict,
) -> str:
    """SHA-256 over everything the solver's output depends on.

    The solver runs deterministically (single worker, fixed seed), so equal
    fingerprints imply equal results.
    """
    payload = {
        "majors_revision": majors_revision,
        "program": [asset.catalog_year, asset.major_id, asset.program_id],
        "catalog_version": catalog_version,
        "custom_courses": custom_courses,
        "transcript": transcript,
        "profile": profile,
        "solver_version": SOLVER_VERSION,
        "max_time_seconds": settings.MQL_AUDIT_MAX_TIME_SECONDS,
    }
    blob = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()


def _prune_audit_runs(user) -> None:
    stale = list(
        AuditRun.objects.filter(user=user).values_list("pk", flat=True)[AUDIT_RUNS_PER_USER:]
    )
    if stale:
        AuditRun.objects.filter(pk__in=stale).delete()


def run_audit(
    selected: WorksheetMajor, asset: ProgramAsset, majors_revision: str,
) -> tuple[dict, list[dict], bool]:
    """Run (or reuse) an audit. Returns (result, attempts, cached)."""
    catalog_version = CatalogVersion.current()
    shared_catalog, codes = get_catalog(catalog_version)
    custom_courses = _custom_catalog_entries(selected)
    # The shared catalog is memoized across requests and users: never mutate it.
    catalog_document = {**shared_catalog, "courses": [*shared_catalog["courses"], *custom_courses]}
    transcript = build_transcript(selected, codes)
    profile = build_profile(selected, asset)
    fingerprint = audit_fingerprint(
        asset, majors_revision, catalog_version, custom_courses, transcript, profile,
    )

    hit = AuditRun.objects.filter(worksheet_major=selected, fingerprint=fingerprint).first()
    if hit is not None:
        return hit.result, hit.attempts, True

    result = audit_ir(
        asset.ir, asset.institution, catalog_document, transcript, profile,
        options=AuditOptions(
            max_time_seconds=settings.MQL_AUDIT_MAX_TIME_SECONDS,
            num_search_workers=1,
            random_seed=0,
        ),
        # The interactive audit response is the page's fast path. Candidate
        # usefulness requires additional solves and is not consumed here, so
        # keep it out of this request explicitly rather than relying on the
        # library default.
        include_candidate_usefulness=False,
    ).to_dict()

    # Only successful solves reach this point; solver errors propagate above
    # and are never cached.
    user = selected.worksheet.user
    AuditRun.objects.create(
        user=user, worksheet_major=selected, fingerprint=fingerprint,
        result=result, attempts=transcript["attempts"],
    )
    _prune_audit_runs(user)
    return result, transcript["attempts"], False
