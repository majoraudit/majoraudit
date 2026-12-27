import { type StudentSemester } from "@/types/type-user";
import { type Course, type StudentCourse } from "@/types/type-user";

import CourseOutput from "./CourseOutput";
import BlankCourseOutput from "./BlankCourseOutput";
import DeleteSemesterModal from "./DeleteSemesterModal";

import trashcan from "../assets/trashcan.svg";
import lockAnimation from "../assets/lockAnimation.json";

import { useWorksheetManager } from "@/hooks/useWorksheetManager";
import { useWorksheetActions } from "@/hooks/useWorksheetActions";
import { useWorksheetData } from "@/hooks/useWorksheetData";
import { useApp } from "@/contexts/AppContext";

import { useDrop } from "react-dnd";
import { useRef, useEffect, useState, useCallback } from "react";
import clsx from "clsx";
import Lottie from "lottie-react";
import type { LottieRefCurrentProps } from "lottie-react";

interface SemesterOutputProps {
  semester: StudentSemester;
  onAddCustomCourse?: () => void;
  onCourseClick?: (course: Course) => void;
}

interface CourseDragItem {
  selectedCourse: Course;
  sourceSemesterSeasonCode?: number;
  enrolledCourseCode?: string;
}

function codeToYear(code: number): number {
  let year = Math.floor(code / 100);
  if (code % 100 == 2 || code % 100 == 1) {
    year -= 1;
  }

  return year;
}

const LOCK_IP = lockAnimation.ip ?? 0;
const LOCK_OP = lockAnimation.op ?? 0;
const LOCK_MID = Math.floor((LOCK_IP + LOCK_OP) / 2);

