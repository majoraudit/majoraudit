import { type AppData } from "../types/type-program";
import React, { useState, createContext, useContext, useEffect } from "react";
import { loadCourses, CourseDatabase } from "../services/CourseDatabase";

import { useAuth } from "../contexts/AuthContext";

import Loading from "@/pages/Loading/Loading";

import { useUser } from "./UserContext";
import { type Course, type StudentCourse } from "@/types/type-user";

import { apiFetchMajorTemplatesList } from "@/api/majors";
import { apiUrl } from "@/constants";

type AppContextType = {
  appData: AppData | undefined;
  setAppData: React.Dispatch<React.SetStateAction<AppData | undefined>>;
};

const AppContext = createContext<AppContextType | undefined>(undefined);

export async function fetchCourses() {
  const res = await fetch(`${apiUrl}/courses/index/`, {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Courses unavailable - getting json");
  const data = await res.json();
  return data.results ?? data;
}

/*export async function fetchTemplates() {
  const res = await fetch("/api/programs/templates", {
    credentials: "include",
  });
  if (!res.ok) throw new Error("Templates unavailable - getting json");
  return res.json();
}*/

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [appData, setAppData] = useState<AppData | undefined>(undefined);
  const { isAuthenticated } = useAuth();
  const { userData, setUserData } = useUser();

  // init user data or retrieve from localStorage
  useEffect(() => {
    //const ctrl = new AbortController();

    async function initializeApp() {
      try {
        const [course_results, major_templates_result] =
          await Promise.allSettled([
            fetchCourses(),
            apiFetchMajorTemplatesList(),
          ]);

        const [courses_raw, major_templates] = await Promise.all([
          course_results.status === "fulfilled"
            ? course_results.value
            : loadCourses("/mock_courses_2025_26.json"),
          major_templates_result.status === "fulfilled"
            ? major_templates_result.value
            : [],
        ]);

        const course_database = new CourseDatabase(courses_raw);
        const courses = course_database
          .getAllCourses()
          .filter((c) => c.credit != 0);

        setAppData({
          courses,
          major_templates: major_templates,
          course_database,
        });
      } catch (e) {
        console.error(e);
      }
    }

    initializeApp();
    //return () => ctrl.abort();
  }, []);

  useEffect(() => {
    if (!appData || !userData) return;

    const needsHydration = userData.FYP.worksheets.some((w) =>
      w.studentSemesters.some((s) => (s as any)._rawClasses !== undefined),
    );

    if (!needsHydration) return;

    setUserData((prev) => {
      if (!prev) return prev;

      const worksheets = prev.FYP.worksheets.map((w) => ({
        ...w,
        studentSemesters: w.studentSemesters.map((s) => {
          const raw = (s as any)._rawClasses;
          if (raw === undefined) return s; // already hydrated, skip

          const studentCourses = raw.flatMap((c: any): StudentCourse[] => {
            const fullCourse: Course | undefined = c.custom_course
              ? {
                  id: `custom-${c.id}`,
                  customCourse: c.custom_course,
                  title: c.custom_course.title,
                  codes: [c.custom_course.code || "CUSTOM"],
                  credit: c.custom_course.credits,
                  dist: [c.custom_course.distribution],
                }
              : c.course_instance != null
              ? appData.course_database.getCourseByInstance(Number(c.course_instance))
              : appData.course_database.getCourse(Number(c.course));
            if (!fullCourse) return [];
            return [
              {
                worksheetClassId: c.id,
                course: fullCourse.seasonCode ? fullCourse : { ...fullCourse, seasonCode: String(s.season) },
                enrolledCourseCode: c.enrolled_course_code || fullCourse.codes[0],
                term: s.season,
                status: "DA_COMPLETE",
              },
            ];
          });

          return {
            ...s,
            _rawClasses: undefined, // ← clear so this never re-runs
            studentCourses,
          };
        }),
      }));

      return { ...prev, FYP: { ...prev.FYP, worksheets } };
    });
  }, [appData, userData]);

  if (isAuthenticated && !appData) {
    // Show loading page while initializing
    return <Loading />;
  }

  return (
    <AppContext.Provider value={{ appData, setAppData }}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) throw new Error("useApp must be used within a AppProvider");
  return context;
};
