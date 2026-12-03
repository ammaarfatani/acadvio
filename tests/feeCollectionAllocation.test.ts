import assert from "node:assert/strict";
import test from "node:test";
import { CollectMultiplePaymentSchema } from "../src/server/validators/domain.validator";
import { allocateOldestFirst, calculateFeeAllocation } from "../src/lib/fee-collection-math";
import { FeeCalculationService } from "../src/server/services/feeCalculation.service";
import { buildRecordedCollectionRows } from "../src/server/services/feeCollectionReport.service";

const base = {
  requestId: "00000000-0000-4000-8000-000000000001",
  studentId: "64b000000000000000000001",
  paymentDate: "2026-12-01",
  paymentMethod: "Cash" as const,
  allocations: [{ challanId: "64b000000000000000000002", amountPKR: 75 }],
};

test("multiple collection accepts partial payments allocated to unique challans", () => {
  assert.equal(CollectMultiplePaymentSchema.safeParse(base).success, true);
});

test("multiple collection rejects duplicate challan allocation", () => {
  const result = CollectMultiplePaymentSchema.safeParse({ ...base, allocations: [...base.allocations, { challanId: base.allocations[0].challanId, amountPKR: 10 }] });
  assert.equal(result.success, false);
});

test("component allocation must match each challan payment amount", () => {
  const result = CollectMultiplePaymentSchema.safeParse({ ...base, allocations: [{ ...base.allocations[0], components: [{ key: "tuitionFee", label: "Tuition fee", amountPKR: 50 }] }] });
  assert.equal(result.success, false);
});

test("approved discount may be submitted as adjustment plus payment but requires a reason", () => {
  const allocation = { challanId: base.allocations[0].challanId, amountPKR: 75, discountPKR: 25, discountReason: "Synthetic approved discount" };
  assert.equal(CollectMultiplePaymentSchema.safeParse({ ...base, allocations: [allocation] }).success, true);
  const withoutReason = CollectMultiplePaymentSchema.safeParse({ ...base, allocations: [{ ...allocation, discountReason: "" }] });
  assert.equal(withoutReason.success, false);
});

test("zero payment allocation is allowed only when a fee adjustment is recorded", () => {
  const adjustmentOnly = { ...base, allocations: [{ challanId: base.allocations[0].challanId, amountPKR: 0, discountPKR: 10, discountReason: "Synthetic adjustment" }] };
  assert.equal(CollectMultiplePaymentSchema.safeParse(adjustmentOnly).success, true);
  assert.equal(CollectMultiplePaymentSchema.safeParse({ ...adjustmentOnly, allocations: [{ ...adjustmentOnly.allocations[0], discountPKR: 0, discountReason: undefined }] }).success, false);
});

test("partial collection leaves the unpaid amount on its original month", () => {
  const november = calculateFeeAllocation({ outstandingPKR: 3500, outstandingPrincipalPKR: 3500, outstandingFinePKR: 0, receivedPKR: 3500 });
  const december = calculateFeeAllocation({ outstandingPKR: 3500, outstandingPrincipalPKR: 3500, outstandingFinePKR: 0, receivedPKR: 1500 });
  assert.equal(november.remainingPKR, 0);
  assert.equal(december.remainingPKR, 2000);
  assert.equal(november.receivedPKR + december.receivedPKR, 5000);
});

test("approved discount settles only the portion it adjusts, without treating it as received revenue", () => {
  const allocation = calculateFeeAllocation({ outstandingPKR: 3500, outstandingPrincipalPKR: 3500, outstandingFinePKR: 0, discountPKR: 2000, receivedPKR: 1500 });
  assert.equal(allocation.totalCollectiblePKR, 1500);
  assert.equal(allocation.remainingPKR, 0);
  assert.equal(allocation.receivedPKR, 1500);
  assert.equal(allocation.discountPKR, 2000);
});

test("discount with partial payment preserves the remaining balance", () => {
  const allocation = calculateFeeAllocation({ outstandingPKR: 7000, outstandingPrincipalPKR: 7000, outstandingFinePKR: 0, discountPKR: 1000, receivedPKR: 5000 });
  assert.equal(allocation.totalCollectiblePKR, 6000);
  assert.equal(allocation.remainingPKR, 1000);
});

