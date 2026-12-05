import type { StudentSemester } from "@/types/type-user";

export function adjacentSemester(season: number, direction: -1 | 1): number {
  const year = Math.floor(season / 100);
  const term = season % 100;
  return direction === 1
    ? term < 3 ? year * 100 + 3 : (year + 1) * 100 + 1
    : term > 1 ? year * 100 + 1 : (year - 1) * 100 + 3;
}

export function emptySemester(season: number): StudentSemester {
  return {
    season,
    title: `${season % 100 === 1 ? "Spring" : "Fall"} ${Math.floor(season / 100)}`,
    studentCourses: [],
    isCompleted: false,
  };
}

export function missingPlanSemesters(
  semesters: StudentSemester[],
  classYear?: string,
  now = new Date(),
): StudentSemester[] {
  // Match the June academic-year rollover used by onboarding.
  const academicYear = now.getFullYear() - (now.getMonth() < 5 ? 1 : 0);
  const currentTerm = now.getFullYear() * 100 + (now.getMonth() < 5 ? 1 : 3);
  const graduationYear = Number(classYear);
  const firstSaved = semesters.length
    ? Math.min(...semesters.map((semester) => semester.season))
    : undefined;
  const startYear = Number.isInteger(graduationYear) && graduationYear > 0
    ? graduationYear - 4
    : firstSaved !== undefined
      ? Math.floor(firstSaved / 100) - (firstSaved % 100 === 1 ? 1 : 0)
      : academicYear;
  const start = Math.min(startYear * 100 + 3, firstSaved ?? Infinity, currentTerm);
  const end = Math.max(
    (startYear + 4) * 100 + 1,
    currentTerm,
    ...semesters.map((semester) => semester.season),
  );
  const existing = new Set(semesters.map((semester) => semester.season));
  const missing: StudentSemester[] = [];
  for (let season = start; season <= end; season = adjacentSemester(season, 1)) {
    if (season % 100 !== 2 && !existing.has(season)) missing.push(emptySemester(season));
  }
  return missing;
}
