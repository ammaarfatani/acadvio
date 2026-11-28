import assert from "node:assert/strict";
import test from "node:test";
import { ExamScheduleSchema } from "../src/server/validators/domain.validator";

const objectId = "507f1f77bcf86cd799439011";

test("exam schedule validation accepts a configured stable definition id and custom name", () => {
  const parsed = ExamScheduleSchema.parse({
    title: "First Term 2026",
    examDefinitionId: objectId,
    term: "First Term",
    academicSessionId: objectId,
    classes: [objectId],
    sections: [],
    startDate: "2026-01-10",
    endDate: "2026-01-20",
    status: "DRAFT",
  });

  assert.equal(parsed.examDefinitionId, objectId);
  assert.equal(parsed.term, "First Term");
  assert.equal(parsed.title, "First Term 2026");
});

test("exam schedule validation preserves legacy periods without a definition id", () => {
  const parsed = ExamScheduleSchema.parse({
    title: "Mid-Term 2025",
    term: "MID_TERM",
    academicSessionId: objectId,
    classes: [objectId],
    startDate: "2025-09-01",
    endDate: "2025-09-10",
    status: "DRAFT",
  });

  assert.equal(parsed.examDefinitionId, undefined);
  assert.equal(parsed.term, "MID_TERM");
});
