import {
  type StudentSemester,
  type Course,
  type StudentCourse,
} from "@/types/type-user";

import CourseOutput from "./components/CourseOutput";
import SemesterOutput from "./components/SemesterOutput";

import { useApp } from "@/contexts/AppContext";
import { useUser } from "@/contexts/UserContext";
import { adjacentSemester, emptySemester, missingPlanSemesters } from "./semesterTimeline";

import { useWorksheetManager } from "@/hooks/useWorksheetManager";
import {
  DUPLICATE_SEMESTER_ERROR,
  useWorksheetActions,
} from "@/hooks/useWorksheetActions";

import { getPlanSetupState } from "@/pages/Dashboard/getPlanSetupState";

import {
  readAddSemesterIntent,
  resolveAddSemesterIntent,
} from "./coursePlanningNavigation";

import pencilIcon from "./assets/pencil.svg";
import addSemesterIcon from "./assets/addSemester.svg";

import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useDrop } from "react-dnd";
import clsx from "clsx";

import SidebarLayout from "@/components/shared-components/SidebarLayout";
import CustomCourseModal from "./components/CustomCourseModal";
import CourseDetailsModal from "./components/CourseDetailsModal";

import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "@/components/ui/dropdown-menu";

import { Pencil, Trash2 } from "lucide-react";

interface CourseDragItem {
  selectedCourse: Course;
  sourceSemesterSeasonCode?: number;
}

