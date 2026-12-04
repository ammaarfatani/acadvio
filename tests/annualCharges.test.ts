import test from "node:test";
import assert from "node:assert/strict";
import { AnnualChargeAssignmentSchema } from "../src/server/validators/domain.validator";
import { FeeChargeObligation } from "../src/server/models/fee.model";
import { classifyAnnualChargeOccurrences } from "../src/server/services/annualChargeReconciliation";

const id = "64b000000000000000000001";

test("annual charge assignment validation requires school-owned scope references", () => {
  const result = AnnualChargeAssignmentSchema.safeParse({ academicSessionId: id, feeStructureId: id, feeComponentId: id, studentIds: [id], dueDate: "2026-04-10" });
  assert.equal(result.success, true);
  assert.equal(AnnualChargeAssignmentSchema.safeParse({ academicSessionId: "bad", feeStructureId: id, feeComponentId: id }).success, false);
});

test("assignment validation rejects duplicate student or class selections", () => {
  const result = AnnualChargeAssignmentSchema.safeParse({ academicSessionId: id, feeStructureId: id, feeComponentId: id, studentIds: [id, id] });
  assert.equal(result.success, false);
});

test("charge obligation schema has a database uniqueness key for both session and lifetime occurrences", () => {
  const index = FeeChargeObligation.schema.indexes().find(([keys, options]: any) => options?.unique && keys?.billingOccurrenceKey === 1);
  assert.ok(index, "unique billing occurrence index should be declared");
  const [keys] = index as any;
  for (const key of ["schoolId", "branchId", "studentId", "feeComponentId", "occurrenceScope", "billingOccurrenceKey"]) assert.equal(keys[key], 1);
});

test("charge obligations preserve distinct original, paid, and remaining amount fields", () => {
  const schema = FeeChargeObligation.schema;
  for (const key of ["originalAmountPKR", "scholarshipAmountPKR", "concessionAmountPKR", "waivedAmountPKR", "netPayablePKR", "paidAmountPKR", "outstandingAmountPKR", "allocationHistory", "auditHistory"]) assert.ok(schema.path(key), `${key} should be persisted`);
});

test("duplicate detection counts only persisted obligations matching the selected session and structure", () => {
  const expected = { studentIds: ["student-a", "student-b"], academicSessionId: "session-2026", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" };
  const result = classifyAnnualChargeOccurrences([
    { studentId: "student-a", academicSessionId: "session-2026", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" },
    { studentId: "student-b", academicSessionId: "session-2025", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" },
  ], expected);
  assert.deepEqual([...result.assignedStudentIds], ["student-a"]);
  assert.deepEqual([...result.inconsistentStudentIds], ["student-b"]);
});

test("a canonical row and a conflicting duplicate for one student require reconciliation", () => {
  const expected = { studentIds: ["student-a"], academicSessionId: "session-2026", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" };
  const result = classifyAnnualChargeOccurrences([
    { studentId: "student-a", academicSessionId: "session-2026", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" },
    { studentId: "student-a", academicSessionId: "session-2025", feeStructureId: "structure-a", feeComponentId: "component-a", occurrenceScope: "SESSION", billingOccurrenceKey: "session-2026" },
  ], expected);
  assert.equal(result.assignedStudentIds.size, 0);
  assert.equal(result.inconsistentStudentIds.size, 1);
});
