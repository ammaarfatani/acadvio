import mongoose from "mongoose";
import { AcademicSession } from "../models/academicSession.model";
import { AuditLog } from "../models/auditLog.model";
import { FeeChargeObligation, FeeChallan, FeeStructure } from "../models/fee.model";
import { Student } from "../models/student.model";
import { feeStructureEligible, studentFeeAssignment } from "../../lib/student-fee-assignment";
import { calculateEffectiveStudentFee } from "./studentFeeDirectory.service";
import { SchoolService } from "./school.service";
import { classifyAnnualChargeOccurrences } from "./annualChargeReconciliation";

type AssignmentInput = {
  academicSessionId: string;
  feeStructureId: string;
  feeComponentId: string;
  studentIds?: string[];
  classIds?: string[];
  sectionIds?: string[];
  categories?: string[];
  dueDate?: string;
  previewOnly?: boolean;
};

const nonMonthlyFrequencies = new Set(["ANNUALLY", "ONE_TIME"]);

export class AnnualChargeService {
  static async assign(schoolId: string, input: AssignmentInput, actor: { id?: string; name: string }) {
    const [sessionResult, structureResult] = await Promise.all([
      AcademicSession.findOne({ _id: input.academicSessionId, schoolId }).select("name").lean(),
      FeeStructure.findOne({ _id: input.feeStructureId, schoolId }).lean(),
    ]);
    const session: any = sessionResult;
    const structure: any = structureResult;
    if (!session) throw { statusCode: 400, message: "Choose an academic session belonging to this school and branch." };
    if (!structure) throw { statusCode: 400, message: "Choose a fee structure available to this school and branch." };
    if (structure.academicSession && structure.academicSession !== session.name) throw { statusCode: 400, message: "The fee structure belongs to a different academic session." };

    const component: any = (structure.customCharges || []).find((charge: any) => String(charge._id) === input.feeComponentId);
    if (!component) throw { statusCode: 404, message: "The selected fee component was not found in this fee structure." };
    const frequency = component.billingFrequency || "MONTHLY";
    if (!nonMonthlyFrequencies.has(frequency)) throw { statusCode: 400, message: "Only annual and one-time components can be assigned through this workflow." };
    if (!Number.isFinite(Number(component.amount)) || Number(component.amount) < 0) throw { statusCode: 400, message: "The configured charge amount is invalid." };

    const studentFilter: any = { schoolId, academicSessionId: session._id, status: "ACTIVE" };
    if (structure.classScope !== "ALL" && structure.classId) studentFilter.classId = structure.classId;
    if (structure.classScope !== "ALL" && structure.classId && input.classIds?.some((id) => id !== String(structure.classId))) throw { statusCode: 400, message: "Selected classes are outside this fee structure's class scope." };
    if (input.studentIds?.length) studentFilter._id = { $in: input.studentIds };
    if (input.classIds?.length) studentFilter.classId = { $in: input.classIds };
    if (input.sectionIds?.length) studentFilter.sectionId = { $in: input.sectionIds };
    if (input.categories?.length) studentFilter.classCategoryName = { $in: input.categories };
    const candidates: any[] = await Student.find(studentFilter).select("_id name classId className classCategoryName sectionId sectionName rollNumber admissionNumber academicSessionName feeStructureId feeStructureHistory").sort({ _id: 1 }).lean();
    if (input.studentIds?.length && candidates.length !== new Set(input.studentIds).size) throw { statusCode: 400, message: "One or more selected students are inactive or outside this school, branch, session, or selected class scope." };
    const profile = await SchoolService.getSchoolProfile(schoolId);
    const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit" }).format(new Date());
    const effectiveFeeDate = new Date(`${currentMonth}-01T00:00:00.000+05:00`);
    const students: any[] = [];
    let zeroFeeExcluded = 0, fullScholarshipExcluded = 0, missingFeeConfiguration = 0, studentsUsingAnotherStructure = 0;
    for (const student of candidates) {
      const assignment = studentFeeAssignment(student, currentMonth, effectiveFeeDate);
      if (String(assignment.feeStructureId || "") !== String(structure._id) || !feeStructureEligible(structure, { ...student, academicSessionName: session.name })) {
        if (assignment.feeStructureId) studentsUsingAnotherStructure++; else missingFeeConfiguration++;
        continue;
      }
      const effective = calculateEffectiveStudentFee(student, structure, assignment, profile.feePolicy, currentMonth, effectiveFeeDate);
      if (Number((effective as any).scholarshipPercentage || 0) >= 100) { fullScholarshipExcluded++; continue; }
      if (Number(effective.effectiveMonthlyFee || 0) <= 0) { zeroFeeExcluded++; continue; }
      students.push(student);
    }
    if (!students.length && !input.previewOnly) throw { statusCode: 400, message: "No active students assigned to this fee structure match the selected scope. Review missing fee configurations and eligibility exclusions in the preview." };

    const occurrenceScope = frequency === "ANNUALLY" ? "SESSION" : "LIFETIME";
    const occurrenceKey = frequency === "ANNUALLY" ? String(session._id) : "LIFETIME";
    const studentIds = students.map((student) => student._id);
    const occurrenceFilter = { schoolId, studentId: { $in: studentIds }, feeComponentId: component._id, occurrenceScope, billingOccurrenceKey: occurrenceKey };
    const existing = await FeeChargeObligation.find(occurrenceFilter).select("studentId academicSessionId feeStructureId feeComponentId occurrenceScope billingOccurrenceKey").lean();
    const occurrenceState = classifyAnnualChargeOccurrences(existing as any[], {
      studentIds: studentIds.map(String), academicSessionId: String(session._id), feeStructureId: String(structure._id),
      feeComponentId: String(component._id), occurrenceScope, billingOccurrenceKey: occurrenceKey,
    });
    const existingIds = occurrenceState.assignedStudentIds;
    const inconsistentCount = occurrenceState.inconsistentStudentIds.size;
    const newStudents = students.filter((student) => !existingIds.has(String(student._id)));
    const historicalChargeRows: any[] = newStudents.length ? await FeeChallan.find({
      schoolId,
      studentId: { $in: newStudents.map((student) => student._id) },
      academicSession: session.name,
      isVoided: { $ne: true },
      status: { $ne: "VOIDED" },
      "feeBreakdown.customCharges": { $elemMatch: { feeComponentId: component._id, billingFrequency: frequency, componentType: "ANNUAL_CHARGE" } },
    }).select("studentId challanNumber month totalAmountPKR paidAmountPKR remainingAmountPKR").lean() : [];
    const historicalChargeStudentIds = new Set(historicalChargeRows.map((row: any) => String(row.studentId)));
    const reconciliationRequired = inconsistentCount > 0 || historicalChargeStudentIds.size > 0;
    const amount = Math.round(Number(component.amount) * 100) / 100;
    const preview = {
      totalActiveStudents: candidates.length,
      totalEligibleStudents: students.length,
      zeroFeeExcluded,
      fullySponsoredOrFullScholarshipExcluded: fullScholarshipExcluded,
      missingFeeConfiguration,
      studentsUsingAnotherStructure,
      alreadyAssigned: existingIds.size,
      inconsistentExisting: inconsistentCount,
      historicalChargesNeedReview: historicalChargeStudentIds.size,
      reconciliationRequired,
      skippedStudents: reconciliationRequired ? Math.max(inconsistentCount, historicalChargeStudentIds.size) : 0,
      newAssignments: reconciliationRequired ? 0 : newStudents.length,
      applicableConcessionsPKR: 0,
      totalNewPayablePKR: reconciliationRequired ? 0 : Math.round(newStudents.length * amount * 100) / 100,
      chargeName: component.label,
      billingFrequency: frequency,
      academicSession: session.name,
      previewOnly: Boolean(input.previewOnly),
    };
    if (input.previewOnly) return preview;
    if (reconciliationRequired) throw { statusCode: 409, message: `${inconsistentCount} obligation record(s) have inconsistent metadata and ${historicalChargeStudentIds.size} student(s) have matching annual charges in historical challans without a verified obligation. No new charges were assigned; reconcile these records before retrying.` };

    let assigned = 0;
    const dueDate = input.dueDate ? new Date(`${input.dueDate}T00:00:00.000Z`) : undefined;
    for (const student of newStudents) {
      const idempotencyFilter = { schoolId, studentId: student._id, feeComponentId: component._id, occurrenceScope, billingOccurrenceKey: occurrenceKey };
      try {
        const result = await FeeChargeObligation.updateOne(idempotencyFilter, { $setOnInsert: {
          ...idempotencyFilter,
          academicSessionName: session.name,
          feeStructureId: structure._id,
          chargeName: component.label,
          billingFrequency: frequency,
          occurrenceScope,
          originalAmountPKR: amount,
          scholarshipAmountPKR: 0,
          concessionAmountPKR: 0,
          waivedAmountPKR: 0,
          netPayablePKR: amount,
          paidAmountPKR: 0,
          outstandingAmountPKR: amount,
          dueDate,
          paymentStatus: amount === 0 ? "ZERO_BALANCE" : "UNPAID",
          allocationHistory: [],
          auditHistory: [{ action: "ASSIGNED", userId: actor.id, userName: actor.name, at: new Date(), details: `Assigned to ${student.name} (${student.rollNumber || student.admissionNumber || student._id}).` }],
        } }, { upsert: true });
        if (result.upsertedCount) assigned++;
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        const duplicate: any = await FeeChargeObligation.findOne(idempotencyFilter).select("studentId academicSessionId feeStructureId feeComponentId occurrenceScope billingOccurrenceKey").lean();
        const duplicateState = classifyAnnualChargeOccurrences(duplicate ? [duplicate] : [], {
          studentIds: [String(student._id)], academicSessionId: String(session._id), feeStructureId: String(structure._id),
          feeComponentId: String(component._id), occurrenceScope, billingOccurrenceKey: occurrenceKey,
        });
        if (!duplicateState.assignedStudentIds.has(String(student._id))) {
          throw { statusCode: 409, message: `A conflicting existing charge record prevents safe assignment for ${student.name}. No duplicate was created; reconcile the existing record before retrying.` };
        }
      }
    }

    if (assigned) await AuditLog.create({ schoolId, action: "ANNUAL_CHARGES_ASSIGNED", performedByName: actor.name, details: `Assigned ${component.label} to ${assigned} student(s) for session ${session.name}. New original liability: PKR ${(assigned * amount).toFixed(2)}.` });
    const persisted: any[] = await FeeChargeObligation.find(occurrenceFilter).select("studentId academicSessionId feeStructureId feeComponentId occurrenceScope billingOccurrenceKey").lean();
    const persistedState = classifyAnnualChargeOccurrences(persisted, {
      studentIds: studentIds.map(String), academicSessionId: String(session._id), feeStructureId: String(structure._id),
      feeComponentId: String(component._id), occurrenceScope, billingOccurrenceKey: occurrenceKey,
    });
    if (persistedState.inconsistentStudentIds.size || persistedState.assignedStudentIds.size !== students.length) {
      throw { statusCode: 409, message: "The persisted assignment count does not match the eligible student set. No further charges were created; refresh the records and reconcile before retrying." };
    }
    return { ...preview, assigned, alreadyAssigned: Math.max(0, students.length - assigned), newAssignments: assigned, inconsistentExisting: 0, reconciliationRequired: false, totalNewPayablePKR: Math.round(assigned * amount * 100) / 100, previewOnly: false };
  }

