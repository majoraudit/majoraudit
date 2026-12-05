import assert from "node:assert/strict";
import test from "node:test";

import {
  getPlanSetupDescription,
  getPlanSetupState,
} from "../src/pages/Dashboard/getPlanSetupState.ts";
import {
  createAddSemesterNavigationState,
  readAddSemesterIntent,
  resolveAddSemesterIntent,
} from "../src/pages/CoursePlanning/coursePlanningNavigation.ts";

const generalDegree = {
  id: 1,
  catalog_year: "2026-2027",
  major_id: "general_degree",
  program_id: "general_degree",
  declared_choices: {},
  fact_ids: [],
};

const declaredMajor = {
  ...generalDegree,
  id: 2,
  major_id: "computer_science",
  program_id: "computer_science_bs",
};

function semester(studentCourses = []) {
  return {
    id: 1,
    season: 202603,
    title: "Fall 2026",
    studentCourses,
    isCompleted: false,
  };
}

function worksheet({ majors = [generalDegree], semesters = [] } = {}) {
  return {
    id: "1",
    name: "Main Worksheet",
    majors,
    studentSemesters: semesters,
  };
}

test("waits for the active worksheet and persisted courses to load", () => {
  assert.equal(getPlanSetupState(undefined), null);

  const hydratingSemester = {
    ...semester(),
    _rawClasses: [{ id: 1, course: 123 }],
  };
  assert.equal(
    getPlanSetupState(worksheet({ semesters: [hydratingSemester] })),
    null,
  );
});

test("shows both actions when neither a declared major nor courses exist", () => {
  assert.deepEqual(getPlanSetupState(worksheet()), {
    needsMajor: true,
    needsCourses: true,
    needsSemester: true,
  });
});

test("shows only the course action when a declared major exists", () => {
  assert.deepEqual(
    getPlanSetupState(worksheet({ majors: [generalDegree, declaredMajor] })),
    {
      needsMajor: false,
      needsCourses: true,
      needsSemester: true,
    },
  );
});

test("does not ask for a semester when an empty semester already exists", () => {
  assert.deepEqual(
    getPlanSetupState(worksheet({ semesters: [semester()] })),
    {
      needsMajor: true,
      needsCourses: true,
      needsSemester: false,
    },
  );
});

test("shows only the major action when courses exist", () => {
  assert.deepEqual(
    getPlanSetupState(
      worksheet({ semesters: [semester([{ course: { id: 123 } }])] }),
    ),
    {
      needsMajor: true,
      needsCourses: false,
      needsSemester: false,
    },
  );
});

test("needs neither action when both are present", () => {
  assert.deepEqual(
    getPlanSetupState(
      worksheet({
        majors: [generalDegree, declaredMajor],
        semesters: [semester([{ course: { id: 123 } }])],
      }),
    ),
    {
      needsMajor: false,
      needsCourses: false,
      needsSemester: false,
    },
  );
});

test("recomputes from the newly active worksheet", () => {
  const completeWorksheet = worksheet({
    majors: [generalDegree, declaredMajor],
    semesters: [semester([{ course: { id: 123 } }])],
  });
  const emptyWorksheet = worksheet();

  assert.equal(getPlanSetupState(completeWorksheet)?.needsMajor, false);
  assert.equal(getPlanSetupState(emptyWorksheet)?.needsMajor, true);
  assert.equal(getPlanSetupState(emptyWorksheet)?.needsCourses, true);
});

test("dashboard copy mentions only unfinished actions", () => {
  assert.equal(
    getPlanSetupDescription({
      needsMajor: false,
      needsCourses: true,
      needsSemester: true,
    }),
    "Add your first semester, then start planning classes.",
  );
  assert.equal(
    getPlanSetupDescription({
      needsMajor: false,
      needsCourses: true,
      needsSemester: false,
    }),
    "Add classes to see your progress here.",
  );
  assert.equal(
    getPlanSetupDescription({
      needsMajor: true,
      needsCourses: false,
      needsSemester: false,
    }),
    "Choose a major to see how your classes fit its requirements.",
  );
});

test("the add-semester intent targets a specific worksheet", () => {
  const navigationState = createAddSemesterNavigationState("2");
  const intent = readAddSemesterIntent(navigationState);

  assert.deepEqual(intent, { type: "add-semester", worksheetId: "2" });
  assert.equal(
    resolveAddSemesterIntent(intent, [worksheet(), { ...worksheet(), id: "2" }], "1"),
    "select-worksheet",
  );
  assert.equal(
    resolveAddSemesterIntent(intent, [worksheet(), { ...worksheet(), id: "2" }], "2"),
    "open",
  );
});

test("the add-semester intent waits for loading and discards stale requests", () => {
  const intent = readAddSemesterIntent(
    createAddSemesterNavigationState("2"),
  );

  assert.equal(resolveAddSemesterIntent(intent, [], null), "wait");
  assert.equal(resolveAddSemesterIntent(intent, [worksheet()], "1"), "discard");
  assert.equal(
    resolveAddSemesterIntent(
      intent,
      [{ ...worksheet(), id: "2", studentSemesters: [semester()] }],
      "2",
    ),
    "discard",
  );
});

test("a consumed add-semester intent does not repeat", () => {
  assert.equal(readAddSemesterIntent(null), null);
  assert.equal(resolveAddSemesterIntent(null, [worksheet()], "1"), "none");
});
