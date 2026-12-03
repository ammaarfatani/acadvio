import test from "node:test";
import assert from "node:assert/strict";
import { isFeeComponentDue, monthlyFeeComponentTotal } from "../src/lib/fee-frequency";
import { FeeCalculationService } from "../src/server/services/feeCalculation.service";

test("legacy components with no billing frequency continue monthly", () => {
  const legacy = { amount: 1250 };
  assert.equal(isFeeComponentDue(legacy, "2026-04"), true);
  assert.equal(isFeeComponentDue(legacy, "2026-12"), true);
  assert.equal(monthlyFeeComponentTotal([legacy]), 1250);
});

test("quarterly and half-yearly schedules repeat from configured anchor month", () => {
  const quarterly = { amount: 500, billingFrequency: "QUARTERLY" as const, billingMonth: 4 };
  assert.equal(isFeeComponentDue(quarterly, "2026-04"), true);
  assert.equal(isFeeComponentDue(quarterly, "2026-07"), true);
  assert.equal(isFeeComponentDue(quarterly, "2026-06"), false);
  const halfYearly = { amount: 800, billingFrequency: "HALF_YEARLY" as const, billingMonth: 9 };
  assert.equal(isFeeComponentDue(halfYearly, "2026-09"), true);
  assert.equal(isFeeComponentDue(halfYearly, "2027-03"), true);
  assert.equal(isFeeComponentDue(halfYearly, "2027-02"), false);
});

test("annual, one-time, examination and custom schedules are evaluated deterministically", () => {
  const annual = { amount: 1000, billingFrequency: "ANNUALLY" as const, billingMonth: 8 };
  assert.equal(isFeeComponentDue(annual, "2026-08"), true);
  assert.equal(isFeeComponentDue(annual, "2026-09"), false);
  const oneTime = { amount: 10000, billingFrequency: "ONE_TIME" as const };
  assert.equal(isFeeComponentDue(oneTime, "2026-04", false), false);
  assert.equal(isFeeComponentDue(oneTime, "2026-04", true), true);
  const exam = { amount: 800, billingFrequency: "PER_EXAMINATION" as const, billingMonths: [3, 8] };
  const custom = { amount: 250, billingFrequency: "CUSTOM_SCHEDULE" as const, billingMonths: [1, 6, 12] };
  assert.equal(isFeeComponentDue(exam, "2026-08"), true);
  assert.equal(isFeeComponentDue(exam, "2026-09"), false);
  assert.equal(isFeeComponentDue(custom, "2026-06"), true);
});

test("monthly total excludes charges on non-monthly schedules", () => {
  assert.equal(monthlyFeeComponentTotal([
    { amount: 3000, billingFrequency: "MONTHLY" },
    { amount: 5000, billingFrequency: "ANNUALLY", billingMonth: 4 },
    { amount: 900, billingFrequency: "QUARTERLY", billingMonth: 1 },
  ]), 3000);
});

test("invalid or unrecognized billing months never schedule a charge", () => {
  assert.equal(isFeeComponentDue({ amount: 50, billingFrequency: "MONTHLY" }, "not-a-month"), false);
  assert.equal(isFeeComponentDue({ amount: 50, billingFrequency: "ANNUALLY", billingMonth: 13 }, "2026-01"), false);
});

test("challan calculation includes an annual custom component only in its configured month", () => {
  const input = {
    student: { name: "Synthetic Student" },
    structure: {
      title: "Synthetic Structure",
      tuitionFee: 3500,
      customCharges: [
        { label: "Annual Resources", amount: 5000, billingFrequency: "ANNUALLY" as const, billingMonth: 4 },
        { label: "Monthly Lab", amount: 300, billingFrequency: "MONTHLY" as const },
      ],
    },
    dueDate: new Date("2026-04-10T00:00:00Z"),
  };
  const april = FeeCalculationService.calculateStudentChallan({ ...input, month: "2026-04" });
  const may = FeeCalculationService.calculateStudentChallan({ ...input, month: "2026-05" });
  assert.deepEqual(april.feeBreakdown.customCharges?.map((charge) => charge.label), ["Annual Resources", "Monthly Lab"]);
  assert.equal(april.totalAmountPKR, 8800);
  assert.deepEqual(may.feeBreakdown.customCharges?.map((charge) => charge.label), ["Monthly Lab"]);
  assert.equal(may.totalAmountPKR, 3800);
});
