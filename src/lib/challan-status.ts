export type ChallanDirectoryStatus = "PAID" | "UNPAID" | "PARTIALLY_PAID" | "OVERDUE" | "FREE_ZERO_PAYABLE" | "CANCELLED";

export function challanDirectoryStatus(challan: any, currentPayablePKR: number, asOf = new Date(), isFree = false): ChallanDirectoryStatus {
  if (challan.isVoided || challan.status === "VOIDED") return "CANCELLED";
  if (currentPayablePKR <= 0) return Number(challan.totalAmountPKR || 0) <= 0 || isFree ? "FREE_ZERO_PAYABLE" : "PAID";
  if (Number(challan.paidAmountPKR || 0) > 0) return "PARTIALLY_PAID";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(asOf);
  const dueDate = challan.dueDate ? new Date(challan.dueDate) : null;
  const todayStart = new Date(`${today}T00:00:00+05:00`);
  return dueDate && dueDate.getTime() < todayStart.getTime() ? "OVERDUE" : "UNPAID";
}
