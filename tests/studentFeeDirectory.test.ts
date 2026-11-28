import assert from "node:assert/strict";
import test from "node:test";
import { matchesDirectoryReportType, summarizeStudentFeeRows } from "../src/server/services/studentFeeDirectory.service";

const fixtures = [
  { scholarshipPercentage: 0, effectiveMonthlyFee: 5000, hasStructure: true, feeStatus: "PAID", scholarshipDeduction: 0, categoryName: "Primary", className: "Class 1" },
  { scholarshipPercentage: 30, effectiveMonthlyFee: 3500, hasStructure: true, feeStatus: "PAID", scholarshipDeduction: 1500, categoryName: "Primary", className: "Class 1" },
  { scholarshipPercentage: 100, effectiveMonthlyFee: 0, hasStructure: true, feeStatus: "FREE", scholarshipDeduction: 5000, categoryName: "Primary", className: "Class 2" },
  // Full tuition scholarship, while non-tuition recurring charges remain payable.
  { scholarshipPercentage: 100, effectiveMonthlyFee: 700, hasStructure: true, feeStatus: "PAID", scholarshipDeduction: 5000, categoryName: "Secondary", className: "Class 6" },
  { scholarshipPercentage: 0, effectiveMonthlyFee: null, hasStructure: false, feeStatus: "UNASSIGNED", scholarshipDeduction: 0, categoryName: "Primary", className: "Class 1" },
];

test("report type matching separates scholarship from effective zero fee", () => {
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("SCHOLARSHIP", row)).length, 3);
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("PARTIAL", row)).length, 1);
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("FULL", row)).length, 2);
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("SPECIFIC", row, 30)).length, 1);
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("ZERO", row)).length, 1);
  assert.deepEqual(fixtures.filter((row) => matchesDirectoryReportType("REGULAR", row)).length, 1);
});

test("summary totals, scholarship percentages, and class distribution come from supplied records", () => {
  const summary = summarizeStudentFeeRows(fixtures);
  assert.equal(summary.totalStudents, 5);
  assert.equal(summary.freeStudents, 1);
  assert.equal(summary.scholarshipStudents, 3);
  assert.equal(summary.partialScholarshipStudents, 1);
  assert.equal(summary.fullScholarshipStudents, 2);
  assert.deepEqual(summary.scholarshipDistribution, [{ percentage: 30, count: 1 }, { percentage: 100, count: 2 }]);
  assert.deepEqual(summary.classWiseBreakdown.find((item) => item.className === "Primary / Class 1"), { className: "Primary / Class 1", totalStudents: 3, zeroFeeStudents: 0, remainingStudents: 3 });
});
