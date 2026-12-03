export type FeeAllocationInput = {
  outstandingPKR: number;
  outstandingPrincipalPKR: number;
  outstandingFinePKR: number;
  discountPKR?: number;
  fineWaiverPKR?: number;
  receivedPKR?: number;
};

export type FeeAllocationResult = {
  discountPKR: number;
  fineWaiverPKR: number;
  adjustedPrincipalPKR: number;
  adjustedFinePKR: number;
  totalCollectiblePKR: number;
  receivedPKR: number;
  remainingPKR: number;
};

const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;

export function calculateFeeAllocation(input: FeeAllocationInput): FeeAllocationResult {
  const values = [input.outstandingPKR, input.outstandingPrincipalPKR, input.outstandingFinePKR, input.discountPKR || 0, input.fineWaiverPKR || 0, input.receivedPKR || 0];
  if (values.some(value => !Number.isFinite(value) || value < 0)) throw new Error("Amounts must be zero or greater.");
  const outstanding = round(input.outstandingPKR);
  const principal = round(input.outstandingPrincipalPKR);
  const fine = round(input.outstandingFinePKR);
  const discount = round(input.discountPKR || 0);
  const waiver = round(input.fineWaiverPKR || 0);
  const received = round(input.receivedPKR || 0);
  if (Math.abs(principal + fine - outstanding) > 0.02) throw new Error("Principal and outstanding fine must equal the total outstanding amount.");
  if (discount > principal) throw new Error("Discount cannot exceed the outstanding fee amount.");
  if (waiver > fine) throw new Error("Fine waiver cannot exceed the outstanding fine.");
  const adjustedPrincipal = round(principal - discount);
  const adjustedFine = round(fine - waiver);
  const collectible = round(adjustedPrincipal + adjustedFine);
  if (received > collectible) throw new Error("Received amount cannot exceed the adjusted payable amount.");
  return { discountPKR: discount, fineWaiverPKR: waiver, adjustedPrincipalPKR: adjustedPrincipal, adjustedFinePKR: adjustedFine, totalCollectiblePKR: collectible, receivedPKR: received, remainingPKR: round(collectible - received) };
}

export function allocateOldestFirst<T extends { id: string; outstandingPKR: number; outstandingPrincipalPKR: number; outstandingFinePKR: number; discountPKR?: number; fineWaiverPKR?: number }>(rows: T[], totalReceivedPKR: number) {
  if (!Number.isFinite(totalReceivedPKR) || totalReceivedPKR < 0) throw new Error("Enter a valid total received amount.");
  let remaining = round(totalReceivedPKR);
  const allocations = rows.map(row => {
    const amounts = calculateFeeAllocation({ ...row, receivedPKR: 0 });
    const receivedPKR = round(Math.min(remaining, amounts.totalCollectiblePKR));
    remaining = round(remaining - receivedPKR);
    return { id: row.id, receivedPKR, pendingPKR: round(amounts.totalCollectiblePKR - receivedPKR) };
  });
  if (remaining > 0.01) throw new Error("Received amount exceeds the selected obligations after adjustments.");
  return allocations;
}
