import type { Worksheet } from "@/types/type-user";

export type AddSemesterIntent = {
  type: "add-semester";
  worksheetId: string;
};

export type CoursePlanningNavigationState = {
  coursePlanningIntent: AddSemesterIntent;
};

export type AddSemesterIntentResolution =
  | "none"
  | "wait"
  | "select-worksheet"
  | "open"
  | "discard";

export function createAddSemesterNavigationState(
  worksheetId: string,
): CoursePlanningNavigationState {
  return {
    coursePlanningIntent: { type: "add-semester", worksheetId },
  };
}

export function readAddSemesterIntent(state: unknown): AddSemesterIntent | null {
  if (!state || typeof state !== "object") return null;

  const intent = (state as { coursePlanningIntent?: unknown })
    .coursePlanningIntent;
  if (!intent || typeof intent !== "object") return null;

  const candidate = intent as Partial<AddSemesterIntent>;
  if (
    candidate.type !== "add-semester" ||
    typeof candidate.worksheetId !== "string"
  ) {
    return null;
  }

  return candidate as AddSemesterIntent;
}

export function resolveAddSemesterIntent(
  intent: AddSemesterIntent | null,
  worksheets: Worksheet[],
  activeWorksheetId: string | null,
): AddSemesterIntentResolution {
  if (!intent) return "none";
  if (worksheets.length === 0) return "wait";

  const intendedWorksheet = worksheets.find(
    (worksheet) => worksheet.id === intent.worksheetId,
  );
  if (!intendedWorksheet) return "discard";
  if (activeWorksheetId !== intendedWorksheet.id) return "select-worksheet";
  if (intendedWorksheet.studentSemesters.length > 0) return "discard";

  return "open";
}