  static async list(schoolId: string, filters: { academicSessionId?: string; paymentStatus?: string; search?: string; skip?: number; limit?: number }) {
    const baseQuery: any = { schoolId };
    let selectedSession: any = null;
    if (filters.academicSessionId) {
      selectedSession = await AcademicSession.findOne({ _id: filters.academicSessionId, schoolId }).select("name").lean();
      const sessionId = new mongoose.Types.ObjectId(filters.academicSessionId);
      // Include same-occurrence records with legacy metadata mismatches so the UI can expose
      // and reconcile the row instead of showing an empty table beside "already assigned".
      baseQuery.$or = [
        { academicSessionId: sessionId },
        ...(selectedSession ? [{ academicSessionName: selectedSession.name }] : []),
        { occurrenceScope: "SESSION", billingOccurrenceKey: String(sessionId) },
      ];
    }
    const matching = filters.search?.trim();
    if (matching) {
      const escaped = matching.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const matches: any[] = await Student.find({ schoolId, $or: [
        { name: { $regex: escaped, $options: "i" } }, { studentId: { $regex: escaped, $options: "i" } },
        { admissionNumber: { $regex: escaped, $options: "i" } }, { rollNumber: { $regex: escaped, $options: "i" } },
      ] }).select("_id").limit(5000).lean();
      baseQuery.studentId = { $in: matches.map((row) => row._id) };
      if (!matches.length) baseQuery.studentId = { $in: [] };
    }
    const rowQuery = { ...baseQuery };
    if (filters.paymentStatus && filters.paymentStatus !== "ALL") rowQuery.paymentStatus = filters.paymentStatus;
    const skip = Math.max(0, Number(filters.skip || 0));
    const limit = Math.min(200, Math.max(1, Number(filters.limit || 100)));
    const obligations = await FeeChargeObligation.find(rowQuery).sort({ createdAt: -1 }).skip(skip).limit(limit).lean();
    const studentIds = obligations.map((row: any) => row.studentId);
    const students: any[] = await Student.find({ _id: { $in: studentIds }, schoolId }).select("name studentId rollNumber className classCategoryName sectionName parentInfo.fatherName").lean();
    const studentMap = new Map(students.map((student) => [String(student._id), student]));
    const rows = obligations.map((row: any) => ({
      ...row,
      student: studentMap.get(String(row.studentId)) || null,
      sessionMetadataMismatch: Boolean(filters.academicSessionId && selectedSession && (
        String(row.academicSessionId) !== String(filters.academicSessionId)
        || (row.occurrenceScope === "SESSION" && row.billingOccurrenceKey !== String(filters.academicSessionId))
        || row.academicSessionName !== selectedSession.name
      )),
    }));
    const [total, totals] = await Promise.all([
      FeeChargeObligation.countDocuments(rowQuery),
      FeeChargeObligation.aggregate([{ $match: baseQuery }, { $group: { _id: null, assigned: { $sum: "$netPayablePKR" }, collected: { $sum: "$paidAmountPKR" }, outstanding: { $sum: "$outstandingAmountPKR" } } }]),
    ]);
    const summary = totals[0] || { assigned: 0, collected: 0, outstanding: 0 };
    return { rows, pagination: { total, skip, limit, next: skip + obligations.length < total ? skip + obligations.length : null }, summary: { totalAssignedPKR: summary.assigned, totalCollectedPKR: summary.collected, totalOutstandingPKR: summary.outstanding, collectionRate: summary.assigned ? Math.round(summary.collected / summary.assigned * 10000) / 100 : 0 } };
  }
}