// semester prop, mainly to specify the season code
function SemesterOutput({
  semester,
  onAddCustomCourse,
  onCourseClick,
}: SemesterOutputProps) {
  const { removeSemester, addCourse, removeCourse, setSemesterCompleted } =
    useWorksheetActions();
  const { activeSemesters } = useWorksheetManager();
  const { getSemesterCredits } = useWorksheetData();
  const { appData } = useApp();

  const updatedSemester =
    activeSemesters.find((s) => s.id === semester.id) ?? semester;

  const isCompleted = updatedSemester.isCompleted ?? false;

  const lottieRef = useRef<LottieRefCurrentProps | null>(null);

  const hasMounted = useRef(false);

  useEffect(() => {
    if (!lottieRef.current) return;
    if (!hasMounted.current) {
      hasMounted.current = true;
      lottieRef.current.goToAndStop(isCompleted ? LOCK_OP : LOCK_MID, true);
      return;
    }

    // Snap to correct resting pose for the current state
    lottieRef.current.goToAndStop(isCompleted ? LOCK_OP : LOCK_MID, true);
  }, [isCompleted]);

  const handleUpdateIsCompleted = () => {
    if (!lottieRef.current) return;

    const newCompletedState = !isCompleted;

    if (newCompletedState) {
      // unlocked -> locked
      lottieRef.current.playSegments([LOCK_MID, LOCK_OP], true);
    } else {
      // locked -> unlocked
      lottieRef.current.playSegments([LOCK_IP, LOCK_MID], true);
    }

    setSemesterCompleted(updatedSemester.season, newCompletedState);
  };

  // drop logic
  // ref needed to connect drop logic to target
  const ref = useRef<HTMLDivElement>(null);

  // useDrop hook --> only accepts courses, handles drop functionality by adding the course,
  //                  recreates hook when userData or semester.season changes
  const [{ isOver }, drop] = useDrop<CourseDragItem, void, { isOver: boolean }>(
    () => ({
      accept: "course",
      drop: (item) => {
        if (isCompleted) {
          return;
        }

        if (item.sourceSemesterSeasonCode === semester.season) {
          return;
        }

        void (item.selectedCourse.customCourse
          ? Promise.resolve(item.selectedCourse)
          : appData?.course_database.getCourseForTerm(
              Number(item.selectedCourse.id),
              semester.season,
            ))?.then((destinationCourse) => {
          if (!destinationCourse) {
            return;
          }

          const newStudentCourse: StudentCourse = {
            course: destinationCourse,
            enrolledCourseCode: destinationCourse.codes.includes(item.enrolledCourseCode ?? "")
              ? item.enrolledCourseCode
              : destinationCourse.codes[0],
            term: semester.season,
            status: "DA_COMPLETE",
          };

          void addCourse(semester.season, newStudentCourse).then((result) => {
            if (result.ok && typeof item.sourceSemesterSeasonCode === "number") {
              void removeCourse(item.sourceSemesterSeasonCode, item.selectedCourse);
            }
          });
        });
      },
      canDrop: (item) =>
        !isCompleted && item.sourceSemesterSeasonCode !== semester.season,
      collect: (monitor) => ({
        isOver: !!monitor.isOver(),
      }),
    }),
    [addCourse, removeCourse, updatedSemester.season, isCompleted, appData],
  );

  // connects useDrop to DOM element
  drop(ref);

  const [isDeleteModalOpen, setDeleteModalOpen] = useState(false);

  const handleSemesterRemove = () => setDeleteModalOpen(true);

  const closeDeleteModal = useCallback(() => setDeleteModalOpen(false), []);

  const confirmSemesterRemove = async () => {
    const result = await removeSemester(semester.season);
    if (result.ok) setDeleteModalOpen(false);
    return result;
  };

  return (
    <>
      <div
        className={clsx(
          "flex flex-col border-4  p-4 m-6 rounded-xl",
          isCompleted
            ? "border-green-700 bg-[#F4F7F1] duration-500"
            : isOver
              ? "border-blue-200 bg-gray-50 duration-200"
              : "border-gray-300 bg-gray-50 duration-500",
        )}
        ref={ref}
      >
        <div className="flex flex-row items-center justify-between">
          <h2 className="flex items-center text-xl font-bold mb-2 gap-2">
            {updatedSemester.title}
            {"  "}
            <span className="text-base text-gray-600 mt-1">
              {codeToYear(semester.season)}-{codeToYear(semester.season) + 1}
            </span>
            <button
              className="h-8 w-8 cursor-pointer"
              onClick={handleUpdateIsCompleted}
            >
              <Lottie
                lottieRef={lottieRef}
                animationData={lockAnimation}
                autoplay={false}
                loop={false}
              />
            </button>
          </h2>
          <h2 className="text-base text-gray-600 font-bold mb-2">
            Total Credits: {getSemesterCredits(updatedSemester.season)}
          </h2>
        </div>
        <ul className="flex flex-row p-2 gap-4 flex-wrap">
          {updatedSemester.studentCourses.map((studentCourse, index) => (
            <li key={index}>
              <div className="w-54">
                <CourseOutput
                  course={studentCourse.course}
                  draggable={!isCompleted}
                  removable={true}
                  semesterSeasonCode={updatedSemester.season}
                  semesterCompleted={isCompleted}
                  worksheetClassId={studentCourse.worksheetClassId}
                  enrolledCourseCode={studentCourse.enrolledCourseCode}
                  onCourseClick={onCourseClick}
                />
              </div>
            </li>
          ))}
          {!isCompleted && (
            <li>
              <button
                type="button"
                className="w-54 cursor-pointer"
                onClick={onAddCustomCourse}
              >
                <BlankCourseOutput />
              </button>
            </li>
          )}
        </ul>
        {!isCompleted && (
          <button
            type="button"
            onClick={handleSemesterRemove}
            className="self-end inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-red-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
            aria-label={`Delete ${updatedSemester.title || "semester"}`}
            title="Delete semester"
          >
            <img
              src={trashcan}
              alt="trashcan"
              className="h-6 w-6 pointer-events-none active:scale-125 transition duration-300 ease-in-out"
            ></img>
          </button>
        )}
        {isCompleted && <div className="h-6 w-6 float-right"></div>}
      </div>
      <DeleteSemesterModal
        open={isDeleteModalOpen}
        semesterTitle={updatedSemester.title || "Semester"}
        academicYearLabel={`${codeToYear(semester.season)}-${codeToYear(semester.season) + 1}`}
        courseCount={updatedSemester.studentCourses.length}
        onCancel={closeDeleteModal}
        onConfirm={confirmSemesterRemove}
      />
    </>
  );
}

export default SemesterOutput;
