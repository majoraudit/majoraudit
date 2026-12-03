from unittest.mock import MagicMock, patch

from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from mql_audit import SolveTimeoutError
from rest_framework.test import APITestCase

from courses.models import CatalogVersion, Course, CourseCode, CourseInstance
from worksheets.models import (
    UserWorksheet, UserWorksheetClass, UserWorksheetSemester, WorksheetMajor,
)

from . import audit
from .catalog import ProgramAsset
from .models import AuditRun


class MajorAPITests(APITestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user(username='alice')
        self.client.force_login(self.user)

    def test_catalog_lists_computer_science(self):
        response = self.client.get(reverse('major-list'), secure=True)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.json()['api_version'], '2')
        self.assertIn('computer_science', [major['id'] for major in response.json()['majors']])

    def test_program_returns_compiled_requirements(self):
        response = self.client.get(
            reverse('program-detail', args=['computer_science', 'ba']), secure=True,
        )
        self.assertEqual(response.status_code, 200, response.content)
        program = response.json()['program']
        self.assertEqual(program['program_id'], 'ba')
        self.assertTrue(program['requirements'])

    def test_missing_program_returns_not_found(self):
        response = self.client.get(
            reverse('program-detail', args=['computer_science', 'missing']), secure=True,
        )
        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(response.json()['code'], 'program_not_found')

    def test_audit_checks_worksheet_ownership(self):
        other_user = get_user_model().objects.create_user(username='bob')
        worksheet = UserWorksheet.objects.create(user=other_user, name='Private')
        major = WorksheetMajor.objects.create(
            worksheet=worksheet, major_id='computer_science', program_id='ba',
        )
        response = self.client.post(
            reverse('ws-major-audit', args=[worksheet.pk, major.pk]), secure=True,
        )
        self.assertEqual(response.status_code, 404, response.content)


def fake_solver_result(payload=None):
    result = MagicMock()
    result.to_dict.return_value = payload or {"status": "ok"}
    return result


class AuditCacheTests(TestCase):
    """Issue #126: reuse solver runs when the inputs haven't changed."""

    def setUp(self):
        audit._catalog_memo.update(version=None, value=None)
        self.user = get_user_model().objects.create_user(username='carol', class_year=2028)
        self.worksheet = UserWorksheet.objects.create(user=self.user, name='Main')
        self.major = WorksheetMajor.objects.create(
            worksheet=self.worksheet, major_id='computer_science', program_id='ba',
        )
        self.asset = ProgramAsset(
            catalog_year='2026-2027', major_id='computer_science', program_id='ba',
            semantic_program_id='cs_ba', major={}, source='', institution={},
            ir={"schema_version": "test", "requirements": [], "choices": [], "facts": []},
        )
        course = Course.objects.create(external_id=1, title='Intro', description='', credits=1)
        instance = CourseInstance.objects.create(
            course=course, external_id=1, year=2025, season='FA', section_num='1',
        )
        instance.course_codes.add(CourseCode.objects.create(department='CPSC', number='201'))
        semester = UserWorksheetSemester.objects.create(
            worksheet=self.worksheet, year=2025, season='FA', is_completed=True,
        )
        self.worksheet_class = UserWorksheetClass.objects.create(
            worksheet_semester=semester, course_instance=instance, grade='A',
        )

        patcher = patch.object(audit, 'audit_ir', return_value=fake_solver_result())
        self.solver = patcher.start()
        self.addCleanup(patcher.stop)

    def audit(self, revision='rev1'):
        self.major.refresh_from_db()
        return audit.run_audit(self.major, self.asset, revision)

    def test_identical_inputs_reuse_saved_run(self):
        _, attempts, cached = self.audit()
        self.assertFalse(cached)
        self.assertEqual(len(attempts), 1)
        result, _, cached = self.audit()
        self.assertTrue(cached)
        self.assertEqual(result, {"status": "ok"})
        self.assertEqual(self.solver.call_count, 1)

    def test_grade_change_resolves(self):
        self.audit()
        self.worksheet_class.grade = 'B'
        self.worksheet_class.save()
        _, _, cached = self.audit()
        self.assertFalse(cached)
        self.assertEqual(self.solver.call_count, 2)

    def test_declared_choice_change_resolves(self):
        self.audit()
        self.major.declared_choices = {"track": "systems"}
        self.major.save()
        _, _, cached = self.audit()
        self.assertFalse(cached)

    def test_majors_revision_change_resolves(self):
        self.audit(revision='rev1')
        _, _, cached = self.audit(revision='rev2')
        self.assertFalse(cached)

    def test_catalog_import_resolves(self):
        self.audit()
        CatalogVersion.bump()
        _, _, cached = self.audit()
        self.assertFalse(cached)

    def test_keeps_only_most_recent_runs_per_user(self):
        for i in range(audit.AUDIT_RUNS_PER_USER + 2):
            self.audit(revision=f'rev{i}')
        runs = AuditRun.objects.filter(user=self.user)
        self.assertEqual(runs.count(), audit.AUDIT_RUNS_PER_USER)
        # The newest run is still cached.
        _, _, cached = self.audit(revision=f'rev{audit.AUDIT_RUNS_PER_USER + 1}')
        self.assertTrue(cached)

    def test_solver_failure_is_not_cached(self):
        self.solver.side_effect = SolveTimeoutError("too slow")
        with self.assertRaises(SolveTimeoutError):
            self.audit()
        self.assertFalse(AuditRun.objects.exists())

    def add_custom_course(self, distribution='Hu'):
        semester = self.worksheet_class.worksheet_semester
        return UserWorksheetClass.objects.create(
            worksheet_semester=semester,
            custom_course={"code": "ABC 100", "title": "Study abroad", "credits": 1,
                           "distribution": distribution},
        )

    def test_custom_course_edit_resolves(self):
        custom = self.add_custom_course(distribution='Hu')
        self.audit()
        custom.custom_course = {**custom.custom_course, "distribution": "So"}
        custom.save()
        _, _, cached = self.audit()
        self.assertFalse(cached)

    def test_custom_courses_do_not_leak_into_shared_catalog(self):
        self.add_custom_course()
        self.audit()
        self.audit(revision='rev2')
        shared, _ = audit._catalog_memo["value"]
        self.assertFalse(any(c["subject"] == "CUSTOM" for c in shared["courses"]))
        solver_catalog = self.solver.call_args.args[2]
        self.assertEqual(sum(c["subject"] == "CUSTOM" for c in solver_catalog["courses"]), 1)
