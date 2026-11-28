import assert from "node:assert/strict";
import test from "node:test";
import { calculateAssessment } from "../src/server/services/assessmentMath";

const subject = { _id: "sub-a", name: "Mathematics", totalMarks: 100, passingMarks: 33 };
const results = [
  { examId: "exam-a", needsProcessing: false, subjectScores: [{ subjectId: "sub-a", maxMarks: 20, obtainedMarks: 18, grade: "A" }] },
  { examId: "exam-b", needsProcessing: false, subjectScores: [{ subjectId: "sub-a", maxMarks: 100, obtainedMarks: 70, grade: "B" }] },
];
const grades = [{ grade: "A", minPercentage: 0, maxPercentage: 100 }];
const base = { components: [{ examId: "exam-a" }, { examId: "exam-b" }], absence: "INCOMPLETE", requireAllSubjects: true };

test("direct aggregation and equal exam average normalize different maximum marks", () => {
  const aggregate = calculateAssessment({ ...base, method: "CUMULATIVE" }, [subject], results, grades);
  const average = calculateAssessment({ ...base, method: "AVERAGE" }, [subject], results, grades);
  assert.equal(aggregate.rows[0].percentage, (88 / 120) * 100);
  assert.equal(average.rows[0].percentage, 80);
  assert.equal(average.overall.percentage, 80);
  assert.equal(average.rows[0].total, null);
});

test("weighted method applies configured normalized weights and checks pass rule", () => {
  const result = calculateAssessment({ ...base, method: "WEIGHTED", components: [{ examId: "exam-a", weight: 25 }, { examId: "exam-b", weight: 75 }], passingMode: "BOTH", passingPercentage: 76 }, [subject], results, grades);
  assert.equal(result.rows[0].percentage, 75);
  assert.equal(result.overall.status, "FAILED");
});
