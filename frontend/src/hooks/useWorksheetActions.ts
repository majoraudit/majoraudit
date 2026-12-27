import { useCallback } from "react";
import { useUser } from "@/contexts/UserContext";
import { useWorksheetManager } from "@/hooks/useWorksheetManager";
import { apiCreateSemester, apiDeleteSemester } from "@/api/semesters";
import {apiAddCourse, apiRemoveCourse, apiUpdateCourse } from "@/api/courses";
import { apiUpdateSemester } from "@/api/semesters";
import {
  apiAddWorksheetMajor,
  apiListWorksheetMajors,
  apiRemoveWorksheetMajor,
} from "@/api/worksheetMajors";


import type { Course, StudentCourse, StudentSemester, Worksheet } from "@/types/type-user";

export const DUPLICATE_SEMESTER_ERROR =
  "A semester with this term and year already exists in this worksheet.";

/**
 * Hook that mutates the active worksheet inside userData.
 * - No alerts: returns { ok, error } so UI can decide.
 * - Uses activeWorksheet from useWorksheetManager.
 */

export function useWorksheetActions() {
  const { userData, setUserData } = useUser();

  const { activeWorksheetId, activeWorksheet } = useWorksheetManager();

  const worksheet = activeWorksheet;

  const canMutate = Boolean(userData && worksheet && activeWorksheetId);

  function isMajorType(t?: string) {
    return t === "major" || t === "Major";
  }
  function isCertificateType(t?: string) {
    return t === "certificate" || t === "Certificate";
  }

  const updateActiveWorksheet = useCallback(
    (updater: (ws: Worksheet) => Worksheet) => {
      if (!activeWorksheetId) return;

      setUserData((current) => current && ({
        ...current,
        FYP: {
          ...current.FYP,
          worksheets: (current.FYP.worksheets ?? []).map((w) =>
            w.id === activeWorksheetId ? updater(w) : w
          ),
        },
      }));
    },
    [activeWorksheetId, setUserData]
  );

  const addSemester = useCallback(
    async (newSemester: StudentSemester) => {

      if (!canMutate || !activeWorksheetId) return { ok: false, error: "No active worksheet." };

      const exists = worksheet.studentSemesters.some(
        (s: StudentSemester) => s.season === newSemester.season
      );
      if (exists) {
        return { ok: false, error: DUPLICATE_SEMESTER_ERROR };
      }

      // Create on the backend first to get the real ID
      let created;
      try {
        created = await apiCreateSemester(parseInt(activeWorksheetId), {
          year: Math.floor(newSemester.season / 100),
          season:
            newSemester.season % 100 === 1
              ? "SP"
              : newSemester.season % 100 === 2
                ? "SU"
                : "FA",
          title: newSemester.title
        });
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Failed to create semester.",
        };
      }

      const semesterWithId: StudentSemester = { ...newSemester, id: created.id };

      updateActiveWorksheet((ws) => ({
        ...ws,
        studentSemesters: [...ws.studentSemesters, semesterWithId].sort(
          (a: StudentSemester, b: StudentSemester) => a.season - b.season
        ),
      }));

      return { ok: true as const };
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet]
  );

  const removeSemester = useCallback(
    async (season: number) => {
      if (!canMutate || !activeWorksheetId) return { ok: false, error: "No active worksheet." };

      const semester = worksheet.studentSemesters.find(
        (s: StudentSemester) => s.season === season
      );
      if (!semester) {
        return { ok: false, error: "That semester does not exist." };
      }

      if (semester.id == null) {
        return { ok: false, error: "Semester has not been saved yet." };
      }

      // Delete on the backend using the stored semester ID; only update local
      // state once the server confirms the deletion.
      try {
        await apiDeleteSemester(parseInt(activeWorksheetId), semester.id);
      } catch {
        return { ok: false, error: "Couldn't delete the semester. Please try again." };
      }

      updateActiveWorksheet((ws) => ({
        ...ws,
        studentSemesters: ws.studentSemesters
          .filter((s: StudentSemester) => s.season !== season)
          .sort((a: StudentSemester, b: StudentSemester) => a.season - b.season),
      }));

      return { ok: true as const };
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet]
  );

  const addCourse = useCallback(
    async (season: number, newCourse: StudentCourse) => {
      if (!canMutate || !activeWorksheetId) return { ok: false, error: "No active worksheet." };

      const semester = worksheet.studentSemesters.find(
        (s: StudentSemester) => s.season === season
      );
      if (!semester) return { ok: false, error: "Semester not found." };

      const courseAlreadyExists = semester.studentCourses.some(
        (sc: StudentCourse) => newCourse.course.customCourse
          ? Boolean(sc.course.customCourse) && sc.course.title === newCourse.course.title && sc.course.codes[0] === newCourse.course.codes[0]
          : !sc.course.customCourse && (sc.course.codes?.[0] === newCourse.course.codes?.[0] || (sc.course.id != null && sc.course.id === newCourse.course.id))
      );
      if (courseAlreadyExists) return { ok: false, error: "Course already in semester." };

      // Add on the backend using the semester's backend ID
      if (!newCourse.course.customCourse && newCourse.course.id == null) {
        return { ok: false, error: "Course is missing its catalog identifier." };
      }
      const created = await apiAddCourse(
        parseInt(activeWorksheetId),
        semester.id,
        newCourse.course.customCourse
          ? { custom_course: newCourse.course.customCourse }
          : newCourse.course.instanceId != null
          ? {
              course_instance: newCourse.course.instanceId,
              enrolled_course_code:
                newCourse.enrolledCourseCode ?? newCourse.course.codes.find(Boolean) ?? "",
            }
          : {
              course: String(newCourse.course.id),
              enrolled_course_code:
                newCourse.enrolledCourseCode ?? newCourse.course.codes.find(Boolean) ?? "",
            },
      );

      const courseWithId: StudentCourse = {
        ...newCourse,
        course: created.custom_course
          ? { ...newCourse.course, id: `custom-${created.id}` }
          : newCourse.course,
        worksheetClassId: created.id,
        enrolledCourseCode: created.enrolled_course_code || newCourse.course.codes[0],
      };
 

      updateActiveWorksheet((ws) => ({
        ...ws,
        studentSemesters: ws.studentSemesters.map((s: StudentSemester) =>
          s.season !== season
            ? s
            : { ...s, studentCourses: [...s.studentCourses, courseWithId] }
        ),
      }));

      return { ok: true as const };
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet]
  );

  const removeCourse = useCallback(
    async (season: number, courseToRemove: Course) => {
      if (!canMutate || !activeWorksheetId) return { ok: false, error: "No active worksheet." };

      const semester = worksheet.studentSemesters.find(
        (s: StudentSemester) => s.season === season
      );
      if (!semester) return { ok: false, error: "Semester not found." };

      // Find the StudentCourse entry to get its backend ID
      const studentCourse = semester.studentCourses.find(
        (sc: StudentCourse) =>
          courseToRemove.id != null
            ? sc.course.id === courseToRemove.id
            : sc.course.codes?.[0] === courseToRemove.codes?.[0] &&
              sc.course.title === courseToRemove.title
      );
      if (!studentCourse) return { ok: false, error: "Course not found in semester." };

      // Remove on the backend
      await apiRemoveCourse(parseInt(activeWorksheetId), semester.id, studentCourse.worksheetClassId!);

      updateActiveWorksheet((ws) => ({
        ...ws,
        studentSemesters: ws.studentSemesters.map((s: StudentSemester) =>
          s.season !== season
            ? s
            : {
                ...s,
                studentCourses: s.studentCourses.filter(
                  (sc: StudentCourse) => sc !== studentCourse
                ),
              }
        ),
      }));

      return { ok: true as const };
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet]
  );

  const updateEnrolledCourseCode = useCallback(
    async (season: number, worksheetClassId: number, code: string) => {
      if (!canMutate || !activeWorksheetId) {
        return { ok: false as const, error: "No active worksheet." };
      }
      const semester = worksheet.studentSemesters.find(
        (item: StudentSemester) => item.season === season,
      );
      if (!semester?.id) {
        return { ok: false as const, error: "Semester not found." };
      }
      try {
        const updated = await apiUpdateCourse(
          parseInt(activeWorksheetId),
          semester.id,
          String(worksheetClassId),
          { enrolled_course_code: code },
        );
        updateActiveWorksheet((ws) => ({
          ...ws,
          studentSemesters: ws.studentSemesters.map((item: StudentSemester) =>
            item.season !== season
              ? item
              : {
                  ...item,
                  studentCourses: item.studentCourses.map((studentCourse: StudentCourse) =>
                    studentCourse.worksheetClassId !== worksheetClassId
                      ? studentCourse
                      : { ...studentCourse, enrolledCourseCode: updated.enrolled_course_code },
                  ),
                },
          ),
        }));
        return { ok: true as const };
      } catch (error: any) {
        return { ok: false as const, error: String(error?.message ?? error) };
      }
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet],
  );

  const setSemesterCompleted = useCallback(
    async (season: number, isCompleted: boolean) => {
      if (!canMutate || !activeWorksheetId)
        return { ok: false as const, error: "No active worksheet." };

      const semester = worksheet.studentSemesters.find(
        (s: StudentSemester) => s.season === season
      );
      if (!semester) return { ok: false as const, error: "Semester not found." };

      // Persist to backend — reuse year/season derived from season code
      await apiUpdateSemester(parseInt(activeWorksheetId), semester.id, {
        year: Math.floor(season / 100),
        season:
          season % 100 === 1 ? "SP" : season % 100 === 2 ? "SU" : "FA",
        is_completed: isCompleted
      });

      updateActiveWorksheet((ws) => ({
        ...ws,
        studentSemesters: ws.studentSemesters.map((s: StudentSemester) =>
          s.season !== season ? s : { ...s, isCompleted }
        ),
      }));

      return { ok: true as const };
    },
    [canMutate, activeWorksheetId, worksheet, updateActiveWorksheet]
  );

  /**
   * Refresh the active worksheet's `majors` list from the backend after
   * an add/remove. Keeps the local Worksheet object in sync without
   * requiring optimistic merges.
   */
  const refreshActiveWorksheetMajors = useCallback(async () => {
    if (!activeWorksheetId) return;
    try {
      const majors = await apiListWorksheetMajors(parseInt(activeWorksheetId));
      setUserData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          FYP: {
            ...prev.FYP,
            worksheets: prev.FYP.worksheets.map((w) =>
              w.id === activeWorksheetId ? { ...w, majors } : w,
            ),
          },
        };
      });
    } catch (e) {
      console.error("Failed to refresh worksheet majors", e);
    }
  }, [activeWorksheetId, setUserData]);

  const addProgram = useCallback(
    async (majorId: string, programId: string) => {
      if (!activeWorksheetId) {
        return { ok: false as const, error: "No active worksheet." };
      }
      try {
        await apiAddWorksheetMajor(parseInt(activeWorksheetId), {
          major_id: majorId,
          catalog_year: "2026-2027",
          program_id: programId,
        });
        await refreshActiveWorksheetMajors();
        return { ok: true as const };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message ?? e) };
      }
    },
    [activeWorksheetId, refreshActiveWorksheetMajors],
  );

  const removeProgram = useCallback(
    async (worksheetMajorId: number) => {
      if (!activeWorksheetId) {
        return { ok: false as const, error: "No active worksheet." };
      }
      try {
        await apiRemoveWorksheetMajor(
          parseInt(activeWorksheetId),
          worksheetMajorId,
        );
        await refreshActiveWorksheetMajors();
        return { ok: true as const };
      } catch (e: any) {
        return { ok: false as const, error: String(e?.message ?? e) };
      }
    },
    [activeWorksheetId, refreshActiveWorksheetMajors],
  );

  return {
    addSemester,
    removeSemester,
    addCourse,
    removeCourse,
    updateEnrolledCourseCode,
    setSemesterCompleted,
    addProgram,
    removeProgram,
  };
}
