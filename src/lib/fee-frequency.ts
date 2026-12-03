export const FEE_BILLING_FREQUENCIES = [
  "MONTHLY",
  "QUARTERLY",
  "HALF_YEARLY",
  "ANNUALLY",
  "ONE_TIME",
  "PER_EXAMINATION",
  "CUSTOM_SCHEDULE",
] as const;

export type FeeBillingFrequency = (typeof FEE_BILLING_FREQUENCIES)[number];

export interface ScheduledFeeComponent {
  amount: number;
  billingFrequency?: FeeBillingFrequency;
  billingMonth?: number;
  billingMonths?: number[];
}

/** Legacy custom components have no frequency field and remain monthly. */
export function isFeeComponentDue(
  component: ScheduledFeeComponent,
  month: string,
  firstChallanForStudent = false,
): boolean {
  const monthNumber = monthNumberFromLabel(month);
  if (!monthNumber) return false;

  const frequency = component.billingFrequency || "MONTHLY";
  if (component.billingMonth !== undefined && !validMonth(component.billingMonth)) return false;
  const anchor = validMonth(component.billingMonth) ? component.billingMonth : 1;
  switch (frequency) {
    case "MONTHLY":
      return true;
    case "QUARTERLY":
      return (monthNumber - anchor + 12) % 3 === 0;
    case "HALF_YEARLY":
      return (monthNumber - anchor + 12) % 6 === 0;
    case "ANNUALLY":
      return monthNumber === anchor;
    case "ONE_TIME":
      return firstChallanForStudent;
    case "PER_EXAMINATION":
    case "CUSTOM_SCHEDULE":
      return component.billingMonths?.includes(monthNumber) ?? false;
    default:
      return false;
  }
}

export function monthlyFeeComponentTotal<T extends ScheduledFeeComponent>(components: T[] = []): number {
  return roundMoney(components
    .filter((component) => (component.billingFrequency || "MONTHLY") === "MONTHLY")
    .reduce((total, component) => total + Math.max(0, Number(component.amount) || 0), 0));
}

function monthNumberFromLabel(label: string): number | null {
  const trimmed = String(label || "").trim();
  const numeric = Number(trimmed);
  if (validMonth(numeric)) return numeric;
  const date = new Date(trimmed);
  if (!Number.isNaN(date.getTime())) return date.getUTCMonth() + 1;
  const match = trimmed.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i);
  if (!match) return null;
  const key = match[1].toLowerCase().slice(0, 3);
  return ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(key) + 1;
}

function validMonth(value: unknown): value is number {
  return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 12;
}

function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
