import assert from "node:assert/strict";
import test from "node:test";
import { challanDirectoryStatus } from "../src/lib/challan-status";
import { challanPrintGroups } from "../src/lib/fee-math";

test("challan directory maps paid, partial, overdue, unpaid, free and cancelled records", () => {
  const now = new Date("2026-12-01T12:00:00+05:00");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 100, paidAmountPKR: 100 }, 0, now), "PAID");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 100, paidAmountPKR: 20 }, 80, now), "PARTIALLY_PAID");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 100, paidAmountPKR: 0, dueDate: "2026-11-01" }, 100, now), "OVERDUE");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 100, paidAmountPKR: 0, dueDate: "2026-12-20" }, 100, now), "UNPAID");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 0 }, 0, now), "FREE_ZERO_PAYABLE");
  assert.equal(challanDirectoryStatus({ totalAmountPKR: 100, status: "VOIDED" }, 100, now), "CANCELLED");
});

test("bulk print permits the same student across months but rejects duplicate fee periods", () => {
  const multiMonth = challanPrintGroups([
    { studentId: "student-1", academicSession: "2026-27", month: "2026-11" },
    { studentId: "student-1", academicSession: "2026-27", month: "2026-12" },
  ]);
  assert.equal(multiMonth.length, 2);
  assert.throws(() => challanPrintGroups([
    { studentId: "student-1", academicSession: "2026-27", month: "2026-12" },
    { studentId: "student-1", academicSession: "2026-27", month: "2026-12" },
  ]));
  assert.equal(challanPrintGroups([{ studentId: "student-1", isVoided: true }]).length, 1);
});

