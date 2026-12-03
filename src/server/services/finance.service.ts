import { studentFeeAssignment, feeStructureEligible } from "../../lib/student-fee-assignment";
import { defaultChallanTemplate, defaultReceiptSettings, getFreeChallanLabel, normalizeStoredChallanTemplate } from "../../lib/challan-template";
import { FeeCalculationService } from "./feeCalculation.service";
import { ChallanPdfService } from "./challanPdf.service";
import {notifyFeeEvent} from "./financeReminder.service";
import {SalaryPayment,PayrollRecord} from "../models/workforce.model";
import {dateKey} from "./workforceMath";
import {salaryBalance} from "./salaryPayment.service";
import { feeMonth, feeMonthFromRecord, feeMonthVariants } from "../../lib/fee-math";
import { FEE_BILLING_FREQUENCIES, monthlyFeeComponentTotal } from "../../lib/fee-frequency";
import { challanDirectoryStatus } from "../../lib/challan-status";
import { billingDateAsUtcMidnight, normalizeBillingDate } from "../../lib/billing-date";
import { defaultDocumentStyle } from "../../lib/document-templates";
import { SchoolService } from "./school.service";
import mongoose from "mongoose";
import { analyticsPeriodStart } from "./platformAnalytics.service";
import { branchContext, withoutBranchScope } from "../utils/branchScope";
import { createHash, randomUUID } from "crypto";
import {
  FeeStructure,
  FeeChallan,
  FeePayment,
  Expense,
} from "../models/fee.model";
import { Student } from "../models/student.model";
import { AuditLog } from "../models/auditLog.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { AcademicSession } from "../models/academicSession.model";
import { Branch } from "../models/branch.model";

const lateModels = new Set(["DISABLED", "ONE_TIME", "STAGES", "RECURRING"]);
function dueDateForFeeMonth(month: string, configuredDay: any, structureTitle: string, studentName: string) {
  const day = configuredDay === undefined || configuredDay === null ? 10 : Number(configuredDay);
  if (!Number.isInteger(day) || day < 1 || day > 31)
    throw { statusCode: 400, message: `Fee structure '${structureTitle}' has an invalid due day for ${studentName}. Set a due day from 1 to 31 and retry.` };
  const [year, monthNumber] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return billingDateAsUtcMidnight(`${month}-${String(Math.min(day, lastDay)).padStart(2, "0")}`);
}
function normalizeLateFinePolicy(raw: any, source: string, legacyAmount = 0) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === "string") {
    const original = raw.trim(), legacy = original.toUpperCase();
    if (legacy.startsWith("{")) {
      try { raw = JSON.parse(original); }
      catch { throw { statusCode: 400, message: `${source} has an unreadable legacy late fine policy. Review that fee structure before generating challans.` }; }
    } else if (["NONE", "NO_FINE", "DISABLED"].includes(legacy)) {
      raw = { model: "DISABLED", type: "FIXED", amount: 0 };
    } else if (legacy === "ONE_TIME") {
      raw = { model: "ONE_TIME", type: "FIXED", amount: legacyAmount };
    } else if (["FIXED", "PERCENTAGE"].includes(legacy)) {
      raw = { model: legacyAmount > 0 ? "ONE_TIME" : "DISABLED", type: legacy, amount: legacyAmount };
    } else {
      throw { statusCode: 400, message: `${source} has an incomplete legacy late fine policy. Reconfigure it in the fee structure before generating challans.` };
    }
  }
  if (typeof raw !== "object" || Array.isArray(raw) || typeof raw.toHexString === "function")
    throw { statusCode: 400, message: `${source} has an invalid late fine policy. Edit that policy or choose another late fine option.` };
  const model = raw.model || "DISABLED", type = raw.type || "FIXED";
  const amount = Number(raw.amount ?? 0), graceDays = Number(raw.graceDays ?? 0);
  const dailyRate = Number(raw.dailyRate ?? 0), maxFineCap = Number(raw.maxFineCap ?? 0);
  const stages = Array.isArray(raw.stages) ? raw.stages.map((stage: any) => ({
    daysAfterDue: Number(stage?.daysAfterDue ?? stage?.afterDays),
    fineAmount: Number(stage?.fineAmount),
  })) : [];
  if (!lateModels.has(model) || !["FIXED", "PERCENTAGE"].includes(type) ||
      ![amount, graceDays, dailyRate, maxFineCap].every(Number.isFinite) ||
      [amount, graceDays, dailyRate, maxFineCap].some(value => value < 0) ||
      stages.some((stage: any) => !Number.isFinite(stage.daysAfterDue) || stage.daysAfterDue < 1 || !Number.isFinite(stage.fineAmount) || stage.fineAmount < 0) ||
      (model === "STAGES" && (stages.length === 0 || stages.some((stage: any) => !Number.isFinite(stage.daysAfterDue) || !Number.isFinite(stage.fineAmount)))) ||
      (model === "RECURRING" && dailyRate <= 0))
    throw { statusCode: 400, message: `${source} has an invalid late fine policy. Edit that policy or choose another late fine option.` };
  return { model, type, amount, graceDays, dailyRate, maxFineCap, stages };
}

export class FinanceService {
  static async getSchoolClasses(schoolId: string) {
    return ClassModel.find({ schoolId })
      .sort({ numericLevel: 1, name: 1 })
      .select("name code numericLevel");
  }