function CoursePlanning() {
  const { appData } = useApp();
  const { userData } = useUser();
  const location = useLocation();
  const navigate = useNavigate();

  // term/year now strings so they work nicely with labels + custom dropdowns
  const [formData, setFormData] = useState({
    term: "",
    year: "",
    title: "",
  });
  const [semesterError, setSemesterError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  const [selectedSemester, setSelectedSemester] =
    useState<StudentSemester | null>(null);
  const [isCustomCourseModalOpen, setIsCustomCourseModalOpen] = useState(false);
  const [selectedCourse, setSelectedCourse] = useState<Course | null>(null);
  const [isAddSemesterOpen, setIsAddSemesterOpen] = useState(false);
  const [isSavingSemester, setIsSavingSemester] = useState(false);
  const [semesterError, setSemesterError] = useState("");
  const [initializationAttempt, setInitializationAttempt] = useState(0);
  const initializedWorksheets = useRef(new Set<string>());
  const semesterSaveInProgress = useRef(false);

  const {
    worksheets,
    activeWorksheetId,
    activeWorksheet,
    activeSemesters,

    isMainId,
    setActiveWorksheet,

    // inline UI
    isRenaming,
    renameTargetId,
    renameValue,
    renameError,
    beginRename,
    cancelRename,
    setRenameValue,
    commitRename,

    isDeleting,
    deleteTargetId,
    beginDelete,
    cancelDelete,
    confirmDelete,

    isCreating,
    newWorksheetName,
    newWorksheetError,
    beginCreate,
    cancelCreate,
    setNewWorksheetName,
    commitCreate,

    resetWorksheetInlineState,
  } = useWorksheetManager();

  const { addSemester, addCourse, removeCourse } = useWorksheetActions();
  const semestersSorted = [...activeSemesters].sort((a, b) => a.season - b.season);

  useEffect(() => {
    if (!activeWorksheetId || !activeWorksheet || semesterSaveInProgress.current ||
      initializedWorksheets.current.has(activeWorksheetId)) return;
    initializedWorksheets.current.add(activeWorksheetId);
    const missing = missingPlanSemesters(activeSemesters, userData?.classYear);
    if (missing.length === 0) return;

    semesterSaveInProgress.current = true;
    setIsSavingSemester(true);
    setSemesterError("");
    void Promise.allSettled(missing.map((semester) => addSemester(semester))).then((results) => {
      if (results.some((result) => result.status === "rejected" || !result.value.ok)) {
        // Retry only missing terms; successful saves are already in the worksheet.
        setSemesterError("Some semesters could not be saved. Please retry.");
      }
    }).finally(() => {
      semesterSaveInProgress.current = false;
      setIsSavingSemester(false);
    });
  }, [activeWorksheetId, activeWorksheet, activeSemesters, addSemester,
    userData?.classYear, initializationAttempt, isSavingSemester]);
  const planSetupState = getPlanSetupState(activeWorksheet);
  const showAddCourseGuidance =
    planSetupState?.needsCourses === true &&
    planSetupState.needsSemester === false;

  const addSemesterIntent = readAddSemesterIntent(location.state);

  useEffect(() => {
    const resolution = resolveAddSemesterIntent(
      addSemesterIntent,
      worksheets,
      activeWorksheetId,
    );

    if (resolution === "wait" || resolution === "none") return;
    if (resolution === "select-worksheet" && addSemesterIntent) {
      setActiveWorksheet(addSemesterIntent.worksheetId);
      return;
    }
    if (resolution === "open") setIsAddSemesterOpen(true);

    navigate(location.pathname, { replace: true, state: null });
  }, [
    activeWorksheetId,
    addSemesterIntent,
    location.pathname,
    navigate,
    setActiveWorksheet,
    worksheets,
  ]);

  const removeDropRef = useRef<HTMLDivElement>(null);
  const [{ isOver: isRemoveOver, canDrop: canRemoveDrop }, removeDrop] =
    useDrop<CourseDragItem, void, { isOver: boolean; canDrop: boolean }>(
      () => ({
        accept: "course",
        drop: (item, monitor) => {
          if (monitor.didDrop()) {
            return;
          }

          if (typeof item.sourceSemesterSeasonCode !== "number") {
            return;
          }

          removeCourse(item.sourceSemesterSeasonCode, item.selectedCourse);
        },
        canDrop: (item) => typeof item.sourceSemesterSeasonCode === "number",
        collect: (monitor) => ({
          isOver: monitor.isOver({ shallow: true }),
          canDrop: monitor.canDrop(),
        }),
      }),
      [removeCourse],
    );
  removeDrop(removeDropRef);

  if (!appData) return <div>Loading courses and majors...</div>;

  const openCustomCourseModal = (semester: StudentSemester) => {
    setSelectedSemester(semester);
    setIsCustomCourseModalOpen(true);
  };

  const closeCustomCourseModal = () => {
    setIsCustomCourseModalOpen(false);
    setSelectedSemester(null);
  };

  const handleCreateCustomCourse = async (
    semester: StudentSemester,
    data: {
      title: string;
      code: string;
      distribution: string;
      credits: number;
    },
  ) => {
    const course: Course = {
      customCourse: data,
      codes: [data.code || "CUSTOM"],
      title: data.title,
      credit: data.credits,
      dist: data.distribution ? [data.distribution] : [],
      tags: [],
    };

    const newStudentCourse: StudentCourse = {
      course,
      term: semester.season,
      status: "DA_COMPLETE",
    };

    return addCourse(semester.season, newStudentCourse);
  };

  const handleAddCatalogFromModal = async (
    semester: StudentSemester,
    course: Course,
  ) => {
    const destinationCourse = await appData?.course_database.getCourseForTerm(
      Number(course.id),
      semester.season,
    );
    if (!destinationCourse) return { ok: false, error: "Course is not offered in this semester." };
    const newStudentCourse: StudentCourse = {
      course: destinationCourse,
      term: semester.season,
      status: "DA_COMPLETE",
    };
    return addCourse(semester.season, newStudentCourse);
  };

  const openCourseDetailsModal = (course: Course) => {
    setSelectedCourse(course);
  };

  const closeCourseDetailsModal = () => {
    setSelectedCourse(null);
  };

  // ---------- Search ----------
  const searchNormalized = searchTerm.toLowerCase().replace(/\s+/g, "");
  const codeSearchNormalized = searchNormalized.replace(/([0-9])[ab]$/, "$1");
  const filteredCourses = appData.courses.filter(
    (course) =>
      course.title
        .toLowerCase()
        .replace(/\s+/g, "")
        .includes(searchNormalized) ||
      course.codes.some((code) =>
        code.toLowerCase().replace(/\s+/g, "").includes(codeSearchNormalized),
      ),
  ).map((course) => {
    const matchingCode = course.codes.find((code) =>
      code.toLowerCase().replace(/\s+/g, "").includes(codeSearchNormalized),
    );
    return matchingCode
      ? { ...course, codes: [matchingCode, ...course.codes.filter((code) => code !== matchingCode)] }
      : course;
  });

  const slicedCourses = filteredCourses.slice(0, 250);

  // ---------- Form handling ----------
  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setSemesterError(null);
  };

  const saveSemester = async (semester: StudentSemester) => {
    if (semesterSaveInProgress.current) return false;
    semesterSaveInProgress.current = true;
    setIsSavingSemester(true);
    setSemesterError("");
    try {
      const result = await addSemester(semester);
      if (!result.ok) {
        setSemesterError(result.error ?? "Could not save semester.");
        return false;
      }
      return true;
    } catch {
      setSemesterError("Could not save semester. Please try again.");
      return false;
    } finally {
      semesterSaveInProgress.current = false;
      setIsSavingSemester(false);
    }
  };

  const semesterCalendarYear = Number(formData.year) + (formData.term === "03" ? 0 : 1);
  const semesterSeason = semesterCalendarYear * 100 + Number(formData.term);
  const duplicateSemester = Boolean(formData.term && formData.year) &&
    activeSemesters.some((semester) => semester.season === semesterSeason);

  const handleInputSubmit = async () => {
    if (!(formData.term && formData.year && formData.title)) {
      return;
    }

    if (duplicateSemester) {
      setSemesterError(DUPLICATE_SEMESTER_ERROR);
      return;
    }

    const newSemester: StudentSemester = {
      id: 0,
      title: formData.title,
      season: semesterSeason,
      studentCourses: [],
      isCompleted: false,
    };

    const res = await addSemester(newSemester);
    if (!res.ok) {
      // Keep the form values so the user can adjust them
      setSemesterError(res.error ?? "Failed to create semester.");
      setIsAddSemesterOpen(false); // maybe FIXME?
      return;
    
    }

    // Clear form + error after success
    setFormData({ term: "", year: "", title: "" });
    setSemesterError(null);
  };

  // term label helper
  const termLabel =
    formData.term === "03"
      ? "Fall"
      : formData.term === "01"
        ? "Spring"
        : formData.term === "02"
          ? "Summer"
          : "Select a term";

  const yearLabel = formData.year
    ? `${formData.year}-${Number(formData.year) + 1}`
    : "Select a year";

  return (
    <SidebarLayout
      sidebar={
        <div
          ref={removeDropRef}
          className={clsx(
            "flex flex-col h-full transition",
            isRemoveOver && canRemoveDrop ? "bg-red-50" : "",
          )}
        >
          <input
            type="text"
            placeholder="Search by course code, title, prof..."
            className="px-4 py-2 border-b-4 border-gray-200 bg-blue-100 placeholder-shown:bg-white w-full focus:outline-none focus:bg-gray-100 transition-colors duration-200 ease-in-out border-t-2"
            onChange={(search) => setSearchTerm(search.target.value)}
          />
          {canRemoveDrop && (
            <div
              className={clsx(
                "mx-2 mt-2 rounded-md border border-dashed px-3 py-2 text-xs transition",
                isRemoveOver
                  ? "border-red-300 text-red-600 bg-red-100"
                  : "border-red-200 text-red-500 bg-red-50",
              )}
            >
              {isRemoveOver
                ? "Release to remove course"
                : "Drag a planned course here to remove"}
            </div>
          )}
          <div className="flex-1 overflow-y-auto pb-2">
            <ul className="flex flex-col p-2 w-full gap-4">
              {slicedCourses.map((course, index) => (
                <li key={index}>
                  <CourseOutput
                    course={course}
                    draggable={true}
                    onCourseClick={openCourseDetailsModal}
                  />
                </li>
              ))}
            </ul>
          </div>
        </div>
      }
    >
      {/* Right: planner */}
      <div>
        {/* ---------- HEADER WITH DROPDOWNS ---------- */}
        <header className="m-6 mt-4 flex flex-col gap-2">
          <div className="flex items-center gap-4">
            <div className="flex items-center gap-2">
              <h1 className="text-3xl font-bold text-gray-800">
                Course Planner
              </h1>
              <img src={pencilIcon} alt="pencil icon" className="h-10 w-10" />
            </div>

            {/* Right side: dropdowns */}
            <div className="ml-auto flex items-center gap-3">
              {/* Add Semester dropdown */}
              <DropdownMenu
                open={isAddSemesterOpen}
                onOpenChange={setIsAddSemesterOpen}
              >
                <DropdownMenuTrigger className="flex items-center gap-2 px-3 py-2 border rounded-md bg-white text-sm font-medium shadow-sm hover:bg-gray-50 cursor-pointer">
                  <img
                    src={addSemesterIcon}
                    alt="add semester"
                    className="h-4 w-4 pointer-events-none"
                  />
                  <span className="cursor-pointer">Add Semester</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  className="w-80 p-3"
                  align="end"
                  sideOffset={6}
                >
                  <div className="flex flex-col gap-3">
                    <div className="flex gap-2">
                      {/* Term custom dropdown */}
                      <div className="flex-1 flex flex-col gap-1">
                        <label className="text-xs font-medium text-gray-600">
                          Term
                        </label>
                        <DropdownMenu>
                          <DropdownMenuTrigger className="w-full flex items-center justify-between px-2 py-1 border rounded-md text-sm bg-white cursor-pointer hover:bg-gray-50">
                            <span>{termLabel}</span>
                            <span className="text-gray-400 text-xs">▼</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            className="w-full"
                            align="end"
                            sideOffset={4}
                          >
                            <DropdownMenuItem
                              className="text-sm cursor-pointer"
                              onSelect={(e) => {
                                e.preventDefault();
                                setSemesterError(null);
                                setFormData((prev) => ({
                                  ...prev,
                                  term: "03",
                                }));
                              }}
                            >
                              Fall
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-sm cursor-pointer"
                              onSelect={(e) => {
                                e.preventDefault();
                                setSemesterError(null);
                                setFormData((prev) => ({
                                  ...prev,
                                  term: "01",
                                }));
                              }}
                            >
                              Spring
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="text-sm cursor-pointer"
                              onSelect={(e) => {
                                e.preventDefault();
                                setSemesterError(null);
                                setFormData((prev) => ({
                                  ...prev,
                                  term: "02",
                                }));
                              }}
                            >
                              Summer
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>

                      {/* Year custom dropdown */}
                      <div className="flex-1 flex flex-col gap-1">
                        <label className="text-xs font-medium text-gray-600">
                          Year
                        </label>
                        <DropdownMenu>
                          <DropdownMenuTrigger className="w-full flex items-center justify-between px-2 py-1 border rounded-md text-sm bg-white cursor-pointer hover:bg-gray-50">
                            <span>{yearLabel}</span>
                            <span className="text-gray-400 text-xs">▼</span>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent
                            className="w-full"
                            align="end"
                            sideOffset={4}
                          >
                            {Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() - 5 + i)).map((year) => (
                              <DropdownMenuItem
                                key={year}
                                className="text-sm cursor-pointer"
                                onSelect={(e) => {
                                  e.preventDefault();
                                  setSemesterError(null);
                                  setFormData((prev) => ({
                                    ...prev,
                                    year,
                                  }));
                                }}
                              >
                                {year}-{Number(year) + 1}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label className="text-xs font-medium text-gray-600">
                        Label
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Junior Spring"
                        className="border px-2 py-1 rounded-md text-sm bg-white cursor-text"
                        name="title"
                        value={formData.title}
                        onChange={handleInputChange}
                        onKeyDown={(e) =>
                          e.key === "Enter" && handleInputSubmit()
                        }
                      />
                    </div>

                    {semesterError && (
                      <p role="alert" className="text-xs text-red-600">
                        {semesterError}
                      </p>
                    )}

                    {duplicateSemester && (
                      <p id="duplicate-semester-message" role="alert" className="text-sm text-red-700">
                        A semester for this term and year already exists in this worksheet.
                        Choose a different term or year.
                      </p>
                    )}
                    <button
                      type="button"
                      onClick={handleInputSubmit}
                      disabled={isSavingSemester || !activeWorksheetId}
                      aria-describedby={duplicateSemester ? "duplicate-semester-message" : undefined}
                      className="mt-1 w-full px-3 py-2 rounded-md bg-brand-blue text-white text-sm font-medium hover:bg-blue-700 transition cursor-pointer"
                    >
                      Create semester
                    </button>
                  </div>
                </DropdownMenuContent>
              </DropdownMenu>

              {/* Worksheets dropdown */}
              <DropdownMenu
                onOpenChange={(open) => {
                  // when the menu fully closes (click outside, Esc, etc.),
                  // clear any rename/delete/new-inline UIs
                  if (!open) {
                    resetWorksheetInlineState();
                  }
                }}
              >
                <DropdownMenuTrigger className="flex items-center gap-2 px-3 py-2 border rounded-md bg-white text-sm font-medium shadow-sm hover:bg-gray-50 cursor-pointer max-w-[16rem]">
                  <span className="truncate cursor-pointer">
                    {activeWorksheet?.name ?? "Select worksheet"}
                  </span>
                  <span className="text-gray-400 text-xs pointer-events-none">
                    ▼
                  </span>
                </DropdownMenuTrigger>

                <DropdownMenuContent
                  className="max-w-[18rem]"
                  align="end"
                  sideOffset={6}
                >
                  <DropdownMenuLabel className="text-xs text-gray-500">
                    Active Worksheet
                  </DropdownMenuLabel>

                  {worksheets.map((w) => {
                    const isMain = isMainId(w.id);
                    const isActive = w.id === activeWorksheetId;
                    const isRowRenaming = isRenaming && renameTargetId === w.id;
                    const isRowDeleting = isDeleting && deleteTargetId === w.id;

                    return (
                      <DropdownMenuItem
                        key={w.id}
                        // Prevent default "select" behavior so we can control clicks inside
                        onSelect={(e) => e.preventDefault()}
                        className={`text-sm flex items-center justify-between gap-2 ${
                          isActive
                            ? "bg-gray-100 font-medium"
                            : "cursor-pointer"
                        }`}
                      >
                        {/* Normal row */}
                        {!isRowRenaming && !isRowDeleting && (
                          <>
                            <button
                              type="button"
                              className="truncate text-left flex-1"
                              onClick={() => {
                                setActiveWorksheet(w.id);
                              }}
                            >
                              {w.name}
                            </button>

                            {/* Inline actions for non-main worksheets */}
                            <div className="flex items-center gap-1 ml-2">
                              {!isMain && (
                                <>
                                  <button
                                    type="button"
                                    className="p-1 rounded hover:bg-gray-200 cursor-pointer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      beginRename(w.id, w.name);
                                    }}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    className="p-1 rounded hover:bg-red-50 text-red-600 cursor-pointer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      beginDelete(w.id);
                                    }}
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </>
                        )}

                        {/* Inline rename state for this row */}
                        {isRowRenaming && (
                          <div className="flex flex-col gap-1 w-full text-xs">
                            <span className="text-gray-600">
                              Rename "{w.name}"
                            </span>
                            <input
                              className="w-full border rounded-md px-2 py-1 bg-white"
                              value={renameValue}
                              onChange={(e) => {
                                setRenameValue(e.target.value);
                              }}
                              autoFocus
                              onFocus={(e) => e.target.select()}
                              onClick={(e) => e.stopPropagation()}
                            />

                            {renameError && (
                              <p className="text-xs text-red-600">
                                {renameError}
                              </p>
                            )}
                            <div className="flex justify-end gap-2 mt-1">
                              <button
                                type="button"
                                className="px-2 py-1 rounded-md border bg-white hover:bg-gray-50 cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelRename();
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="px-2 py-1 rounded-md bg-brand-blue text-white hover:bg-blue-700 cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  commitRename();
                                }}
                              >
                                Save
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Inline delete confirm for this row */}
                        {isRowDeleting && (
                          <div className="flex flex-col gap-1 w-full text-xs">
                            <span className="text-gray-700">
                              Delete "{w.name}"? This cannot be undone.
                            </span>
                            <div className="flex justify-end gap-2 mt-1">
                              <button
                                type="button"
                                className="px-2 py-1 rounded-md border bg-white hover:bg-gray-50 cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cancelDelete();
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="px-2 py-1 rounded-md bg-red-600 text-white hover:bg-red-700 cursor-pointer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  confirmDelete();
                                }}
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        )}
                      </DropdownMenuItem>
                    );
                  })}

                  <DropdownMenuSeparator />

                  <DropdownMenuItem
                    onSelect={(e) => e.preventDefault()}
                    className="cursor-pointer text-sm"
                  >
                    {!isCreating ? (
                      <button
                        type="button"
                        className="w-full text-left"
                        onClick={(e) => {
                          e.stopPropagation();
                          beginCreate();
                        }}
                      >
                        New worksheet
                      </button>
                    ) : (
                      <div className="flex flex-col gap-1 w-full text-xs">
                        <span className="text-gray-700">
                          New worksheet name
                        </span>
                        <input
                          className="w-full border rounded-md px-2 py-1 bg-white"
                          value={newWorksheetName}
                          onChange={(e) => {
                            setNewWorksheetName(e.target.value);
                          }}
                          autoFocus
                          onFocus={(e) => e.target.select()}
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitCreate();
                            } else if (e.key === "Escape") {
                              e.preventDefault();
                              cancelCreate();
                            }
                          }}
                        />

                        {newWorksheetError && (
                          <p className="text-xs text-red-600">
                            {newWorksheetError}
                          </p>
                        )}
                      </div>
                    )}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </header>

        {showAddCourseGuidance && (
          <section
            aria-labelledby="add-classes-guidance-heading"
            className="mx-6 mb-4 rounded-lg border border-blue-200 bg-blue-50 p-4"
          >
            <h2
              id="add-classes-guidance-heading"
              className="text-sm font-semibold text-gray-900"
            >
              Add classes to your plan
            </h2>
            <p className="mt-1 text-sm text-gray-600">
              Search the course catalog on the left, then drag a course into an
              unlocked semester. You can also select the gray + tile in a
              semester and choose a course from the Catalog tab.
            </p>
          </section>
        )}

        <hr className="border-gray-200 border-t-3" />

        {semesterError && (
          <div role="alert" className="mx-6 mt-4 text-sm text-red-700">
            {semesterError}{" "}
            <button
              type="button"
              disabled={isSavingSemester}
              className="underline cursor-pointer disabled:opacity-50"
              onClick={() => {
                if (activeWorksheetId) initializedWorksheets.current.delete(activeWorksheetId);
                setInitializationAttempt((attempt) => attempt + 1);
              }}
            >
              Retry loading plan
            </button>
          </div>
        )}
        {isSavingSemester && <p role="status" className="mx-6 mt-4 text-sm text-gray-600">Saving semesters…</p>}

        <button
          type="button"
          disabled={isSavingSemester || !activeWorksheetId || semestersSorted.length === 0}
          onClick={() => saveSemester(emptySemester(adjacentSemester(semestersSorted[0].season, -1)))}
          className="mx-6 mt-6 flex w-[calc(100%-3rem)] items-center justify-center gap-2 rounded-lg border-2 border-dashed border-blue-300 bg-blue-50 p-3 font-medium text-brand-blue hover:bg-blue-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span aria-hidden="true">+</span> Insert semester before
          {semestersSorted.length > 0 && <span className="text-sm">({emptySemester(adjacentSemester(semestersSorted[0].season, -1)).title})</span>}
        </button>

        {semestersSorted.map((semester) => (
          <SemesterOutput
            key={semester.id}
            semester={semester}
            onAddCustomCourse={() => openCustomCourseModal(semester)}
            onCourseClick={openCourseDetailsModal}
          />
        ))}
        <button
          type="button"
          disabled={isSavingSemester || !activeWorksheetId || semestersSorted.length === 0}
          onClick={() => saveSemester(emptySemester(adjacentSemester(semestersSorted[semestersSorted.length - 1].season, 1)))}
          className="mx-6 mb-6 flex w-[calc(100%-3rem)] items-center justify-center gap-2 rounded-lg border-2 border-dashed border-blue-300 bg-blue-50 p-3 font-medium text-brand-blue hover:bg-blue-100 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <span aria-hidden="true">+</span> Insert semester after
          {semestersSorted.length > 0 && <span className="text-sm">({emptySemester(adjacentSemester(semestersSorted[semestersSorted.length - 1].season, 1)).title})</span>}
        </button>
      </div>

      <CustomCourseModal
        open={isCustomCourseModalOpen}
        onClose={closeCustomCourseModal}
        semester={selectedSemester}
        catalogCourses={appData.courses}
        onAddCatalog={handleAddCatalogFromModal}
        onCreate={handleCreateCustomCourse}
      />
      <CourseDetailsModal
        open={selectedCourse !== null}
        course={selectedCourse}
        onClose={closeCourseDetailsModal}
      />
    </SidebarLayout>
  );
}

export default CoursePlanning;
