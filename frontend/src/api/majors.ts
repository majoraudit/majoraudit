import { fetchCsrfToken } from "./apiClient";
import { apiUrl } from "@/constants";
import type { MQLQueryFile, MQLRequirement } from "@/types/schema/mql/mql";

const catalogYear = "2026-2027";

export interface MajorSummary { id: string; name: string; programs: string[] }

export async function apiFetchMajorTemplatesList(): Promise<MajorSummary[]> {
  const res = await fetch(`${apiUrl}/majors/?catalog_year=${catalogYear}`, { credentials: "include" });
  if (!res.ok) throw new Error("Failed to fetch major list");
  return (await res.json()).majors;
}

export async function apiFetchMajorTemplate(majorId: string) {
  const res = await fetch(`${apiUrl}/majors/${majorId}/?catalog_year=${catalogYear}`, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed to fetch major ${majorId}`);
  const { major } = await res.json();
  return { ...major, specializations: major.programs };
}

export async function apiFetchMajorMQL(majorId: string, programId: string): Promise<MQLQueryFile> {
  const res = await fetch(`${apiUrl}/majors/${majorId}/programs/${programId}/?catalog_year=${catalogYear}`, { credentials: "include" });
  if (!res.ok) throw new Error(`Failed to fetch program ${majorId}/${programId}`);
  const { program } = await res.json();
  // Keep the RFC semantic node intact. The display aliases are temporary
  // compatibility fields for consumers that still identify requirements by the
  // legacy top-level properties.
  const project = (req: any): any => ({
    ...req,
    requirement_id: String(req.meta.id),
    description: String(req.meta.description ?? req.meta.id),
    children: (req.children ?? []).map(project),
  });
  return {
    version: program.schema_version,
    requirements: program.requirements.map(project),
    choices: program.choices,
    facts: program.facts,
  };
}

export interface Rational { numerator: number; denominator: number }
export interface AuditRequirement {
  requirement_id: string;
  description: string;
  active: boolean;
  q: number;
  lower: number;
  upper: number | null;
  satisfied: boolean;
  progress: Rational;
  selected: { course_id: string }[];
  satisfiedChildren?: { description: string; selected: AuditRequirement["selected"] }[];
}
export interface EngineAudit {
  status: string;
  program_complete: boolean | null;
  choices: Record<string, unknown>;
  effects: unknown[];
  assignments: { attempt_id: string; requirement_id: string; constraint_ids: string[] }[];
  rejections: unknown[];
  requirements: Omit<AuditRequirement, "description" | "selected" | "satisfiedChildren">[];
  totals: unknown[];
  objective: unknown;
  // The primary audit endpoint intentionally skips the expensive candidate
  // usefulness analysis. Detailed explanations should use a separate lazy
  // endpoint if/when the UI exposes them.
  alternate_witnesses: [];
  trace: unknown[];
}
export interface AuditResult {
  api_version: "2";
  scope: "completed";
  catalog_year: string;
  majors_revision: string;
  program: { major_id: string; program_id: string; semantic_program_id: string; schema_version: string; requirements: any[] };
  attempts: { attempt_id: string; canonical_course_id: string; enrolled_under_code?: string }[];
  audit: EngineAudit;
  per_requirement: AuditRequirement[];
}

function flattenRequirements(requirements: MQLRequirement[]): MQLRequirement[] {
  return requirements.flatMap((req) => [req, ...flattenRequirements(req.children ?? [])]);
}

export function projectAuditRequirements({ program, attempts, audit }: Pick<AuditResult, "program" | "attempts" | "audit">): AuditRequirement[] {
  const definitions = new Map(flattenRequirements(program.requirements).map((req) => [String(req.meta?.id), req]));
  const courseByAttempt = new Map(attempts.map((attempt) => [attempt.attempt_id, attempt.enrolled_under_code || attempt.canonical_course_id]));
  const coursesByRequirement = new Map<string, string[]>();
  for (const { attempt_id, requirement_id } of audit.assignments) {
    const courses = coursesByRequirement.get(requirement_id) ?? [];
    courses.push(courseByAttempt.get(attempt_id) ?? attempt_id);
    coursesByRequirement.set(requirement_id, courses);
  }
  const results = new Map(audit.requirements.map((result) => [result.requirement_id, result]));
  const projected = new Map<string, AuditRequirement>();

  function project(result: EngineAudit["requirements"][number]): AuditRequirement {
    const id = result.requirement_id;
    const cached = projected.get(id);
    if (cached) return cached;

    const definition = definitions.get(id);
    const directCourses = coursesByRequirement.get(id) ?? [];
    const row: AuditRequirement = {
      ...result,
      description: definition?.meta?.description ?? id,
      selected: directCourses.map((course_id) => ({ course_id })),
    };
    projected.set(id, row);

    if (definition?.selector?.kind === "CHILD_REQUIREMENTS") {
      const courses = new Set(directCourses);
      row.satisfiedChildren = [];
      for (const childId of definition.selector.child_ids) {
        const child = results.get(childId);
        if (!child?.active || !child.satisfied) continue;
        const match = project(child);
        row.satisfiedChildren.push({ description: match.description, selected: match.selected });
        for (const { course_id } of match.selected) courses.add(course_id);
      }
      row.selected = [...courses].map((course_id) => ({ course_id }));
    }
    return row;
  }

  return audit.requirements.map(project);
}

export async function apiRunAudit(worksheetId: number, worksheetMajorId: number): Promise<AuditResult> {
  const csrfToken = await fetchCsrfToken();
  const res = await fetch(`${apiUrl}/worksheets/${worksheetId}/majors/${worksheetMajorId}/audit/`, {
    method: "POST", credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken },
    body: "{}",
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.message ?? `Audit failed: ${res.status}`);
  return { ...body, per_requirement: projectAuditRequirements(body) };
}