  // 1. FINANCE DASHBOARD
  static async getFinanceDashboard(schoolId: string) {
    const now = new Date();
    const today = analyticsPeriodStart("today", now),
      monthStart = analyticsPeriodStart("month", now);
    const scope = { schoolId: new mongoose.Types.ObjectId(schoolId) };
    const [collections, challans, expenses, categories] = await Promise.all([
      FeePayment.aggregate([
        { $match: { ...scope, paidAt: { $gte: monthStart, $lte: now } } },
        {
          $group: {
            _id: null,
            monthly: { $sum: "$amountPKR" },
            today: {
              $sum: { $cond: [{ $gte: ["$paidAt", today] }, "$amountPKR", 0] },
            },
          },
        },
      ]),
      FeeChallan.aggregate([
        { $match: { ...scope, isVoided: { $ne: true } } },
        {
          $group: {
            _id: null,
            count: { $sum: 1 },
            pendingAmount: { $sum: "$remainingAmountPKR" },
            overdueAmount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $gt: ["$remainingAmountPKR", 0] },
                      { $lt: ["$dueDate", now] },
                    ],
                  },
                  "$remainingAmountPKR",
                  0,
                ],
              },
            },
            paid: { $sum: { $cond: [{ $eq: ["$status", "PAID"] }, 1, 0] } },
            partial: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "PARTIAL"] },
                      { $gte: ["$dueDate", now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            pending: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$status", "PENDING"] },
                      { $gte: ["$dueDate", now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            overdue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $gt: ["$remainingAmountPKR", 0] },
                      { $lt: ["$dueDate", now] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
          },
        },
      ]),
      Expense.aggregate([
        {
          $match: {
            ...scope,
            isVoided: { $ne: true },
            expenseDate: { $gte: monthStart, $lte: now },
          },
        },
        { $group: { _id: null, amount: { $sum: "$amountPKR" } } },
      ]),
      Expense.aggregate([
        {
          $match: {
            ...scope,
            isVoided: { $ne: true },
            expenseDate: { $gte: monthStart, $lte: now },
          },
        },
        { $group: { _id: "$category", amount: { $sum: "$amountPKR" } } },
      ]),
    ]);
    const [salaryRows,payrollRows]=await Promise.all([SalaryPayment.find({schoolId,paidAt:{$gte:monthStart,$lte:new Date(dateKey(now,"Asia/Karachi")+"T23:59:59.999+05:00")}}).select("amount").lean(),PayrollRecord.find({schoolId,month:{$lte:now.toLocaleDateString("en-CA",{timeZone:"Asia/Karachi"}).slice(0,7)}}).lean()]);
    const salaryPaid=salaryRows.reduce((sum:number,p:any)=>sum+p.amount,0),salaryPending=payrollRows.reduce((sum:number,p:any)=>sum+salaryBalance(p).remaining,0);
    const legacySalary=categories.find((r:any)=>r._id==="Salary")?.amount||0;
    const c = collections[0] || {},
      b = challans[0] || {},
      expenseAmount = expenses[0]?.amount || 0;
    const unpaid: any[] = await FeeChallan.find({ schoolId, isVoided: { $ne: true }, status: { $ne: "VOIDED" }, remainingAmountPKR: { $gt: 0 } }).lean();
    b.pendingAmount = unpaid.reduce((sum, row) => sum + FeeCalculationService.evaluateCurrentPayable(row, now).payableAmount, 0);
    b.overdueAmount = unpaid.filter(row => new Date(row.dueDate) < now).reduce((sum, row) => sum + FeeCalculationService.evaluateCurrentPayable(row, now).payableAmount, 0);
    return {
      metrics: {
        todayCollectionPKR: c.today || 0,
        monthlyCollectionPKR: c.monthly || 0,
        pendingFeesPKR: b.pendingAmount || 0,
        overdueFeesPKR: b.overdueAmount || 0,
        operationalExpensesPKR:expenseAmount-legacySalary,
        legacySalaryExpensesPKR:legacySalary,
        payrollPaidPKR:salaryPaid,
        payrollPendingPKR:salaryPending,
        totalExpensesPKR: expenseAmount+salaryPaid,
        netCollectionPKR: (c.monthly || 0) - expenseAmount-salaryPaid,
        totalChallansCount: b.count || 0,
      },
      statusCounts: {
        paid: b.paid || 0,
        partial: b.partial || 0,
        pending: b.pending || 0,
        overdue: b.overdue || 0,
      },
      categoryExpenses: Object.fromEntries(
        categories.map((row: any) => [row._id, row.amount]),
      ),
    };
  }
  // 2. FEE STRUCTURES
  static async getFeeStructures(schoolId: string) {
    return FeeStructure.find({ schoolId }).sort({ className: 1 });
  }

  static async createFeeStructure(schoolId: string, data: any, structureId?: string) {
    const classScope = data.classScope || "SPECIFIC";
    const linkedClass = classScope === "ALL" ? null : await ClassModel.findOne({ _id: data.classId, schoolId }).select("name");
    const session = await AcademicSession.findOne({
      schoolId,
      ...(data.academicSession ? { name: data.academicSession } : { isCurrent: true }),
    }).select("name");
    if (classScope !== "ALL" && !linkedClass)
      throw {
        statusCode: 400,
        message: "Select a class belonging to this school.",
      };
    if (!session)
      throw {
        statusCode: 400,
        message: "Select a current academic session first.",
      };
    if (
      classScope !== "ALL" &&
      data.sectionId &&
      !(await SectionModel.exists({
        _id: data.sectionId,
        schoolId,
      classId: data.classId,
      }))
    )
      throw {
        statusCode: 400,
        message: "Select a section belonging to this class and school.",
      };
    const tuitionFee = data.tuitionFee || 0;
    const admissionFee = data.admissionFee || 0;
    const examFee = data.examFee || 0;
    const transportFee = data.transportFee || 0;
    const libraryFee = data.libraryFee || 0;
    const computerFee = data.computerFee || 0;
    const otherCharges = data.otherCharges || 0;

    const totalMonthlyFee =
      tuitionFee +
      examFee +
      transportFee +
      libraryFee +
      computerFee +
      otherCharges;

    const record = {
      ...data,
      schoolId,
      classScope,
      ...(classScope === "ALL" ? { classId: undefined, className: "All Classes", sectionId: undefined } : { className: linkedClass!.name }),
      academicSession: session.name,
      admissionFee,
      tuitionFee,
      examFee,
      transportFee,
      libraryFee,
      computerFee,
      otherCharges,
      totalMonthlyFee: Math.max(0, totalMonthlyFee + monthlyFeeComponentTotal(data.customCharges || []) - Number(data.defaultDiscount || 0)),
    };
    if (structureId) {
      const updated = await FeeStructure.findOneAndUpdate({ _id: structureId, schoolId }, { $set: record, ...(classScope === "ALL" ? { $unset: { classId: 1, sectionId: 1 } } : {}) }, { new: true, runValidators: true });
      if (!updated) throw { statusCode: 404, message: "Fee structure not found." };
      return updated;
    }
    return FeeStructure.create(record);
  }

  // 3. STUDENT ACCOUNT LEDGER
  static async getStudentLedger(schoolId: string, studentId: string) {
    const student = await Student.findOne({ _id: studentId, schoolId });
    if (!student)
      throw { statusCode: 404, message: "Student record not found." };

    const challans = await FeeChallan.find({ schoolId, studentId })
      .sort({ createdAt: -1 })
      .lean();
    const payments = await FeePayment.find({ schoolId, studentId })
      .sort({ paidAt: 1 })
      .lean();
    return FinanceService.ledgerData(student, challans, payments);
  }

  static async getCollectionDirectory(schoolId: string, input: { month: string; academicSessionId: string; classCategoryId?: string; classId?: string; sectionId?: string; status?: string; search?: string; skip?: number; limit?: number }) {
    const month = feeMonth(input.month);
    const session: any = await AcademicSession.findOne({ _id: input.academicSessionId, schoolId }).select("name").lean();
    if (!session) throw { statusCode: 400, message: "Choose a valid academic session." };
    const query: any = { schoolId, status: { $ne: "ARCHIVED" }, academicSessionId: input.academicSessionId };
    if (input.classId) query.classId = input.classId;
    if (input.sectionId) query.sectionId = input.sectionId;
    if (input.classCategoryId) {
      const categoryClassIds = await ClassModel.find({ schoolId, classCategoryId: input.classCategoryId }).distinct("_id");
      query.classId = input.classId ? { $in: categoryClassIds.filter((id:any)=>String(id)===String(input.classId)) } : { $in: categoryClassIds };
    }
    if (input.search?.trim()) {
      const term = input.search.trim().slice(0, 100).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.$or = [
        { name: { $regex: term, $options: "i" } }, { rollNumber: { $regex: term, $options: "i" } },
        { admissionNumber: { $regex: term, $options: "i" } }, { studentId: { $regex: term, $options: "i" } },
        { "parentInfo.fatherName": { $regex: term, $options: "i" } },
      ];
    }
    const skip = Math.max(0, Number(input.skip || 0)), limit = Math.min(200, Math.max(1, Number(input.limit || 100)));
    const students = await Student.find(query).select("name studentId admissionNumber rollNumber classId className classCategoryName sectionId sectionName academicSessionId academicSessionName parentInfo.fatherName status feeStructureTitle").sort({ className: 1, rollNumber: 1, name: 1 }).skip(skip).limit(limit).lean();
    const total = await Student.countDocuments(query);
    const ids = students.map(student => student._id);
    const challans: any[] = ids.length ? await FeeChallan.find({ schoolId, studentId: { $in: ids }, academicSession: session.name, month: { $in: feeMonthVariants(month) }, isVoided: { $ne: true }, status: { $ne: "VOIDED" } }).lean() : [];
    const now = new Date();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(now);
    const groups = new Map<string, any[]>();
    for (const challan of challans) groups.set(String(challan.studentId), [...(groups.get(String(challan.studentId)) || []), challan]);
    let rows = students.map((student: any) => {
      const invoices = groups.get(String(student._id)) || [];
      const totalPayablePKR = Math.round(invoices.reduce((sum, c) => sum + Number(c.totalAmountPKR || 0), 0) * 100) / 100;
      const paidAmountPKR = Math.round(invoices.reduce((sum, c) => sum + Number(c.paidAmountPKR || 0), 0) * 100) / 100;
      const remainingAmountPKR = Math.round(invoices.reduce((sum, c) => sum + FeeCalculationService.evaluateCurrentPayable(c, now).payableAmount, 0) * 100) / 100;
      const overdue = invoices.some(c => FeeCalculationService.evaluateCurrentPayable(c, now).payableAmount > 0 && new Date(c.dueDate).getTime() < new Date(`${today}T00:00:00+05:00`).getTime());
      const free = invoices.length > 0 && invoices.every(c => Number(c.totalAmountPKR || 0) <= 0 || Boolean(getFreeChallanLabel(c)));
      const paymentStatus = !invoices.length ? "NO_FEE_GENERATED" : free ? "FREE_ZERO_PAYABLE" : remainingAmountPKR <= 0 ? "PAID" : paidAmountPKR > 0 ? "PARTIALLY_PAID" : overdue ? "OVERDUE" : "UNPAID";
      const chargeKeys = ["admissionFee", "tuitionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"];
      return { ...student, fatherName: student.parentInfo?.fatherName || "", month, academicSession: session.name, challanIds: invoices.map(c => String(c._id)), challanNumber: invoices[0]?.challanNumber || "", dueDate: invoices[0]?.dueDate || null, previousBalance: invoices.reduce((sum,c)=>sum+Number(c.previousBalance||0),0), currentCharges: invoices.reduce((sum,c)=>sum+chargeKeys.reduce((amount,key)=>amount+Number(c.feeBreakdown?.[key]||0),0)+(c.feeBreakdown?.customCharges||[]).reduce((amount:any,item:any)=>amount+Number(item.amount||0),0),0), discount: invoices.reduce((sum,c)=>sum+Number(c.feeBreakdown?.discount||0)+Number(c.feeBreakdown?.scholarship||0),0), lateFee: invoices.reduce((sum,c)=>sum+Number(c.feeBreakdown?.lateFeeFine||0),0), totalPayablePKR: totalPayablePKR, payableAmountPKR: totalPayablePKR, paidAmountPKR, remainingAmountPKR, paymentStatus };
    });
    if (input.status && input.status !== "ALL") rows = rows.filter(row => row.paymentStatus === input.status);
    return { month, academicSession: session.name, total, skip, limit, next: skip + students.length < total ? skip + students.length : null, students: rows };
  }

  static async getCollectionObligations(schoolId: string, studentId: string) {
    const student: any = await Student.findOne({ _id: studentId, schoolId }).select("name studentId admissionNumber rollNumber className classCategoryName sectionName parentInfo.fatherName status").lean();
    if (!student) throw { statusCode: 404, message: "Student record not found." };
    const challans: any[] = await FeeChallan.find({ schoolId, studentId, isVoided: { $ne: true }, status: { $ne: "VOIDED" } }).sort({ dueDate: 1, createdAt: 1 }).lean();
    const payments: any[] = challans.length ? await FeePayment.find({ schoolId, challanId: { $in: challans.map(c => c._id) } }).select("challanId amountPKR paidAt receiptNumber paymentMethod transactionReference collectedByUserName allocationBreakdown").sort({ paidAt: 1 }).lean() : [];
    const today = new Date();
    const obligations = challans.map(challan => {
      const evaluation = FeeCalculationService.evaluateCurrentPayable(challan, today);
      const recordedFine = Math.max(0, Number(challan.feeBreakdown?.lateFeeFine || 0));
      const challanPayments = payments.filter(p => String(p.challanId) === String(challan._id));
      const finePaidPKR = challanPayments.reduce((sum,p) => sum + (p.allocationBreakdown || []).filter((item:any)=>item.key==="lateFine").reduce((n:number,item:any)=>n+Number(item.amountPKR||0),0),0);
      const fineDue = evaluation.payableAmount > 0 ? Math.min(evaluation.payableAmount, Math.max(0, Number(evaluation.lateFineApplied || 0) - finePaidPKR)) : 0;
      const principalOutstandingPKR = Math.round(Math.max(0, evaluation.payableAmount - fineDue) * 100) / 100;
      const breakdown = challan.feeBreakdown || {};
      const rawComponents = [
        ["admissionFee", "Admission fee", breakdown.admissionFee], ["tuitionFee", "Tuition fee", breakdown.tuitionFee],
        ["examFee", "Examination fee", breakdown.examFee], ["transportFee", "Transport fee", breakdown.transportFee],
        ["libraryFee", "Library fee", breakdown.libraryFee], ["computerFee", "Computer fee", breakdown.computerFee],
        ["otherCharges", "Other charges", breakdown.otherCharges],
        ...(breakdown.customCharges || []).map((item: any, index: number) => [`custom:${index}`, String(item.label || "Additional fee"), item.amount, item]),
        ...(!challan.previousBalanceInformational && Number(challan.previousBalance || breakdown.arrears) > 0 ? [["previousBalance", "Previous outstanding", challan.previousBalance || breakdown.arrears]] : []),
        ...(fineDue > 0 ? [["lateFine", "Outstanding late fine", fineDue]] : []),
      ].filter(([, , amount]) => Number(amount || 0) > 0).map(([key, label, amount, metadata]: any) => ({ key, label, originalAmountPKR: Number(amount), ...(metadata?.feeComponentId ? { feeComponentId: String(metadata.feeComponentId) } : {}), ...(metadata?.componentType ? { componentType: metadata.componentType } : {}), ...(metadata?.billingFrequency ? { billingFrequency: metadata.billingFrequency } : {}) }));
      const componentAllocationAvailable = !challanPayments.length || challanPayments.every(p => Array.isArray(p.allocationBreakdown) && p.allocationBreakdown.length > 0);
      const components = rawComponents.map(component => ({ ...component, availableAmountPKR: componentAllocationAvailable ? Math.max(0, Number(component.originalAmountPKR) - challanPayments.reduce((sum, payment) => sum + (payment.allocationBreakdown || []).filter((item:any) => item.key === component.key).reduce((sub:number,item:any)=>sub+Number(item.amountPKR||0),0),0)) : 0 }));
      const monthKey = feeMonthFromRecord(challan.month, challan.dueDate);
      const paid = Number(challan.paidAmountPKR || 0), balance = evaluation.payableAmount;
      const status = balance <= 0 ? (Number(challan.totalAmountPKR || 0) <= 0 ? "FREE_ZERO_PAYABLE" : "PAID") : paid > 0 ? "PARTIALLY_PAID" : new Date(challan.dueDate).getTime() < today.getTime() ? "OVERDUE" : "UNPAID";
      const existingConcessionsPKR = Math.round((Number(breakdown.discount||0)+Number(breakdown.scholarship||0)+Number(challan.concessionAmount||0))*100)/100;
      const approvedDiscountPKR = Number(challan.approvedDiscountPKR || (challan.feeAdjustments||[]).filter((item:any)=>item.type==="DISCOUNT").reduce((sum:number,item:any)=>sum+Number(item.amountPKR||0),0));
      return { ...challan, monthKey, originalPayablePKR:Number(challan.issuedTotalPKR??challan.totalAmountPKR??0), existingConcessionsPKR, approvedDiscountPKR, previouslyPaidPKR:Number(challan.paidAmountPKR||0), principalOutstandingPKR, payableAmountPKR: balance, fineAdjustmentLimitPKR: fineDue, components, componentAllocationAvailable, status, payments: challanPayments };
    });
    const totalOutstandingPKR = Math.round(obligations.reduce((sum, row) => sum + row.payableAmountPKR, 0) * 100) / 100;
    const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(today).slice(0, 7);
    const currentMonthPayablePKR = Math.round(obligations.filter(row => row.monthKey === currentMonth).reduce((sum, row) => sum + row.payableAmountPKR, 0) * 100) / 100;
    const totalPaymentsReceivedPKR = Math.round(payments.reduce((sum, row) => sum + Number(row.amountPKR || 0), 0) * 100) / 100;
    return { student, obligations, payments, summary: { totalOutstandingPKR, currentMonthPayablePKR, previousOutstandingPKR: Math.max(0, totalOutstandingPKR - currentMonthPayablePKR), additionalPendingPKR: Math.round(obligations.reduce((sum, row) => sum + row.components.filter((component: any) => !["tuitionFee", "lateFine", "previousBalance"].includes(component.key)).reduce((sub: number, component: any) => sub + component.originalAmountPKR, 0), 0) * 100) / 100, outstandingLateFinesPKR: Math.round(obligations.reduce((sum, row) => sum + row.fineAdjustmentLimitPKR, 0) * 100) / 100, totalPaymentsReceivedPKR } };
  }

  // Shared by individual and class printing. Stored invoice balances remain authoritative;
  // carried arrears are already part of an invoice and are never added a second time.
  static ledgerData(
    student: any,
    all: any[],
    payments: any[],
    period?: { month: string; academicSession: string },
  ) {
    const challans = all.filter(
      (c) =>
        !period ||
        (feeMonthVariants(period.month).includes(c.month) &&
          c.academicSession === period.academicSession),
    );
    const payable = challans.filter(
      (c) => !c.isVoided && c.status !== "VOIDED",
    );
    const sum = (field: string) =>
      Math.round(payable.reduce((n, c) => n + Number(c[field] || 0), 0) * 100) /
      100;
    const ids = new Set(payable.map((c) => String(c._id)));
    const paymentRows = payments.filter((p) => ids.has(String(p.challanId)));
    const today = new Date();
    const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(today).slice(0, 7);
    const decorated = payable.map((c) => {
      const amountPayable = FeeCalculationService.evaluateCurrentPayable(c, today).payableAmount;
      const due = new Date(c.dueDate).getTime() < today.getTime();
      const monthKey = feeMonthFromRecord(c.month, c.dueDate);
      const evaluated = FeeCalculationService.evaluateCurrentPayable(c, today);
      const fineAmountPKR = Math.max(Number(c.feeBreakdown?.lateFeeFine || 0) + Number(c.approvedFineWaiverPKR || 0), Number(evaluated.lateFineApplied || 0));
      const feeAdjustmentRows = c.feeAdjustments || [];
      const approvedDiscountPKR = Number(c.approvedDiscountPKR || feeAdjustmentRows.filter((item:any)=>item.type==="DISCOUNT").reduce((sum:number,item:any)=>sum+Number(item.amountPKR||0),0));
      const fineWaiverPKR = Number(c.approvedFineWaiverPKR || feeAdjustmentRows.filter((item:any)=>item.type==="FINE_WAIVER").reduce((sum:number,item:any)=>sum+Number(item.amountPKR||0),0));
      return { ...c, monthKey, originalFeeAmountPKR: Number(c.issuedTotalPKR ?? c.totalAmountPKR ?? 0), concessionsPKR: Number(c.feeBreakdown?.discount || 0) + Number(c.feeBreakdown?.scholarship || 0) + Number(c.concessionAmount || 0) + approvedDiscountPKR, approvedDiscountPKR, fineWaiverPKR, feeAdjustmentRows, fineAmountPKR, netPayablePKR: Number(c.totalAmountPKR || 0), amountPaidPKR: Number(c.paidAmountPKR || 0), outstandingPKR: amountPayable, lastPaymentDate: paymentRows.filter(p => String(p.challanId) === String(c._id)).reduce((latest: Date | null, p) => !latest || new Date(p.paidAt) > latest ? new Date(p.paidAt) : latest, null), paymentStatus: amountPayable <= 0 ? (Number(c.totalAmountPKR || 0) <= 0 ? "FREE_ZERO_PAYABLE" : "PAID") : Number(c.paidAmountPKR || 0) > 0 ? "PARTIALLY_PAID" : due ? "OVERDUE" : "UNPAID" };
    });
    const allOutstanding = decorated.reduce((n, c) => n + c.outstandingPKR, 0);
    const currentOutstanding = decorated.filter(c => c.monthKey === currentMonth).reduce((n, c) => n + c.outstandingPKR, 0);
    const additionalPending = payable.reduce((n, c) => n + Number(c.feeBreakdown?.admissionFee || 0) + Number(c.feeBreakdown?.examFee || 0) + Number(c.feeBreakdown?.transportFee || 0) + Number(c.feeBreakdown?.libraryFee || 0) + Number(c.feeBreakdown?.computerFee || 0) + Number(c.feeBreakdown?.otherCharges || 0) + (c.feeBreakdown?.customCharges || []).reduce((sum: number, x: any) => sum + Number(x.amount || 0), 0), 0);
    return {
      student,
      period,
      challans: decorated,
      payments: paymentRows,
      summary: {
        totalCharged: sum("totalAmountPKR"),
        totalPaid: sum("paidAmountPKR"),
        remainingBalance: Math.round(allOutstanding * 100) / 100,
        currentMonthPayable: Math.round(currentOutstanding * 100) / 100,
        previousMonthsOutstanding: Math.round(Math.max(0, allOutstanding - currentOutstanding) * 100) / 100,
        additionalPendingFees: Math.round(additionalPending * 100) / 100,
        outstandingLateFines: Math.round(decorated.reduce((n, c) => n + Math.min(c.outstandingPKR, c.fineAmountPKR), 0) * 100) / 100,
        totalPaymentsReceived: Math.round(paymentRows.reduce((n, p) => n + Number(p.amountPKR || 0), 0) * 100) / 100,
        totalDiscounts: payable.reduce(
          (n, c) =>
            n +
            Number(c.feeBreakdown?.discount || 0) +
            Number(c.feeBreakdown?.scholarship || 0) + Number(c.approvedDiscountPKR || 0),
          0,
        ),
        challansCount: challans.length,
      },
    };
  }

  private static async buildChallanDirectoryQuery(schoolId: string, filter: { academicSession?:string; month?:string; classCategoryId?:string; classId?:string; sectionId?:string; search?:string }) {
    const query:any = { schoolId };
    if (filter.academicSession && filter.academicSession !== "ALL") query.academicSession = filter.academicSession;
    if (filter.month && filter.month !== "ALL") query.month = { $in: feeMonthVariants(feeMonth(filter.month)) };
    if (filter.classId && filter.classId !== "ALL") query.classId = filter.classId;
    if (filter.sectionId && filter.sectionId !== "ALL") {
      const section:any=await SectionModel.findOne({_id:filter.sectionId,schoolId,...(filter.classId&&filter.classId!=="ALL"?{classId:filter.classId}:{})}).select("name classId").lean();
      if(!section)throw {statusCode:400,message:"Choose a valid section for this school."};
      query.$and=[...(query.$and||[]),{$or:[{sectionId:filter.sectionId},{sectionName:section.name,classId:section.classId}]}];
    }
    if (filter.classCategoryId && filter.classCategoryId !== "ALL") {
      const classIds:any[] = await ClassModel.find({ schoolId, classCategoryId:filter.classCategoryId }).distinct("_id");
      query.classId = filter.classId && filter.classId !== "ALL" ? { $in: classIds.filter(id=>String(id)===String(filter.classId)) } : { $in:classIds };
    }
    if (filter.search?.trim()) {
      const term=filter.search.trim().slice(0,100).replace(/[.*+?^${}()|[\]\\]/g,"\\$&"), regex=new RegExp(term,"i");
      const matchingStudents:any[] = await Student.find({schoolId,$or:[{studentId:regex},{admissionNumber:regex}]}).select("_id").limit(10000).lean();
      const or:any[]=[{studentName:regex},{challanNumber:regex},{rollNumber:regex},{admissionNumber:regex},{fatherName:regex}];
      if(matchingStudents.length) or.push({studentId:{$in:matchingStudents.map(student=>student._id)}});
      query.$or=or;
    }
    return query;
  }

  static async getChallanDirectory(schoolId:string, filter:{academicSession?:string;month?:string;classCategoryId?:string;classId?:string;sectionId?:string;status?:string;search?:string;skip?:number;limit?:number}) {
    const query=await FinanceService.buildChallanDirectoryQuery(schoolId,filter);
    const skip=Math.max(0,Number(filter.skip||0)),limit=Math.min(100,Math.max(1,Number(filter.limit||50))),status=filter.status&&filter.status!=="ALL"?filter.status:undefined;
    const decorate=(row:any,student:any)=>{const currentPayablePKR=FeeCalculationService.evaluateCurrentPayable(row).payableAmount;return {...row,studentIdLabel:student?.studentId||row.admissionNumber||"",fatherName:row.fatherName||student?.parentInfo?.fatherName||"",currentPayablePKR,remainingAmountPKR:currentPayablePKR,payableAmountPKR:Math.round((Number(row.paidAmountPKR||0)+currentPayablePKR)*100)/100,directoryStatus:challanDirectoryStatus(row,currentPayablePKR,new Date(),Boolean(getFreeChallanLabel(row)))};};
    const hydrate=async(rows:any[])=>{const studentIds=rows.map(row=>row.studentId).filter(Boolean);const students:any[]=studentIds.length?await Student.find({schoolId,_id:{$in:studentIds}}).select("studentId parentInfo.fatherName").lean():[];const byId=new Map(students.map(student=>[String(student._id),student]));return rows.map(row=>decorate(row,byId.get(String(row.studentId))));};
    if(!status){const [rows,total]=await Promise.all([FeeChallan.find(query).sort({academicSession:-1,month:-1,className:1,rollNumber:1,studentName:1,_id:1}).skip(skip).limit(limit).lean(),FeeChallan.countDocuments(query)]);const items=await hydrate(rows);return {items,total,skip,limit,next:skip+items.length<total?skip+items.length:null};}
    const items:any[]=[];let total=0;const cursor=FeeChallan.find(query).sort({academicSession:-1,month:-1,className:1,rollNumber:1,studentName:1,_id:1}).lean().cursor();
    for await(const row of cursor){const item=decorate(row,null);if(item.directoryStatus!==status)continue;if(total>=skip&&items.length<limit)items.push(item);total++;}
    const hydratedItems=await hydrate(items);
    return {items:hydratedItems,total,skip,limit,next:skip+hydratedItems.length<total?skip+hydratedItems.length:null};
  }

  static async getChallanDirectoryIds(schoolId:string,filter:{academicSession?:string;month?:string;classCategoryId?:string;classId?:string;sectionId?:string;status?:string;search?:string}) {
    const query=await FinanceService.buildChallanDirectoryQuery(schoolId,filter), status=filter.status&&filter.status!=="ALL"?filter.status:undefined, ids:string[]=[];const cursor=FeeChallan.find(query).sort({academicSession:-1,month:-1,className:1,rollNumber:1,studentName:1,_id:1}).lean().cursor();
    for await(const row of cursor){if(status){const payable=FeeCalculationService.evaluateCurrentPayable(row).payableAmount;if(challanDirectoryStatus(row,payable,new Date(),Boolean(getFreeChallanLabel(row)))!==status)continue;}ids.push(String(row._id));}
    return ids;
  }

  static async getChallans(
    schoolId: string,
    filter?:
      | string
      | {
          status?: string;
          branchId?: string;
          classId?: string;
          classCategoryId?: string;
          sectionId?: string;
          month?: string;
          search?: string;
          limit?: number;
          skip?: number;
        },
  ) {
    const query: any = { schoolId };
    let statusFilter: string | undefined;
    let classId: string | undefined;
    let classCategoryId: string | undefined;
    let sectionId: string | undefined;
    let month: string | undefined;
    let search: string | undefined;
    let limit = 500;
    let skip = 0;

    if (typeof filter === "string") {
      statusFilter = filter;
    } else if (filter) {
      statusFilter = filter.status;
      classId = filter.classId;
      classCategoryId = filter.classCategoryId;
      sectionId = filter.sectionId;
      month = filter.month;
      search = filter.search;
      if ((filter as any).branchId) query.branchId = (filter as any).branchId;
      if (filter.limit) limit = Math.min(1000, Math.max(1, filter.limit));
      if (filter.skip) skip = Math.max(0, filter.skip);
    }

    if (statusFilter && statusFilter !== "ALL") query.status = statusFilter;
    if (classId) query.classId = classId;
    if (sectionId) query.sectionName = sectionId;
    if (month && month !== "ALL") {
      query.month = { $in: feeMonthVariants(month) };
    }
    if (classCategoryId) {
      const classIds = await ClassModel.find({ schoolId, classCategoryId }).distinct("_id");
      query.classId = { $in: classIds };
    }
    if (search && search.trim()) {
      const q = search.trim();
      query.$or = [
        { studentName: { $regex: q, $options: "i" } },
        { challanNumber: { $regex: q, $options: "i" } },
        { rollNumber: { $regex: q, $options: "i" } },
        { admissionNumber: { $regex: q, $options: "i" } },
      ];
    }

    const context = branchContext.getStore();
    const readRows = () => FeeChallan.find(query)
      .sort({ dueDate: -1, createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();
    let rows: any[];
    if (typeof filter === "object" && filter?.branchId && context?.owner) {
      const branch = await withoutBranchScope(() => Branch.findOne({ _id: filter.branchId, organizationId: schoolId }).select("_id").lean().exec());
      if (!branch) throw { statusCode: 400, message: "Choose a branch belonging to this school." };
      rows = await withoutBranchScope(() => FeeChallan.find({ ...query, schoolId, organizationId: schoolId, branchId: filter.branchId }).sort({ dueDate: -1, createdAt: -1 }).skip(skip).limit(limit).lean().exec());
    } else {
      if (typeof filter === "object" && filter?.branchId && context && filter.branchId !== context.branchId)
        throw { statusCode: 403, message: "You can only view fee collection for your assigned branch." };
      rows = await readRows();
    }
    const profile = await SchoolService.getSchoolProfile(schoolId);
    return rows.map((row) => ({
      ...row,
      currentPayablePKR: FeeCalculationService.evaluateCurrentPayable(row).payableAmount,
      documentSnapshot: row.documentSnapshot || {
        school: {
          name: profile.name,
          address: profile.address,
          phone: profile.phone,
          email: profile.email,
          logoUrl: profile.logoUrl,
        },
        bank: profile.bankDetails,
        legacy: true,
      },
    }));
  }

  static async getChallanPdf(schoolId: string, challanId: string, options: { onePerPage?: boolean } = {}) {
    const challan: any = await FeeChallan.findOne({ _id: challanId, schoolId }).lean();
    if (!challan) throw { statusCode: 404, message: "Fee Challan not found." };

    let template: any;
    if (options.onePerPage) {
      const saved = (await SchoolService.getSchoolProfile(schoolId)).documentSettings?.challanTemplate;
      template = normalizeStoredChallanTemplate({ ...saved, copiesPerPage: 1, rows: 1, columns: 1, dimensionMode: "AUTO" });
    }
    const report = await ChallanPdfService.generateClassChallanBatchPdfReport(schoolId, [challan], template ? { template } : {});
    if (report.renderedChallanIds.length) await FeeChallan.updateOne({ _id: challanId, schoolId }, { $inc: { copiesPrintedCount: 1 } });
    return report;
  }

  static async getBulkChallansPdf(
    schoolId: string,
    filter: {
      challanIds?: string[];
      classId?: string;
      sectionId?: string;
      month?: string;
      academicSession?: string;
      template?: any;
    },
  ) {
    const query: any = { schoolId };
    if (filter.challanIds && filter.challanIds.length > 0) {
      query._id = { $in: filter.challanIds };
    } else {
      if (filter.classId) query.classId = filter.classId;
      if (filter.sectionId) {
        const section: any = await SectionModel.findOne({ _id: filter.sectionId, schoolId, ...(filter.classId ? { classId: filter.classId } : {}) }).lean();
        if (!section) throw { statusCode: 400, message: "Choose a valid class section." };
        query.sectionName = section.name;
      }
      if (filter.month) query.month = { $in: feeMonthVariants(filter.month) };
      if (filter.academicSession) query.academicSession = filter.academicSession;
    }

    const challans = await FeeChallan.find(query)
      .sort({ className: 1, rollNumber: 1, studentName: 1 })
      .lean();
    if (!challans || challans.length === 0) {
      throw { statusCode: 404, message: "No matching fee challans found to generate PDF." };
    }

    if (filter.challanIds && challans.length !== new Set(filter.challanIds).size) throw { statusCode: 404, message: "One or more selected challans are unavailable." };
    const obligationKeys=new Set<string>();
    for(const challan of challans){const key=`${challan.studentId}:${challan.academicSession||""}:${feeMonthFromRecord(challan.month,challan.dueDate)||challan.month}`;if(obligationKeys.has(key))throw {statusCode:400,message:"The selection contains a duplicate challan for the same student and fee period."};obligationKeys.add(key);}
    const report = await ChallanPdfService.generateClassChallanBatchPdfReport(schoolId, challans, filter.template ? { template: filter.template } : {});
    const ids = report.renderedChallanIds.filter(Boolean);
    if (ids.length) await FeeChallan.updateMany({ _id: { $in: ids }, schoolId }, { $inc: { copiesPrintedCount: 1 } });
    return report;
  }

  static async getReceiptForChallan(schoolId: string, challanId: string) {
    const payment = await FeePayment.findOne({ schoolId, challanId })
      .sort({ paidAt: -1, createdAt: -1, _id: -1 })
      .populate(
        "studentId",
        "name parentInfo rollNumber admissionNumber className sectionName",
      )
      .populate("challanId")
      .lean();
    if (!payment)
      throw {
        statusCode: 404,
        message: "No payment receipt exists for this challan.",
      };
    const consolidated = await FinanceService.consolidateCollectionReceipt(schoolId, payment as any);
    if (consolidated) return consolidated;
    const profile = await SchoolService.getSchoolProfile(schoolId);
    return {
      ...payment,
      challanId: (payment as any).documentSnapshot?.challan || (payment as any).challanId,
      documentSnapshot: (payment as any).documentSnapshot || {
        receiptSettings: profile.documentSettings?.receiptSettings || defaultReceiptSettings(),
        school: {
          name: profile.name,
          address: profile.address,
          phone: profile.phone,
          email: profile.email,
          logoUrl: profile.logoUrl,
        },
        legacy: true,
      },
    };
  }

  static async getReceiptById(schoolId: string, paymentId: string) {
    const payment = await FeePayment.findOne({ _id: paymentId, schoolId })
      .populate(
        "studentId",
        "name parentInfo rollNumber admissionNumber className sectionName",
      )
      .populate("challanId")
      .lean();
    if (!payment)
      throw { statusCode: 404, message: "Payment receipt not found." };
    const consolidated = await FinanceService.consolidateCollectionReceipt(schoolId, payment as any);
    if (consolidated) return consolidated;
    const profile = await SchoolService.getSchoolProfile(schoolId);
    return {
      ...payment,
      challanId: (payment as any).documentSnapshot?.challan || (payment as any).challanId,
      documentSnapshot: (payment as any).documentSnapshot || {
        receiptSettings: profile.documentSettings?.receiptSettings || defaultReceiptSettings(),
        school: {
          name: profile.name,
          address: profile.address,
          phone: profile.phone,
          email: profile.email,
          logoUrl: profile.logoUrl,
        },
        legacy: true,
      },
    };
  }

  private static async consolidateCollectionReceipt(schoolId: string, payment: any) {
    if (!payment.collectionTransactionId || !payment.documentSnapshot?.collection) return null;
    const rows: any[] = await FeePayment.find({ schoolId, collectionTransactionId: payment.collectionTransactionId }).sort({ createdAt: 1 }).lean();
    if (!rows.length) return null;
    const snapshot = payment.documentSnapshot;
    return { ...payment, amountPKR: Math.round(rows.reduce((sum, row) => sum + Number(row.amountPKR || 0), 0) * 100) / 100, receiptNumber: payment.collectionReceiptNumber || payment.receiptNumber, balanceAfterPKR: snapshot.collection.balanceAfterPKR, collectionPaymentRows: rows.map(row => ({ amountPKR: row.amountPKR, receiptNumber: row.receiptNumber, challanId: row.challanId })), challanId: snapshot.challan || payment.challanId, documentSnapshot: snapshot };
  }

  // 4. PAYMENT COLLECTION & RECEIPT
  static async collectPayment(
    schoolId: string,
    challanId: string,
    input: {
      amountPKR: number;
      paymentMethod: "Cash" | "Bank Transfer" | "Online" | "Cheque" | "Other";
      requestId?: string;
      transactionReference?: string;
      paymentDate?: string;
    },
    collectorName: string,
  ) {
    if (
      !Number.isFinite(input.amountPKR) ||
      input.amountPKR <= 0 ||
      Math.abs(input.amountPKR * 100 - Math.round(input.amountPKR * 100)) >
        0.000001
    )
      throw {
        statusCode: 400,
        message:
          "Enter a positive payment amount with at most two decimal places.",
      };
    const session = await mongoose.startSession();
    let result: any;
    try {
      let paidAt: Date;
      try {
        const paymentDateKey = input.paymentDate
          ? normalizeBillingDate(input.paymentDate)
          : new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
        const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
        if (paymentDateKey > todayKey) throw new Error("Payment date cannot be in the future.");
        paidAt = billingDateAsUtcMidnight(paymentDateKey);
      } catch (error: any) {
        throw { statusCode: 400, message: error?.message || "Enter a valid payment date." };
      }
      await session.withTransaction(async () => {
        if (input.requestId) {
          const previous: any = await FeePayment.findOne({
            schoolId,
            paymentRequestId: input.requestId,
          }).session(session);
          if (previous) {
            if (
              String(previous.challanId) !== challanId ||
              previous.amountPKR !== input.amountPKR ||
              previous.paymentMethod !== input.paymentMethod ||
              (input.paymentDate !== undefined && normalizeBillingDate(previous.paidAt) !== normalizeBillingDate(paidAt)) ||
              String(previous.transactionReference || "") !== String(input.transactionReference || "")
            )
              throw {
                statusCode: 409,
                message:
                  "This payment request ID belongs to a different payment.",
              };
            result = await FeeChallan.findOne({
              _id: challanId,
              schoolId,
            }).session(session);
            return;
          }
        }
        const challan = await FeeChallan.findOne({
          _id: challanId,
          schoolId,
        }).session(session);
        if (!challan)
          throw { statusCode: 404, message: "Fee Challan not found." };
        if (challan.isVoided || challan.status === "VOIDED")
          throw {
            statusCode: 400,
            message: "Cannot collect payment on a voided challan.",
          };
        if (input.amountPKR > FeeCalculationService.evaluateCurrentPayable(challan).payableAmount)
          throw {
            statusCode: 400,
            message: "Payment cannot exceed the remaining balance.",
          };
        const profile = await SchoolService.getSchoolProfile(schoolId);
        const studentProfile: any = await Student.findOne({
          _id: challan.studentId,
          schoolId,
        })
          .select("parentInfo sectionName admissionNumber")
          .session(session)
          .lean();
        const documentSnapshot: any = {
          receiptSettings: profile.documentSettings?.receiptSettings || defaultReceiptSettings(),
          documentStyle:
            profile.documentSettings?.templates?.["fee-receipt"] ||
            defaultDocumentStyle("fee-receipt"),
          school: {
            name: profile.name,
            address: profile.address,
            phone: profile.phone,
            email: profile.email,
            logoUrl: profile.logoUrl,
            ...profile.documentSettings?.branding,
          },
          student: {
            name: challan.studentName,
            rollNumber: challan.rollNumber,
            className: challan.className,
            admissionNumber:
              challan.admissionNumber || studentProfile?.admissionNumber,
            sectionName: studentProfile?.sectionName,
            parentInfo: studentProfile?.parentInfo,
          },
          feeBreakdown: challan.feeBreakdown,
          month: challan.month,
          challanNumber: challan.challanNumber,
        };
        const receiptNumber = `REC-${paidAt.getUTCFullYear()}-${randomUUID().replace(/-/g, "").toUpperCase()}`;
        FeeCalculationService.applyPayment(challan, input.amountPKR, paidAt);
        documentSnapshot.challan = { challanNumber: challan.challanNumber, month: challan.month, dueDate: challan.dueDate, feeBreakdown: JSON.parse(JSON.stringify(challan.feeBreakdown)), totalAmountPKR: challan.totalAmountPKR, paidAmountPKR: challan.paidAmountPKR, remainingAmountPKR: challan.remainingAmountPKR, appliedEarlyDiscountPKR: challan.appliedEarlyDiscountPKR, status: challan.status };
        challan.paymentMethod = input.paymentMethod;
        challan.paidDate = paidAt;
        challan.receiptNumber = receiptNumber;
        challan.collectedByUserName = collectorName;
        await challan.save({ session });
        const [savedPayment]=await FeePayment.create(
          [
            {
              schoolId,
              challanId: challan._id,
              studentId: challan.studentId,
              studentName: challan.studentName,
              rollNumber: challan.rollNumber,
              className: challan.className,
              amountPKR: input.amountPKR,
              paymentMethod: input.paymentMethod,
              paidAt,
              receiptNumber,
              collectedByUserName: collectorName,
              paymentRequestId: input.requestId,
              transactionReference: input.transactionReference,
              balanceAfterPKR: challan.remainingAmountPKR,
              documentSnapshot,
            },
          ],
          { session },
        );
        await notifyFeeEvent(challan,"payment",savedPayment,session);
        await AuditLog.create(
          [
            {
              schoolId,
              action: "FEE_PAYMENT_COLLECTED",
              performedByName: collectorName,
              details: `Collected PKR ${input.amountPKR}. Receipt ${receiptNumber}.`,
            },
          ],
          { session },
        );
        result = challan;
      });
      return result;
    } catch (e: any) {
      if (
        e.code === 20 ||
        /Transaction numbers are only allowed/.test(e.message || "")
      )
        throw {
          statusCode: 503,
          message:
            "Payment collection requires MongoDB transaction support. Configure a replica set before recording payments.",
        };
      throw e;
    } finally {
      await session.endSession();
    }
  }

  static async collectMultiplePayments(schoolId: string, input: {
    requestId: string; studentId: string; amountPKR?: number; paymentMethod: "Cash" | "Bank Transfer" | "Online" | "Cheque" | "Other";
    paymentDate: string; transactionReference?: string; remarks?: string; allocations: Array<{ challanId: string; amountPKR: number; discountPKR?: number; discountReason?: string; adjustedLateFinePKR?: number; fineAdjustmentReason?: string; components?: Array<{ key: string; label: string; amountPKR: number; feeComponentId?: string; componentType?: "LAB_FEE" | "ANNUAL_CHARGE" | "OTHER"; billingFrequency?: typeof FEE_BILLING_FREQUENCIES[number] }> }>;
  }, collectorName: string, authorizedUserId: string, canAdjustFees = false) {
    const round = (amount: number) => Math.round((amount + Number.EPSILON) * 100) / 100;
    if (!input.allocations.length || new Set(input.allocations.map(row => row.challanId)).size !== input.allocations.length || input.allocations.some(row => !Number.isFinite(row.amountPKR) || row.amountPKR < 0 || !Number.isFinite(Number(row.discountPKR || 0)) || Number(row.discountPKR || 0) < 0 || Math.abs(row.amountPKR * 100 - Math.round(row.amountPKR * 100)) > 1e-6))
      throw { statusCode: 400, message: "Select unique fee obligations and enter non-negative allocations to the nearest paisa." };
    if (input.allocations.some(row => Number(row.discountPKR || 0) > 0 || row.adjustedLateFinePKR !== undefined) && !canAdjustFees)
      throw { statusCode: 403, message: "Fee discounts and late fine adjustments require fees.update permission." };
    let paidAt: Date;
    try {
      const paymentDateKey = normalizeBillingDate(input.paymentDate);
      const todayKey = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date());
      if (paymentDateKey > todayKey) throw new Error("Payment date cannot be in the future.");
      paidAt = billingDateAsUtcMidnight(paymentDateKey);
    } catch (error: any) { throw { statusCode: 400, message: error?.message || "Enter a valid payment date." }; }
    const normalizedAllocations = [...input.allocations].map(row => ({ ...row, challanId: String(row.challanId), amountPKR: round(row.amountPKR), discountPKR: round(Number(row.discountPKR||0)), adjustedLateFinePKR: row.adjustedLateFinePKR === undefined ? undefined : round(row.adjustedLateFinePKR), components: row.components?.map(item => ({ key: item.key, label: item.label, amountPKR: round(item.amountPKR), feeComponentId: item.feeComponentId, componentType: item.componentType, billingFrequency: item.billingFrequency })) })).sort((a,b) => a.challanId.localeCompare(b.challanId));
    const amountPKR = round(normalizedAllocations.reduce((sum, row) => sum + row.amountPKR, 0));
    if (amountPKR <= 0) throw { statusCode: 400, message: "The consolidated transaction must include an actual amount received. Record a payment before finalizing adjustments." };
    const requestPayload = { studentId: String(input.studentId), paymentDate: normalizeBillingDate(input.paymentDate), paymentMethod: input.paymentMethod, transactionReference: input.transactionReference || "", remarks: input.remarks || "", allocations: normalizedAllocations };
    const collectionHash = createHash("sha256").update(JSON.stringify(requestPayload)).digest("hex");
    const collectionTransactionId = randomUUID();
    const collectionReceiptNumber = `REC-${paidAt.getUTCFullYear()}-${randomUUID().replace(/-/g, "").toUpperCase()}`;
    const session = await mongoose.startSession();
    let result: any;
    try {
      await session.withTransaction(async () => {
        const previous: any = await FeePayment.findOne({ schoolId, paymentRequestId: input.requestId }).session(session).lean();
        if (previous) {
          if (previous.collectionHash !== collectionHash) throw { statusCode: 409, message: "This request ID was already used for a different collection." };
          const priorRows: any[] = await FeePayment.find({ schoolId, collectionTransactionId: previous.collectionTransactionId }).session(session).lean();
          result = { collectionTransactionId: previous.collectionTransactionId, receiptNumber: previous.collectionReceiptNumber || previous.receiptNumber, amountPKR: round(priorRows.reduce((sum, row) => sum + Number(row.amountPKR || 0), 0)), paymentIds: priorRows.map(row => String(row._id)), allocations: (previous.documentSnapshot as any)?.collection?.allocations || priorRows.map(row => ({ challanId: String(row.challanId), amountPKR: row.amountPKR, balanceAfterPKR: row.balanceAfterPKR })), idempotentReplay: true };
          return;
        }
        const student: any = await Student.findOne({ _id: input.studentId, schoolId }).select("name parentInfo rollNumber admissionNumber className sectionName").session(session).lean();
        if (!student) throw { statusCode: 404, message: "Student record not found." };
        const challans: any[] = await FeeChallan.find({ _id: { $in: normalizedAllocations.map(row => row.challanId) }, schoolId, studentId: input.studentId, isVoided: { $ne: true }, status: { $ne: "VOIDED" } }).session(session);
        if (challans.length !== normalizedAllocations.length) throw { statusCode: 404, message: "One or more selected fee obligations are unavailable for this student." };
        const priorPayments: any[] = await FeePayment.find({ schoolId, challanId: { $in: challans.map(c => c._id) } }).select("challanId amountPKR allocationBreakdown").session(session).lean();
        const byId = new Map(challans.map(challan => [String(challan._id), challan]));
        const prepared: any[] = [];
        for (const allocation of normalizedAllocations) {
          const challan: any = byId.get(allocation.challanId);
          const evaluation = FeeCalculationService.evaluateCurrentPayable(challan, paidAt);
          if (evaluation.payableAmount <= 0) throw { statusCode: 409, message: `The ${challan.month} obligation is already settled. Refresh the student's fee history.` };
          const challanPayments = priorPayments.filter(row => String(row.challanId) === String(challan._id));
          const finePaidPKR = round(challanPayments.reduce((sum,row) => sum + (row.allocationBreakdown || []).filter((item:any)=>item.key==="lateFine").reduce((sub:number,item:any)=>sub+Number(item.amountPKR||0),0),0));
          const originalFinePKR = round(Math.min(evaluation.payableAmount, Math.max(0, Number(evaluation.lateFineApplied || 0) - finePaidPKR)));
          const adjustedLateFinePKR = allocation.adjustedLateFinePKR === undefined ? originalFinePKR : allocation.adjustedLateFinePKR;
          if (!Number.isFinite(adjustedLateFinePKR) || adjustedLateFinePKR < 0 || adjustedLateFinePKR > originalFinePKR + 0.001) throw { statusCode: 400, message: `Late fine adjustment for ${challan.challanNumber} must be between PKR 0 and PKR ${originalFinePKR.toFixed(2)}.` };
          const waivedPKR = round(originalFinePKR - adjustedLateFinePKR);
          const discountPKR = round(Number(allocation.discountPKR || 0));
          const principalOutstandingPKR = round(Math.max(0, evaluation.payableAmount - originalFinePKR));
          if (discountPKR > principalOutstandingPKR + 0.001) throw { statusCode: 400, message: `Discount for ${challan.challanNumber} cannot exceed its outstanding principal of PKR ${principalOutstandingPKR.toFixed(2)}.` };
          if ((discountPKR > 0 || waivedPKR > 0) && !canAdjustFees) throw { statusCode: 403, message: "Fee discounts and late fine adjustments require fees.update permission." };
          if (discountPKR > 0 && !allocation.discountReason?.trim()) throw { statusCode: 400, message: `A reason is required for the discount on ${challan.challanNumber}.` };
          if (waivedPKR > 0 && !allocation.fineAdjustmentReason?.trim()) throw { statusCode: 400, message: `A reason is required to reduce or waive the late fine for ${challan.challanNumber}.` };
          const allowedAmount = round(evaluation.payableAmount - waivedPKR - discountPKR);
          if (allocation.amountPKR > allowedAmount + 0.001) throw { statusCode: 400, message: `Payment for ${challan.month} exceeds its adjusted outstanding amount of PKR ${allowedAmount.toFixed(2)}.` };
          const components = allocation.components?.length ? allocation.components : allocation.amountPKR > 0 ? [{ key: "challanBalance", label: "Fee balance", amountPKR: allocation.amountPKR }] : [];
          if (Math.abs(components.reduce((sum, item) => sum + item.amountPKR, 0) - allocation.amountPKR) > 0.01) throw { statusCode: 400, message: `Component allocations for ${challan.month} must equal its payment amount.` };
          if (allocation.components?.length && challanPayments.length && challanPayments.some(row => !Array.isArray(row.allocationBreakdown) || !row.allocationBreakdown.length)) throw { statusCode: 409, message: `Component-specific allocation is unavailable for ${challan.month} because an earlier payment has no saved fee-type allocation. Use the challan balance allocation instead.` };
          const feeBreakdown = challan.feeBreakdown || {};
          for (const component of components) {
            let available = 0;
            if (component.key === "lateFine") available = adjustedLateFinePKR;
            else if (component.key === "previousBalance") available = challan.previousBalanceInformational ? 0 : Number(challan.previousBalance || feeBreakdown.arrears || 0);
            else if (component.key.startsWith("custom:")) available = Number(feeBreakdown.customCharges?.[Number(component.key.slice(7))]?.amount || 0);
            else if (["admissionFee","tuitionFee","examFee","transportFee","libraryFee","computerFee","otherCharges"].includes(component.key)) available = Number(feeBreakdown[component.key] || 0);
            else if (component.key === "challanBalance") available = evaluation.payableAmount;
            if (component.key !== "challanBalance" && challanPayments.length) available = Math.max(0, available - challanPayments.reduce((sum,row) => sum + (row.allocationBreakdown || []).filter((item:any) => item.key === component.key).reduce((sub:number,item:any)=>sub+Number(item.amountPKR||0),0),0));
            if (!Number.isFinite(available) || component.amountPKR > available + 0.01) throw { statusCode: 400, message: `The ${component.label} allocation exceeds the amount available on ${challan.month}.` };
          }
          const recordedFinePKR = Math.max(0, Number(challan.feeBreakdown?.lateFeeFine || 0));
          const storedFinePaidPKR = finePaidPKR;
          const storedWaivedPKR = Math.min(waivedPKR, Math.max(0, recordedFinePKR - storedFinePaidPKR));
          const dynamicWaivedPKR = round(waivedPKR - storedWaivedPKR);
          prepared.push({ allocation, challan, evaluation, originalFinePKR, adjustedLateFinePKR, waivedPKR, discountPKR, principalOutstandingPKR, storedWaivedPKR, dynamicWaivedPKR, components });
        }
        const profile = await SchoolService.getSchoolProfile(schoolId);
        const schoolSnapshot = { name: profile.name, address: profile.address, phone: profile.phone, email: profile.email, logoUrl: profile.logoUrl, ...profile.documentSettings?.branding };
        const paymentDocuments: any[] = [];
        for (let index = 0; index < prepared.length; index++) {
          const item = prepared[index], challan = item.challan;
          if (challan.issuedTotalPKR === undefined) challan.issuedTotalPKR = Number(challan.totalAmountPKR || 0);
          if (!challan.issuedFeeBreakdown) challan.issuedFeeBreakdown = JSON.parse(JSON.stringify(challan.feeBreakdown || {}));
          if (item.discountPKR > 0) {
            challan.approvedDiscountPKR = round(Number(challan.approvedDiscountPKR || 0) + item.discountPKR);
            challan.totalAmountPKR = round(Math.max(0, Number(challan.totalAmountPKR || 0) - item.discountPKR));
            challan.remainingAmountPKR = round(Math.max(0, Number(challan.remainingAmountPKR || 0) - item.discountPKR));
            challan.feeAdjustments = [...(challan.feeAdjustments || []), { collectionId: collectionTransactionId, type: "DISCOUNT", originalAmountPKR: item.principalOutstandingPKR, amountPKR: item.discountPKR, reason: item.allocation.discountReason!.trim(), authorizedUserId, authorizedUserName: collectorName, adjustedAt: paidAt }];
          }
          if (item.waivedPKR > 0) {
            const storedFine = Math.max(0, Number(challan.feeBreakdown?.lateFeeFine || 0));
            challan.feeBreakdown.lateFeeFine = round(Math.max(0, storedFine - item.storedWaivedPKR));
            challan.totalAmountPKR = round(Math.max(0, Number(challan.totalAmountPKR || 0) - item.storedWaivedPKR));
            challan.remainingAmountPKR = round(Math.max(0, Number(challan.remainingAmountPKR || 0) - item.storedWaivedPKR));
            challan.approvedFineWaiverPKR = round(Number(challan.approvedFineWaiverPKR || 0) + item.waivedPKR);
            const reason = item.allocation.fineAdjustmentReason!.trim();
            challan.feeAdjustments = [...(challan.feeAdjustments || []), { collectionId: collectionTransactionId, type: "FINE_WAIVER", originalAmountPKR: item.originalFinePKR, amountPKR: item.waivedPKR, reason, authorizedUserId, authorizedUserName: collectorName, adjustedAt: paidAt }];
            challan.lateFineAdjustments = [...(challan.lateFineAdjustments || []), { collectionId: collectionTransactionId, originalFinePKR: item.originalFinePKR, adjustedFinePKR: item.adjustedLateFinePKR, waivedPKR: item.waivedPKR, dynamicWaivedPKR: item.dynamicWaivedPKR, storedWaivedPKR: item.storedWaivedPKR, reason, authorizedUserId, authorizedUserName: collectorName, adjustedAt: paidAt }];
          }
          const adjustedPayable = FeeCalculationService.evaluateCurrentPayable(challan, paidAt).payableAmount;
          if (item.allocation.amountPKR > adjustedPayable + 0.01) throw { statusCode: 400, message: `Payment for ${challan.month} exceeds the payable balance after adjustments.` };
          if (item.allocation.amountPKR > 0) FeeCalculationService.applyPayment(challan, item.allocation.amountPKR, paidAt, { allowEarlyDiscount: false });
          else {
            challan.remainingAmountPKR = round(adjustedPayable);
            challan.status = adjustedPayable <= 0 ? "PAID" : Number(challan.paidAmountPKR || 0) > 0 ? "PARTIAL" : "PENDING";
          }
          const receiptNumber = item.allocation.amountPKR > 0 ? `REC-${paidAt.getUTCFullYear()}-${randomUUID().replace(/-/g, "").toUpperCase()}` : undefined;
          if (receiptNumber) { challan.paymentMethod = input.paymentMethod; challan.paidDate = paidAt; challan.receiptNumber = receiptNumber; challan.collectedByUserName = collectorName; }
          await challan.save({ session });
          paymentDocuments.push({ challan, receiptNumber, outstandingBeforePKR: item.evaluation.payableAmount, discountPKR: item.discountPKR, discountReason: item.allocation.discountReason?.trim(), originalFinePKR: item.originalFinePKR, adjustedFinePKR: item.adjustedLateFinePKR, waivedPKR: item.waivedPKR, amountPKR: item.allocation.amountPKR, balanceAfterPKR: challan.remainingAmountPKR, components: item.components, fineAdjustment: item.waivedPKR > 0 ? { originalFinePKR: item.originalFinePKR, adjustedFinePKR: item.adjustedLateFinePKR, waivedPKR: item.waivedPKR, reason: item.allocation.fineAdjustmentReason!.trim() } : undefined });
        }
        const remainingChallans: any[] = await FeeChallan.find({ schoolId, studentId: input.studentId, isVoided: { $ne: true }, status: { $ne: "VOIDED" } }).session(session).lean();
        const collectionBalanceAfterPKR = round(remainingChallans.reduce((sum, c) => sum + FeeCalculationService.evaluateCurrentPayable(c, paidAt).payableAmount, 0));
        const collectionAllocations = paymentDocuments.map(item => ({ challanId: String(item.challan._id), challanNumber: item.challan.challanNumber, feeMonth: item.challan.month, academicSession: item.challan.academicSession, feeStructureTitle: item.challan.feeStructureTitle, className: item.challan.className, dueDate: item.challan.dueDate, outstandingBeforePKR: item.outstandingBeforePKR, discountPKR: item.discountPKR, discountReason: item.discountReason, originalFinePKR: item.originalFinePKR, adjustedFinePKR: item.adjustedFinePKR, fineWaiverPKR: item.waivedPKR, amountPKR: item.amountPKR, balanceAfterPKR: item.balanceAfterPKR, components: item.components, fineAdjustment: item.fineAdjustment }));
        const paidPaymentDocuments = paymentDocuments.filter(item => item.amountPKR > 0);
        for (let index = 0; index < paidPaymentDocuments.length; index++) {
          const item = paidPaymentDocuments[index], challan = item.challan;
          const documentSnapshot = {
            receiptSettings: profile.documentSettings?.receiptSettings || defaultReceiptSettings(),
            documentStyle: profile.documentSettings?.templates?.["fee-receipt"] || defaultDocumentStyle("fee-receipt"),
            school: schoolSnapshot,
            student: { name: student.name, rollNumber: challan.rollNumber, className: challan.className, admissionNumber: challan.admissionNumber || student.admissionNumber, sectionName: student.sectionName, parentInfo: student.parentInfo },
            feeBreakdown: challan.feeBreakdown, month: challan.month, challanNumber: challan.challanNumber,
            challan: { challanNumber: challan.challanNumber, month: challan.month, dueDate: challan.dueDate, feeBreakdown: JSON.parse(JSON.stringify(challan.feeBreakdown)), totalAmountPKR: challan.totalAmountPKR, paidAmountPKR: challan.paidAmountPKR, remainingAmountPKR: challan.remainingAmountPKR, status: challan.status },
            collection: { transactionId: collectionTransactionId, receiptNumber: collectionReceiptNumber, totalCollectedPKR: amountPKR, balanceAfterPKR: collectionBalanceAfterPKR, remarks: input.remarks?.trim() || "", allocations: collectionAllocations },
          };
          const [savedPayment] = await FeePayment.create([{ schoolId, challanId: challan._id, studentId: challan.studentId, studentName: challan.studentName, rollNumber: challan.rollNumber, className: challan.className, amountPKR: item.amountPKR, paymentMethod: input.paymentMethod, paidAt, receiptNumber: item.receiptNumber, collectedByUserName: collectorName, paymentRequestId: index === 0 ? input.requestId : undefined, transactionReference: input.transactionReference, balanceAfterPKR: item.balanceAfterPKR, collectionTransactionId, collectionReceiptNumber, collectionHash, allocationBreakdown: item.components, documentSnapshot }], { session });
          await notifyFeeEvent(challan, "payment", savedPayment, session);
        }
        await AuditLog.create([{ schoolId, action: "FEE_PAYMENT_COLLECTED", performedByName: collectorName, details: `Collected PKR ${amountPKR.toFixed(2)} and recorded PKR ${round(paymentDocuments.reduce((sum,item)=>sum+item.discountPKR+item.waivedPKR,0)).toFixed(2)} in approved fee/fine adjustments across ${paymentDocuments.length} obligation(s). Consolidated receipt ${collectionReceiptNumber}.` }], { session });
        result = { collectionTransactionId, receiptNumber: collectionReceiptNumber, amountPKR, balanceAfterPKR: collectionBalanceAfterPKR, paymentIds: paidPaymentDocuments.map(item => item.receiptNumber), allocations: collectionAllocations, idempotentReplay: false };
      });
      return result;
    } catch (error: any) {
      if (error?.code === 11000 && input.requestId) {
        const previous: any = await FeePayment.findOne({ schoolId, paymentRequestId: input.requestId }).lean();
        if (previous?.collectionHash === collectionHash) {
          const rows: any[] = await FeePayment.find({ schoolId, collectionTransactionId: previous.collectionTransactionId }).lean();
          return { collectionTransactionId: previous.collectionTransactionId, receiptNumber: previous.collectionReceiptNumber || previous.receiptNumber, amountPKR: round(rows.reduce((sum,row)=>sum+Number(row.amountPKR||0),0)), paymentIds: rows.map(row=>String(row._id)), allocations: (previous.documentSnapshot as any)?.collection?.allocations || rows.map(row=>({challanId:String(row.challanId),amountPKR:row.amountPKR,balanceAfterPKR:row.balanceAfterPKR})), idempotentReplay: true };
        }
      }
      if (error?.code === 20 || /Transaction numbers are only allowed/.test(error?.message || "")) throw { statusCode: 503, message: "Payment collection requires MongoDB transaction support. Configure a replica set before recording payments." };
      throw error;
    } finally { await session.endSession(); }
  }

  // 5. VOID CHALLAN / REVERSAL
  static async voidChallan(
    schoolId: string,
    challanId: string,
    voidReason: string,
    userName: string,
  ) {
    const challan = await FeeChallan.findOne({ _id: challanId, schoolId });
    if (!challan) throw { statusCode: 404, message: "Challan not found." };

    if (challan.paidAmountPKR > 0)
      throw {
        statusCode: 409,
        message:
          "A paid or partially paid challan cannot be voided. Financial history must be preserved; contact accounts for an adjustment.",
      };
    challan.isVoided = true;
    challan.status = "VOIDED";
    challan.voidReason = voidReason;
    challan.voidedAt = new Date();
    await challan.save();

    await AuditLog.create({
      schoolId,
      action: "FEE_CHALLAN_VOIDED",
      performedByName: userName,
      details: `Voided Challan ${challan.challanNumber} (${challan.studentName}). Reason: ${voidReason}`,
    });

    return challan;
  }

  // 6. BULK CHALLAN GENERATOR
  static async generateBulkChallans(
    schoolId: string,
    classId: string,
    month: string,
    options: {
      academicSessionId?: string;
      sectionId?: string;
      studentIds?: string[];
      previewOnly?: boolean;
    } = {},
  ) {
    try {
      month = feeMonth(month);
    } catch {
      throw { statusCode: 400, message: "Choose a valid fee month." };
    }
    const months = feeMonthVariants(month);
    const linkedClass = await ClassModel.findOne({
      _id: classId,
      schoolId,
    }).select("name");
    if (!linkedClass)
      throw {
        statusCode: 400,
        message: "Select a class belonging to this school.",
      };
    const session = await AcademicSession.findOne({
      schoolId,
      ...(options.academicSessionId
        ? { _id: options.academicSessionId }
        : { isCurrent: true }),
    }).select("name _id");
    if (!session)
      throw {
        statusCode: 400,
        message:
          "Select a current academic session before generating fee challans.",
      };
    if (
      options.sectionId &&
      !(await SectionModel.exists({
        _id: options.sectionId,
        classId,
        schoolId,
      }))
    )
      throw {
        statusCode: 400,
        message: "Choose a section belonging to this class.",
      };
    const students = await Student.find({
      schoolId,
      classId,
      academicSessionId: session._id,
      status: "ACTIVE",
      ...(options.sectionId ? { sectionId: options.sectionId } : {}),
      ...(options.studentIds ? { _id: { $in: options.studentIds } } : {}),
    }).lean();
    if (options.studentIds && students.length !== options.studentIds.length)
      throw {
        statusCode: 400,
        message:
          "One or more selected students do not belong to this active class/session.",
      };
    if (!students || students.length === 0) {
      throw {
        statusCode: 400,
        message: `No active students found in ${linkedClass.name}.`,
      };
    }
    const activeForPeriod: any[] = await FeeChallan.find({
      schoolId,
      studentId: { $in: students.map((student: any) => student._id) },
      month: { $in: months },
      academicSession: session.name,
      isVoided: { $ne: true },
      status: { $ne: "VOIDED" },
    }).lean();
    const activeByStudent = new Map<string, any>();
    for (const challan of activeForPeriod) {
      const key = String(challan.studentId);
      if (activeByStudent.has(key)) throw { statusCode: 409, message: `Duplicate active challans exist for ${challan.studentName || key} in ${month}. Review existing invoices before retrying.` };
      activeByStudent.set(key, challan);
    }

    const assignedFeeStructureIds = students.flatMap((s: any) => [s.feeStructureId, ...(s.feeStructureHistory || []).flatMap((entry: any) => [entry.newFeeStructureId, entry.previousFeeStructureId])]).filter(Boolean);
    const structures: any[] = await FeeStructure.find({
      schoolId,
      $or: [
        { classId, $or: [{ academicSession: { $exists: false } }, { academicSession: session.name }] },
        { classScope: "ALL", $or: [{ academicSession: { $exists: false } }, { academicSession: session.name }] },
        ...(assignedFeeStructureIds.length ? [{ _id: { $in: assignedFeeStructureIds } }] : []),
        { classId: { $in: [null, undefined] } },
      ],
    })
      .sort({ createdAt: -1 })
      .lean();

    const structureMap = new Map<string, any>();
    structures.forEach((st) => structureMap.set(String(st._id), st));

    const targetMonth = feeMonth(month);

    const resolveStudentStructure = (s: any) => {
      const assignment = studentFeeAssignment(s, targetMonth, targetMonth);
      const structure = structureMap.get(String(assignment.feeStructureId));
      return feeStructureEligible(structure, { ...s, academicSessionName: session.name }) ? { structure, assignment } : undefined;
    };

    const unassigned = students.filter((s) => !activeByStudent.has(String(s._id)) && !resolveStudentStructure(s));
    if (unassigned.length && !options.previewOnly) {
      throw {
        statusCode: 400,
        message: `Assign an eligible fee structure before generating challans: ${unassigned.map((s) => `${s.name} (${s.admissionNumber || s.rollNumber || s._id})`).join(", ")}`,
      };
    }

    const history: any[] = await FeeChallan.find({
      schoolId,
      studentId: { $in: students.map((s) => s._id) },
    })
      .select(
        "studentId month academicSession isVoided status remainingAmountPKR",
      )
      .lean();
    const profile = await SchoolService.getSchoolProfile(schoolId);
    const documentSnapshot: any = {
      challanTemplate: profile.documentSettings?.challanTemplate || defaultChallanTemplate(),
      school: {
        name: profile.name,
        branchName: profile.branchName,
        address: profile.address,
        phone: profile.phone,
        email: profile.email,
        logoUrl: profile.logoUrl,
        bankDetails: profile.bankDetails,
      },
      bank: profile.bankDetails,
    };
    const generated: any[] = [];
    let existingCount = 0;
    let expectedPayablePKR = 0, zeroFeeCount = 0;
    for (let i = 0; i < students.length; i++) {
      const s = students[i];
      const existing = activeByStudent.get(String(s._id));
      if (existing) {
        generated.push(existing);
        existingCount++;
        if (options.previewOnly) {
          expectedPayablePKR += FeeCalculationService.evaluateCurrentPayable(existing).payableAmount;
          if (Number(existing.totalAmountPKR) === 0) zeroFeeCount++;
        }
        continue;
      }
      const resolvedAssignment = resolveStudentStructure(s);
      if (options.previewOnly && !resolvedAssignment) continue;
      const feeStructure = resolvedAssignment?.structure;

      const dueDate = dueDateForFeeMonth(month, feeStructure.dueDateDay, feeStructure.title, s.name);
      let latePolicy: any = normalizeLateFinePolicy(feeStructure.lateFeeFinePolicy, `Fee structure '${feeStructure.title}'`, Number(feeStructure.lateFeeFineRate) || 0);
      if (!latePolicy && profile.feePolicy?.lateFineModel)
        latePolicy = normalizeLateFinePolicy({ model: profile.feePolicy.lateFineModel, type: profile.feePolicy.lateFineType || "FIXED", amount: profile.feePolicy.lateFineAmount, graceDays: profile.feePolicy.lateFineGraceDays, dailyRate: profile.feePolicy.lateFineDailyRate, maxFineCap: profile.feePolicy.lateFineCap, stages: profile.feePolicy.lateFineStages }, "School settings");
      if (!latePolicy && Number(feeStructure.lateFeeFineRate) > 0)
        latePolicy = normalizeLateFinePolicy({ model: "ONE_TIME", type: "FIXED", amount: feeStructure.lateFeeFineRate }, `Fee structure '${feeStructure.title}'`);
      latePolicy ||= { model: "DISABLED", type: "FIXED", amount: 0, graceDays: 0, dailyRate: 0, maxFineCap: 0, stages: [] };
      const effectiveFeeStructure = { ...feeStructure, lateFeeFinePolicy: latePolicy, lateFeeFineRate: latePolicy.amount };

      const prior = history.filter(
        (c) => String(c.studentId) === String(s._id),
      );
      const isFirstChallanForStudent = !prior.some(
        (c) => !c.isVoided && c.status !== "VOIDED",
      );
      const voided = prior.filter(
        (c) =>
          (c.isVoided || c.status === "VOIDED") &&
          c.academicSession === session.name &&
          months.includes(c.month),
      ).length;
      const previousBalance =
        Math.round(
          prior
            .filter(
              (c) =>
                !c.isVoided &&
                c.status !== "VOIDED" &&
                (() => {
                  try {
                    return feeMonth(c.month) < month;
                  } catch {
                    return false;
                  }
                })(),
            )
            .reduce((n, c) => n + Number(c.remainingAmountPKR || 0), 0) * 100,
        ) / 100;
      const reference = createHash("sha256")
        .update([schoolId, s._id, month, session.name, voided].join("|"))
        .digest("hex")
        .slice(0, 24)
        .toUpperCase();
      const challanNumber = `CH-${reference}`;
      const generationRecordId = createHash("sha256").update([schoolId,branchContext.getStore()?.branchId||"main",s._id,month,session.name,voided].join("|")).digest("hex").slice(0,24);

      // Smart centralized calculation
      const calcResult = FeeCalculationService.calculateStudentChallan({
        student: {
          _id: s._id,
          name: s.name,
          admissionNumber: s.admissionNumber,
          rollNumber: s.rollNumber,
          classId: s.classId,
          className: linkedClass.name,
          classCategoryName: s.classCategoryName || (linkedClass as any).classCategoryName,
          sectionName: s.sectionName,
          feeStructureId: feeStructure._id,
          feeStructureTitle: feeStructure.title,
          concessionType: resolvedAssignment?.assignment?.concessionType || s.concessionType,
          concessionValue: resolvedAssignment?.assignment?.concessionValue ?? s.concessionValue,
          concessionReason: resolvedAssignment?.assignment?.concessionReason || s.concessionReason,
          scholarship: s.scholarship,
          scholarshipHistory: s.scholarshipHistory,
          parentInfo: s.parentInfo,
        },
        structure: effectiveFeeStructure,
        schoolPolicy: profile.feePolicy,
        month,
        dueDate,
        previousBalance: 0, // Prior invoices remain separately collectible; never duplicate their principal.
        isFirstChallanForStudent,
      });

      const totalAmountPKR = calcResult.totalAmountPKR;
      if (options.previewOnly) {
        expectedPayablePKR += Number(totalAmountPKR || 0);
        if (Number(totalAmountPKR) === 0) zeroFeeCount++;
        generated.push({ studentId: s._id, totalAmountPKR, remainingAmountPKR: totalAmountPKR, status: totalAmountPKR === 0 ? "ZERO_BALANCE" : "PENDING" });
        continue;
      }

      let challan: any;
      try {
        challan = await FeeChallan.findOneAndUpdate(
          {
            schoolId,
            studentId: s._id,
            month: { $in: months },
            academicSession: session.name,
            isVoided: { $ne: true },
            status: { $ne: "VOIDED" },
          },
          {
            $setOnInsert: {
              _id: generationRecordId,
              schoolId,
              challanNumber,
              studentId: s._id,
              studentName: s.name,
              fatherName: s.parentInfo?.fatherName || "",
              feeStructureId: feeStructure._id,
              feeStructureTitle: feeStructure.title,
              rollNumber: s.rollNumber,
              admissionNumber: s.admissionNumber,
              classId: s.classId,
              className: linkedClass.name,
              classCategoryName: s.classCategoryName || (linkedClass as any).classCategoryName,
              sectionId: s.sectionId,
              academicSession: session.name,
              sectionName: s.sectionName,
              month,
              previousBalance,
              previousBalanceInformational: true,
              dueDate,
              documentSnapshot,
              concessionAmount: calcResult.concessionAmount,
              concessionReason: calcResult.concessionReason,
              earlyPaymentDiscount: calcResult.earlyPaymentDiscount,
              earlyPaymentDeadline: calcResult.earlyPaymentDeadline,
              amountPayableWithEarlyDiscount: calcResult.amountPayableWithEarlyDiscount,
              lateFinePolicyModel: calcResult.lateFinePolicyModel,
              lateFineStages: calcResult.lateFineStages,
              amountPayableAfterDueDate: calcResult.amountPayableAfterDueDate,
              lateFeePolicyAmount: Math.max(0, Number(latePolicy.amount) || 0),
              lateFeeFinePolicy: latePolicy,
              feeBreakdown: calcResult.feeBreakdown,
              totalAmountPKR,
              paidAmountPKR: 0,
              remainingAmountPKR: totalAmountPKR,
              status: totalAmountPKR === 0 ? "ZERO_BALANCE" : "PENDING",
            },
          },
          { upsert: true, new: true },
        );
      } catch (e: any) {
        if (e.code !== 11000) throw e;
        challan = await FeeChallan.findOne({
          schoolId,
          studentId: s._id,
          month,
          academicSession: session.name,
          isVoided: { $ne: true },
          status: { $ne: "VOIDED" },
        });
        if (!challan) throw e;
        existingCount++;
      }
      await notifyFeeEvent(challan, "generated", null, null).catch(() =>
        console.error("[Fees] Portal notification pending; reminder worker will retry."),
      );
      generated.push(challan);
    }

    if (options.previewOnly) {
      return {
        previewOnly: true,
        totalEligibleStudents: students.length - unassigned.length,
        challansToBeGenerated: Math.max(0, students.length - unassigned.length - existingCount),
        existingDuplicateChallans: existingCount,
        freeOrZeroFeeStudents: zeroFeeCount,
        missingFeeStructures: unassigned.map((student: any) => ({ studentId: String(student._id), name: student.name, identifier: student.admissionNumber || student.rollNumber || String(student._id) })),
        expectedPayablePKR: Math.round(expectedPayablePKR * 100) / 100,
      };
    }
    return {
      count: generated.length,
      challanIds: generated.map((c) => String(c._id)),
      existingCount,
      createdCount: generated.length - existingCount,
      zeroBalanceCount: generated.filter((c) => Number(c.totalAmountPKR) === 0 && Number(c.remainingAmountPKR) === 0).length,
      message: existingCount === generated.length
        ? `Challans already exist for ${linkedClass.name} (${month}). No duplicates were created.`
        : `Prepared ${generated.length} challans for ${linkedClass.name} (${month}); ${existingCount} already existed and ${generated.length - existingCount} were newly created.`,
    };
  }

  // 7. EXPENSES MANAGEMENT
  static async getExpenses(schoolId: string, categoryFilter?: string) {
    const query: any = { schoolId, category: { $ne: "Salary" } };
    if(categoryFilter==="Salary")return [];
    if (categoryFilter && categoryFilter !== "ALL")
      query.category = categoryFilter;
    return Expense.find(query).sort({ expenseDate: -1 });
  }

  static async createExpense(schoolId: string, data: any, userName: string) {
    if(data.category==="Salary")throw {statusCode:400,message:"Record salary payments through approved payroll, not operational expenses."};
    const expense = await Expense.create({
      ...data,
      schoolId,
      loggedByName: userName,
    });

    await AuditLog.create({
      schoolId,
      action: "EXPENSE_CREATED",
      performedByName: userName,
      details: `Created expense: ${expense.title} (PKR ${expense.amountPKR}) under category ${expense.category}.`,
    });

    return expense;
  }

  static async updateExpense(schoolId: string, expenseId: string, data: any, userName: string) {
    if (data.category === "Salary") throw { statusCode: 400, message: "Record salary payments through approved payroll, not operational expenses." };
    const expense = await Expense.findOne({ _id: expenseId, schoolId });
    if (!expense) throw { statusCode: 404, message: "Expense entry not found." };
    if (expense.isVoided) throw { statusCode: 409, message: "Voided expenses are immutable; create a correcting expense instead." };
    const previous = { title: expense.title, category: expense.category, amountPKR: expense.amountPKR, expenseDate: expense.expenseDate, paymentMethod: expense.paymentMethod, vendorName: expense.vendorName };
    Object.assign(expense, data);
    await expense.save();
    await AuditLog.create({ schoolId, action: "EXPENSE_UPDATED", performedByName: userName, details: `Updated expense ${expense.title} (${expense._id}). Previous amount PKR ${previous.amountPKR}; current amount PKR ${expense.amountPKR}.` });
    return expense;
  }

  static async voidExpense(
    schoolId: string,
    expenseId: string,
    voidReason: string,
    userName: string,
  ) {
    const expense = await Expense.findOne({ _id: expenseId, schoolId });
    if (!expense)
      throw { statusCode: 404, message: "Expense entry not found." };

    expense.isVoided = true;
    expense.voidReason = voidReason;
    await expense.save();

    await AuditLog.create({
      schoolId,
      action: "EXPENSE_VOIDED",
      performedByName: userName,
      details: `Voided expense: ${expense.title} (PKR ${expense.amountPKR}). Reason: ${voidReason}`,
    });

    return expense;
  }
}
