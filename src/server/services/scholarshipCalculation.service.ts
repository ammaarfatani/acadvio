/** Shared scholarship policy calculation. Amounts use the school's currency. */
export const scholarshipComponents = ["tuitionFee", "admissionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"] as const;
export type ScholarshipComponent = typeof scholarshipComponents[number];
export interface ScholarshipPolicy {
  percentage: number;
  eligibleComponents?: ScholarshipComponent[];
  effectiveDate?: Date | string;
}
const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export function calculateScholarship(
  components: Partial<Record<ScholarshipComponent, number>>,
  policy: ScholarshipPolicy | undefined,
  billingDate: Date,
  priorDeductions = 0,
) {
  if (!Number.isFinite(billingDate.getTime())) throw new Error("A valid billing date is required.");
  if (!Number.isFinite(priorDeductions) || priorDeductions < 0) throw new Error("Prior deductions must be non-negative.");
  const amounts = scholarshipComponents.map(key => {
    const amount = components[key] ?? 0;
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`Invalid ${key} amount.`);
    return amount;
  });
  const originalFee = round(amounts.reduce((sum, value) => sum + value, 0));
  const percentage = policy?.percentage ?? 0;
  if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) throw new Error("Scholarship percentage must be between 0 and 100.");
  const eligible = policy?.eligibleComponents ?? ["tuitionFee"];
  if (eligible.some(key => !scholarshipComponents.includes(key))) throw new Error("Invalid scholarship fee component.");
  const effectiveDate = policy?.effectiveDate ? new Date(policy.effectiveDate) : undefined;
  if (effectiveDate && !Number.isFinite(effectiveDate.getTime())) throw new Error("Invalid scholarship effective date.");
  const eligibleFee = round([...new Set(eligible)].reduce((sum, key) => sum + (components[key] ?? 0), 0));
  const availableFee = Math.max(0, round(originalFee - priorDeductions));
  const scholarshipDeduction = effectiveDate && effectiveDate > billingDate ? 0 : Math.min(availableFee, round(eligibleFee * percentage / 100));
  return { originalFee, eligibleFee, percentage, scholarshipDeduction, finalPayableFee: round(availableFee - scholarshipDeduction) };
}
