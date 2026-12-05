import type { StudentSemester, Worksheet } from "@/types/type-user";

type HydratingSemester = StudentSemester & { _rawClasses?: unknown[] };

export type PlanSetupState = {
  needsMajor: boolean;
  needsCourses: boolean;
  needsSemester: boolean;
};

export function getPlanSetupDescription(state: PlanSetupState): string {
  if (state.needsMajor && state.needsCourses) {
    return state.needsSemester
      ? "Choose a major and add your first semester to start building your plan."
      : "Choose a major and add classes to start tracking your progress.";
  }
  if (state.needsMajor) {
    return "Choose a major to see how your classes fit its requirements.";
  }
  if (state.needsSemester) {
    return "Add your first semester, then start planning classes.";
  }
  return "Add classes to see your progress here.";
}

export function getPlanSetupState(
  activeWorksheet: Worksheet | undefined,
): PlanSetupState | null {
  if (!activeWorksheet) return null;

  const coursesHydrated = activeWorksheet.studentSemesters.every(
    (semester: HydratingSemester) => semester._rawClasses === undefined,
  );
  if (!coursesHydrated) return null;

  return {
    needsMajor: !(activeWorksheet.majors ?? []).some(
      (major) => major.major_id !== "general_degree",
    ),
    needsCourses: !activeWorksheet.studentSemesters.some(
      (semester) => semester.studentCourses.length > 0,
    ),
    needsSemester: activeWorksheet.studentSemesters.length === 0,
  };
}