test("automatic allocation pays oldest selected obligation first", () => {
  const result = allocateOldestFirst([
    { id: "nov", outstandingPKR: 3500, outstandingPrincipalPKR: 3500, outstandingFinePKR: 0 },
    { id: "dec", outstandingPKR: 3500, outstandingPrincipalPKR: 3500, outstandingFinePKR: 0 },
  ], 5000);
  assert.deepEqual(result, [{ id: "nov", receivedPKR: 3500, pendingPKR: 0 }, { id: "dec", receivedPKR: 1500, pendingPKR: 2000 }]);
});

test("fine waiver remains distinct from discount and payment", () => {
  const allocation = calculateFeeAllocation({ outstandingPKR: 4000, outstandingPrincipalPKR: 3500, outstandingFinePKR: 500, discountPKR: 0, fineWaiverPKR: 300, receivedPKR: 3700 });
  assert.equal(allocation.adjustedFinePKR, 200);
  assert.equal(allocation.totalCollectiblePKR, 3700);
  assert.equal(allocation.remainingPKR, 0);
});

test("collection report uses saved lab and annual allocations and leaves legacy receipts unallocated", () => {
  const challans = [{ _id: "challan-1", studentName: "Synthetic Student", rollNumber: "S-1", className: "Class 5", sectionName: "A" }];
  const result = buildRecordedCollectionRows([
    { challanId: "challan-1", studentName: "Synthetic Student", rollNumber: "S-1", amountPKR: 2500, paidAt: new Date("2026-11-05T00:00:00Z"), allocationBreakdown: [
      { key: "tuitionFee", amountPKR: 1500 },
      { key: "custom:0", amountPKR: 500, componentType: "LAB_FEE", billingFrequency: "MONTHLY" },
      { key: "custom:1", amountPKR: 500, componentType: "ANNUAL_CHARGE", billingFrequency: "ANNUALLY" },
    ] },
    { challanId: "challan-1", studentName: "Synthetic Student", rollNumber: "S-1", amountPKR: 300, paidAt: new Date("2026-11-06T00:00:00Z") },
  ], challans);
  assert.deepEqual(result.rows.map(row => [row.tuitionFeePKR, row.labFeePKR, row.annualChargesPKR, row.unallocatedPKR, row.totalPKR]), [
    [1500, 500, 500, 0, 2500],
    [0, 0, 0, 300, 300],
  ]);
  assert.equal(result.totalCollectedPKR, 2800);
  assert.equal(result.unallocatedPKR, 300);
  assert.equal(result.rows.reduce((sum, row) => sum + row.labFeePKR, 0), 500);
  assert.equal(result.rows.reduce((sum, row) => sum + row.annualChargesPKR, 0), 500);
});

test("allocation rejects excess discounts, waivers, receipts and negative amounts", () => {
  assert.throws(() => calculateFeeAllocation({ outstandingPKR: 100, outstandingPrincipalPKR: 80, outstandingFinePKR: 20, discountPKR: 81 }));
  assert.throws(() => calculateFeeAllocation({ outstandingPKR: 100, outstandingPrincipalPKR: 80, outstandingFinePKR: 20, fineWaiverPKR: 21 }));
  assert.throws(() => calculateFeeAllocation({ outstandingPKR: 100, outstandingPrincipalPKR: 80, outstandingFinePKR: 20, receivedPKR: 101 }));
  assert.throws(() => calculateFeeAllocation({ outstandingPKR: 100, outstandingPrincipalPKR: 80, outstandingFinePKR: 20, discountPKR: -1 }));
});

test("stored late fines remain payable after policy changes and approved waivers apply once", () => {
  const dueDate = new Date("2026-01-01T00:00:00Z");
  const asOf = new Date("2026-02-01T00:00:00Z");
  const challan = { dueDate, remainingAmountPKR: 120, totalAmountPKR: 120, paidAmountPKR: 0, status: "PENDING", feeBreakdown: { tuitionFee: 100, lateFeeFine: 20 }, lateFinePolicyModel: "DISABLED" };
  assert.equal(FeeCalculationService.evaluateCurrentPayable(challan, asOf).payableAmount, 120);
  const adjusted = { ...challan, remainingAmountPKR: 110, totalAmountPKR: 110, approvedFineWaiverPKR: 10, feeBreakdown: { ...challan.feeBreakdown, lateFeeFine: 10 } };
  assert.equal(FeeCalculationService.evaluateCurrentPayable(adjusted, asOf).payableAmount, 110);
});

