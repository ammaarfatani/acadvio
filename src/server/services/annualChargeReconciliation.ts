export type AnnualChargeOccurrence = {
  studentId: unknown;
  academicSessionId?: unknown;
  feeStructureId?: unknown;
  feeComponentId?: unknown;
  occurrenceScope?: string;
  billingOccurrenceKey?: string;
};

export type AnnualChargeOccurrenceKey = {
  studentIds: string[];
  academicSessionId: string;
  feeStructureId: string;
  feeComponentId: string;
  occurrenceScope: string;
  billingOccurrenceKey: string;
};

/** Separates real, listable obligations from unique-key collisions with bad metadata. */
export function classifyAnnualChargeOccurrences(rows: AnnualChargeOccurrence[], expected: AnnualChargeOccurrenceKey) {
  const eligibleIds = new Set(expected.studentIds.map(String));
  const assignedStudentIds = new Set<string>();
  const inconsistentStudentIds = new Set<string>();

  for (const row of rows) {
    const studentId = String(row.studentId || "");
    if (!eligibleIds.has(studentId)) continue;
    const exact = String(row.academicSessionId || "") === expected.academicSessionId
      && String(row.feeStructureId || "") === expected.feeStructureId
      && String(row.feeComponentId || "") === expected.feeComponentId
      && row.occurrenceScope === expected.occurrenceScope
      && row.billingOccurrenceKey === expected.billingOccurrenceKey;
    if (exact) assignedStudentIds.add(studentId);
    else inconsistentStudentIds.add(studentId);
  }

  // A student with both a canonical row and a conflicting duplicate needs review.
  for (const studentId of inconsistentStudentIds) assignedStudentIds.delete(studentId);
  return { assignedStudentIds, inconsistentStudentIds };
}
