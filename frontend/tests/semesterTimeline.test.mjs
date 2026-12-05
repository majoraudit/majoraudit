import assert from "node:assert/strict";
import test from "node:test";
import {
  adjacentSemester,
  emptySemester,
  missingPlanSemesters,
} from "../src/pages/CoursePlanning/semesterTimeline.ts";

const codes = (semesters) => semesters.map((semester) => semester.season);
const freshmanPlan = [202503, 202601, 202603, 202701, 202703, 202801, 202803, 202901];

test("a fresh class of 2029 account in fall 2025 gets eight semesters", () => {
  const plan = missingPlanSemesters([], "2029", new Date(2025, 9, 1));
  assert.deepEqual(codes(plan), freshmanPlan);
  assert.equal(plan[0].title, "Fall 2025");
  assert.equal(plan[7].title, "Spring 2029");
  assert.ok(plan.every((semester) => !semester.isCompleted && semester.studentCourses.length === 0));
});

test("missing graduation year uses the current academic year, including spring and June rollover", () => {
  for (const date of [new Date(2025, 9, 1), new Date(2026, 0, 1), new Date(2026, 4, 31)]) {
    assert.deepEqual(codes(missingPlanSemesters([], undefined, date)), freshmanPlan);
  }
  assert.equal(missingPlanSemesters([], undefined, new Date(2026, 5, 1))[0].season, 202603);
});

test("fills gaps while leaving saved courses, custom titles and completion untouched", () => {
  const saved = [{ ...emptySemester(202503), title: "My first fall", isCompleted: true,
    studentCourses: [{ course: { title: "Calculus" } }] }, emptySemester(202602), emptySemester(203001)];
  const before = structuredClone(saved);
  const missing = codes(missingPlanSemesters(saved, "2029", new Date(2025, 9, 1)));
  assert.deepEqual(saved, before);
  assert.ok(!missing.includes(202503) && !missing.includes(202602) && !missing.includes(203001));
  assert.ok(missing.includes(202601) && missing.includes(202903));
});

test("existing semesters anchor a plan without a graduation year", () => {
  assert.deepEqual(codes(missingPlanSemesters([emptySemester(202601)], undefined,
    new Date(2026, 9, 1))), freshmanPlan.filter((code) => code !== 202601));
});

test("an old plan extends through the present and a full plan has no missing terms", () => {
  assert.deepEqual(missingPlanSemesters(freshmanPlan.map(emptySemester), "2029",
    new Date(2028, 9, 1)), []);
  assert.deepEqual(codes(missingPlanSemesters(freshmanPlan.map(emptySemester), "2029",
    new Date(2030, 9, 1))), [202903, 203001, 203003]);
});

test("adjacent insertion crosses years, skips summers, and handles a saved summer edge", () => {
  assert.equal(adjacentSemester(202503, -1), 202501);
  assert.equal(adjacentSemester(202501, -1), 202403);
  assert.equal(adjacentSemester(202503, 1), 202601);
  assert.equal(adjacentSemester(202601, 1), 202603);
  assert.equal(adjacentSemester(202602, -1), 202601);
  assert.equal(adjacentSemester(202602, 1), 202603);
});
