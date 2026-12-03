import { FeeCalculationService } from "../services/feeCalculation.service";
import {SalaryPayment} from "../models/workforce.model";
import {branchContext} from "../utils/branchScope";
import {AuditLog} from "../models/auditLog.model";
import {School} from "../models/school.model";
import { feeMonthVariants } from "../../lib/fee-math";
import { Student } from "../models/student.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { AcademicSession } from "../models/academicSession.model";
import { FeeChallan, FeePayment, Expense } from "../models/fee.model";
import { documentSettings } from "../services/schoolDocument.service";
import { SchoolService } from "../services/school.service";
import { FinanceService } from "../services/finance.service";
import { z } from "zod";
import { FeeSubmission } from "../models/feeSubmission.model";
import { reviewFee } from "../services/feeSubmission.service";
import { sendSuccess } from "../utils/response.util";
import { Router } from "express";
import { FinanceController } from "../controllers/finance.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { enforceSchoolTenant } from "../middlewares/tenant.middleware";
import {
  requireUserType,
  requirePermission,
} from "../middlewares/rbac.middleware";
import { UserType } from "../constants/roles.constant";
import { validate } from "../middlewares/validate.middleware";
import {
  FeeStructureSchema,
  CollectPaymentSchema,
  CollectMultiplePaymentSchema,
  VoidReasonSchema,
  FeeBatchSchema,
  ExpenseSchema,
  ExpenseUpdateSchema,
  AnnualChargeAssignmentSchema,
} from "../validators/domain.validator";
import { AnnualChargeService } from "../services/annualCharge.service";

const router = Router();

// Protect all finance routes with authentication and strict tenant enforcement
router.use(authenticate, enforceSchoolTenant);

// Restricted to FINANCE, SCHOOL_ADMIN, and SUPER_ADMIN
const allowedRoles = [
  UserType.FINANCE,
  UserType.SCHOOL_ADMIN,
  UserType.SUPER_ADMIN,
];

const FeeFollowUpSchema = z.object({
  contactDate: z.coerce.date().optional(),
  nextFollowUpDate: z.coerce.date().optional(),
  status: z.enum(["OPEN", "CONTACTED", "PROMISED", "FOLLOW_UP", "RESOLVED"]).default("OPEN"),
  note: z.string().trim().min(1).max(2000),
}).strict();

router.get("/defaulters/export", requireUserType(...allowedRoles), requirePermission("fees.view"), FinanceController.exportFeeDefaulters);
router.get("/defaulters", requireUserType(...allowedRoles), requirePermission("fees.view"), FinanceController.getFeeDefaulters);
router.post("/defaulters/:studentId/follow-ups", requireUserType(...allowedRoles), requirePermission("fees.update"), validate(FeeFollowUpSchema), FinanceController.addFeeDefaulterFollowUp);

router.get("/reminder-settings",requireUserType(UserType.SCHOOL_ADMIN,UserType.FINANCE),requirePermission("fees.view"),async(req,res,next)=>{try{const school:any=await School.findById(req.user!.schoolId).select("financeReminderDays").lean();return sendSuccess(res,{overdueIntervalDays:school?.financeReminderDays||7,timezone:"Asia/Karachi"});}catch(e){next(e)}});
router.put("/reminder-settings",requireUserType(UserType.SCHOOL_ADMIN),requirePermission("settings.update"),async(req,res,next)=>{try{const scope=branchContext.getStore();if(scope&&!scope.owner&&scope.branchId!==scope.mainBranchId)throw {statusCode:403,message:"The main school administrator manages school-wide reminder settings."};const v=z.object({overdueIntervalDays:z.number().int().min(1).max(90)}).strict().parse(req.body);await School.updateOne({_id:req.user!.schoolId},{$set:{financeReminderDays:v.overdueIntervalDays}});await AuditLog.create({schoolId:req.user!.schoolId,action:"FEE_REMINDER_SETTINGS_UPDATED",performedByName:req.user!.email,details:"Overdue reminder interval: "+v.overdueIntervalDays+" days."});return sendSuccess(res,v);}catch(e){next(e)}});
const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
router.get(
  "/payment-requests",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      return sendSuccess(
        res,
        await FeeSubmission.find({ schoolId: req.user!.schoolId })
          .populate("studentId", "name className rollNumber")
          .populate("parentId", "name email")
          .populate("challanId", "challanNumber remainingAmountPKR")
          .sort({ submittedAt: -1 })
          .limit(200)
          .lean(),
      );
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/payment-requests/:id/proof",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      const row = await FeeSubmission.findOne({
        _id: objectId.parse(req.params.id),
        schoolId: req.user!.schoolId,
      }).select("+screenshot");
      if (!row)
        throw { statusCode: 404, message: "Payment request not found." };
      res.set({
        "Content-Type": row.screenshotMime,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      return res.send(row.screenshot);
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/payment-requests/:id/review",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.collect"),
  async (req, res, next) => {
    try {
      const { tenantSchoolId, ...body } = req.body;
      const input = z
        .object({
          status: z.enum(["APPROVED", "REJECTED"]),
          reason: z.string().trim().max(1000).optional(),
        })
        .strict()
        .parse(body);
      return sendSuccess(
        res,
        await reviewFee(
          req.user!,
          objectId.parse(req.params.id),
          input.status,
          input.reason,
        ),
        "Payment reviewed.",
      );
    } catch (e) {
      next(e);
    }
  },
);

// Dashboard & Metrics
router.get(
  "/dashboard",
  requireUserType(...allowedRoles),
  FinanceController.getDashboard,
);
router.get(
  "/classes",
  requireUserType(...allowedRoles),
  FinanceController.getClasses,
);

// Fee Structures
router.put("/structures/:structureId", requireUserType(...allowedRoles), requirePermission("fees.update"), validate(FeeStructureSchema), FinanceController.updateFeeStructure);
router.get(
  "/structures",
  requireUserType(...allowedRoles),
  FinanceController.getFeeStructures,
);
router.post(
  "/structures",
  requireUserType(...allowedRoles),
  validate(FeeStructureSchema),
  FinanceController.createFeeStructure,
);

router.get("/annual-charges", requireUserType(...allowedRoles), requirePermission("fees.view"), async (req, res, next) => {
  try {
    const query = z.object({ academicSessionId: objectId.optional(), paymentStatus: z.enum(["ALL", "NOT_DUE", "UNPAID", "PARTIAL", "PAID", "WAIVED", "OVERDUE", "ZERO_BALANCE"]).optional(), search: z.string().trim().max(100).optional(), skip: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).strict().parse(req.query);
    return sendSuccess(res, await AnnualChargeService.list(req.user!.schoolId!, query), "Annual and one-time charges retrieved.");
  } catch (error) { next(error); }
});
router.post("/annual-charges/preview", requireUserType(...allowedRoles), requirePermission("fees.view"), validate(AnnualChargeAssignmentSchema), async (req, res, next) => {
  try { return sendSuccess(res, await AnnualChargeService.assign(req.user!.schoolId!, { ...req.body, previewOnly: true }, { id: req.user!.userId, name: req.user!.email || "Finance user" }), "Charge assignment preview prepared."); }
  catch (error) { next(error); }
});
router.post("/annual-charges/assign", requireUserType(...allowedRoles), requirePermission("fees.update"), validate(AnnualChargeAssignmentSchema), async (req, res, next) => {
  try { return sendSuccess(res, await AnnualChargeService.assign(req.user!.schoolId!, { ...req.body, previewOnly: false }, { id: req.user!.userId, name: req.user!.email || "Finance user" }), "Charge assignment completed.", 201); }
  catch (error) { next(error); }
});

router.get(
  "/challan-candidates",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      const q = z
          .object({
            classId: objectId,
            academicSessionId: objectId,
            sectionId: objectId.optional(),
            after: objectId.optional(),
            month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
          })
          .strict()
          .parse(req.query),
        schoolId = req.user!.schoolId;
      const session: any = await AcademicSession.findOne({
        _id: q.academicSessionId,
        schoolId,
      })
        .select("name")
        .lean();
      if (!session || !(await ClassModel.exists({ _id: q.classId, schoolId })))
        throw {
          statusCode: 400,
          message: !session ? "Select a valid academic session for this school." : "Select a class belonging to this school.",
        };
      if (
        q.sectionId &&
        !(await SectionModel.exists({
          _id: q.sectionId,
          classId: q.classId,
          schoolId,
        }))
      )
        throw { statusCode: 400, message: "Choose a section belonging to this class." };
      const rows: any[] = await Student.find({
        schoolId,
        classId: q.classId,
        academicSessionId: q.academicSessionId,
        status: "ACTIVE",
        ...(q.sectionId ? { sectionId: q.sectionId } : {}),
        ...(q.after ? { _id: { $gt: q.after } } : {}),
      })
        .select(
          "name studentId admissionNumber rollNumber classId className sectionId sectionName photoUrl updatedAt",
        )
        .sort({ _id: 1 })
        .limit(101)
        .lean();
      const students = rows.slice(0, 100),
        ids = students.map((s) => s._id);
      const challans = await FeeChallan.find({
        schoolId,
        studentId: { $in: ids },
        academicSession: session.name,
        month: { $in: feeMonthVariants(q.month) },
        isVoided: { $ne: true },
        status: { $ne: "VOIDED" },
      })
        .sort({ createdAt: 1 })
        .lean();
      if (
        new Set(challans.map((c) => String(c.studentId))).size !==
        challans.length
      )
        throw {
          statusCode: 409,
          message:
            "Duplicate active invoices exist for this period. Review them before printing.",
        };
      const printProfile = await SchoolService.getSchoolProfile(schoolId!);
      const printSchool = {
        name: printProfile.name,
        branchName: printProfile.branchName,
        address: printProfile.address,
        phone: printProfile.phone,
        email: printProfile.email,
        logoUrl: printProfile.logoUrl,
        bankDetails: printProfile.bankDetails,
      };
      const currentTemplate = printProfile.documentSettings?.challanTemplate;
      const previewChallans = challans.map((c: any) => {
        const snapshot = c.documentSnapshot || {};
        return {
          ...c,
          currentPayablePKR: FeeCalculationService.evaluateCurrentPayable(c).payableAmount,
          documentSnapshot: {
            ...snapshot,
            school: snapshot.school || printSchool,
            bank: snapshot.bank || snapshot.school?.bankDetails || printSchool.bankDetails,
            challanTemplate: currentTemplate,
          },
        };
      });
      res.set("Cache-Control", "private, no-store");
      return sendSuccess(res, {
        students,
        challans: previewChallans,
        next:
          rows.length > 100 ? String(students[students.length - 1]._id) : null,
      });
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/report-data",
  requireUserType(UserType.SCHOOL_ADMIN, UserType.FINANCE),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      const q = z
          .object({ sessionId: objectId.optional() })
          .strict()
          .parse(req.query),
        schoolId = req.user!.schoolId;
      const session: any = q.sessionId
        ? await AcademicSession.findOne({ _id: q.sessionId, schoolId }).lean()
        : null;
      if (q.sessionId && !session)
        throw {
          statusCode: 400,
          message: "Choose an authorized academic session.",
        };
      const challans: any[] = await FeeChallan.find({
        schoolId,
        isVoided: { $ne: true },
        status: { $ne: "VOIDED" },
        ...(session ? { academicSession: session.name } : {}),
      })
        .limit(10001)
        .lean();
      const [payments, expenses, salaryPayments] = await Promise.all([
        FeePayment.find({
          schoolId,
          ...(session
            ? { challanId: { $in: challans.map((c) => c._id) } }
            : {}),
        })
          .select(
            "studentName className amountPKR paidAt receiptNumber challanId paymentMethod",
          )
          .limit(10001)
          .lean(),
        Expense.find({
          schoolId,
          isVoided: { $ne: true },
          ...(session?.startDate && session?.endDate
            ? {
                expenseDate: { $gte: session.startDate, $lte: session.endDate },
              }
            : {}),
        })
          .limit(10001)
          .lean(),
        SalaryPayment.find({schoolId,...(session?.startDate&&session?.endDate?{paidAt:{$gte:session.startDate,$lte:session.endDate}}:{})}).select("amount paidAt method reference payrollId").populate("payrollId","month snapshot.employee.name snapshot.employee.employeeId").limit(10001).lean(),
      ]);
      if ([challans, payments, expenses, salaryPayments].some((a) => a.length > 10000))
        throw {
          statusCode: 413,
          message:
            "This finance export exceeds 10,000 records; use filtered Reports & Data Export.",
        };
      res.set("Cache-Control", "private, no-store");
      return sendSuccess(res, {
        challans: challans.map((c: any) => ({ ...c, currentPayablePKR: FeeCalculationService.evaluateCurrentPayable(c).payableAmount })),
        payments,
        expenses,
        salaryPayments:req.user!.permissions?.includes("payroll.view")?salaryPayments:[],
        payrollPaidTotal:salaryPayments.reduce((sum:number,p:any)=>sum+p.amount,0),
        expenseScope:
          session?.startDate && session?.endDate
            ? "Academic session dates"
            : "All recorded dates",
      });
    } catch (e) {
      next(e);
    }
  },
);
// Read-only, cursor-paginated official ledger printing; never issues fees or payments.
router.get(
  "/ledger-print/options",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      const schoolId = req.user!.schoolId;
      const [classes, sections, sessions] = await Promise.all([
        ClassModel.find({ schoolId })
          .select("name classCategoryId classCategoryName")
          .sort({ numericLevel: 1, name: 1 })
          .lean(),
        SectionModel.find({ schoolId }).select("name classId").lean(),
        AcademicSession.find({ schoolId }).select("name isCurrent").lean(),
      ]);
      return sendSuccess(res, { classes, sections, sessions });
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/ledger-print",
  requireUserType(UserType.FINANCE, UserType.SCHOOL_ADMIN),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      const q = z
        .object({
          classId: objectId,
          academicSessionId: objectId,
          sectionId: objectId.optional(),
          studentId: objectId.optional(),
          after: objectId.optional(),
          month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
        })
        .strict()
        .parse(req.query);
      const schoolId = req.user!.schoolId;
      const [klass, session, config, school]: any[] = await Promise.all([
        ClassModel.findOne({ _id: q.classId, schoolId }).lean(),
        AcademicSession.findOne({ _id: q.academicSessionId, schoolId }).lean(),
        documentSettings(schoolId!),
        SchoolService.getSchoolProfile(schoolId!),
      ]);
      if (!klass || !session)
        throw {
          statusCode: 400,
          message: "Choose an authorized class and academic session.",
        };
      if (
        q.sectionId &&
        !(await SectionModel.exists({
          _id: q.sectionId,
          classId: q.classId,
          schoolId,
        }))
      )
        throw {
          statusCode: 400,
          message: "Section does not belong to this class.",
        };
      const students: any[] = await Student.find({
        schoolId,
        classId: q.classId,
        academicSessionId: q.academicSessionId,
        ...(q.sectionId ? { sectionId: q.sectionId } : {}),
        ...(q.studentId
          ? { _id: q.studentId }
          : q.after
            ? { _id: { $gt: q.after } }
            : {}),
      })
        .select(
          "name admissionNumber studentId rollNumber className sectionName academicSessionName photoUrl updatedAt",
        )
        .sort({ _id: 1 })
        .limit(101)
        .lean();
      const more = students.length > 100,
        batch = students.slice(0, 100),
        ids = batch.map((s) => s._id);
      const [challans, payments] = await Promise.all([
        FeeChallan.find({
          schoolId,
          studentId: { $in: ids },
          academicSession: session.name,
          month: { $in: feeMonthVariants(q.month) },
        })
          .sort({ createdAt: 1 })
          .lean(),
        FeePayment.find({ schoolId, studentId: { $in: ids } })
          .select(
            "studentId challanId amountPKR paidAt receiptNumber paymentMethod",
          )
          .sort({ paidAt: 1 })
          .lean(),
      ]);
      const documents = batch.map((student) => ({
        type: "fee-statement",
        style: config.templates["fee-statement"],
        school: {
          name: school.name,
          logoUrl: school.logoUrl,
          address: school.address,
          phone: school.phone,
          email: school.email,
          ...config.branding,
        },
        student,
        ledger: FinanceService.ledgerData(
          student,
          challans.filter((c) => String(c.studentId) === String(student._id)),
          payments.filter((p) => String(p.studentId) === String(student._id)),
          { month: q.month, academicSession: session.name },
        ),
      }));
      res.set("Cache-Control", "private, no-store");
      return sendSuccess(res, {
        documents,
        next: more ? String(batch[batch.length - 1]._id) : null,
      });
    } catch (e) {
      next(e);
    }
  },
);

// Student Fee Account Ledger
router.get(
  "/challans",
  requireUserType(...allowedRoles),
  FinanceController.getChallans,
);
const ChallanDirectoryFilterSchema=z.object({academicSession:z.string().trim().max(100).optional(),month:z.union([z.literal("ALL"),z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)]).optional(),classCategoryId:z.union([z.literal("ALL"),objectId]).optional(),classId:z.union([z.literal("ALL"),objectId]).optional(),sectionId:z.union([z.literal("ALL"),objectId]).optional(),status:z.enum(["ALL","PAID","UNPAID","PARTIALLY_PAID","OVERDUE","FREE_ZERO_PAYABLE","CANCELLED"]).optional(),search:z.string().trim().max(100).optional(),skip:z.coerce.number().int().min(0).optional(),limit:z.coerce.number().int().min(1).max(100).optional()}).strict();
router.get("/challans/directory",requireUserType(...allowedRoles),requirePermission("fees.view"),async(req,res,next)=>{try{const filter=ChallanDirectoryFilterSchema.parse(req.query);return sendSuccess(res,await FinanceService.getChallanDirectory(req.user!.schoolId!,filter));}catch(error){next(error);}});
router.get("/challans/directory/ids",requireUserType(...allowedRoles),requirePermission("fees.view"),async(req,res,next)=>{try{const filter=ChallanDirectoryFilterSchema.omit({skip:true,limit:true}).parse(req.query);return sendSuccess(res,await FinanceService.getChallanDirectoryIds(req.user!.schoolId!,filter));}catch(error){next(error);}});
router.get(
  "/challans/:challanId/pdf",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  FinanceController.getChallanPdf,
);
router.post(
  "/challans/bulk-pdf",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  FinanceController.getBulkChallansPdf,
);
router.get(
  "/challans/bulk-pdf",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  FinanceController.getBulkChallansPdf,
);
router.get(
  "/receipts/:challanId",
  requireUserType(...allowedRoles),
  FinanceController.getReceipt,
);
router.get(
  "/ledger/:studentId",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  FinanceController.getStudentLedger,
);

router.get("/collection-directory", requireUserType(...allowedRoles), requirePermission("fees.view"), async (req, res, next) => {
  try {
    const query = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), academicSessionId: objectId, classCategoryId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), status: z.string().max(40).optional(), search: z.string().max(100).optional(), skip: z.coerce.number().int().min(0).optional(), limit: z.coerce.number().int().min(1).max(200).optional() }).strict().parse(req.query);
    return sendSuccess(res, await FinanceService.getCollectionDirectory(req.user!.schoolId!, query));
  } catch (error) { next(error); }
});
router.get("/collection-obligations/:studentId", requireUserType(...allowedRoles), requirePermission("fees.view"), async (req, res, next) => {
  try { return sendSuccess(res, await FinanceService.getCollectionObligations(req.user!.schoolId!, objectId.parse(req.params.studentId))); }
  catch (error) { next(error); }
});
router.post("/collect-multiple", requireUserType(...allowedRoles), requirePermission("fees.collect"), validate(CollectMultiplePaymentSchema), FinanceController.collectMultiplePayments);

router.get(
  "/payments/:id/receipt",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  async (req, res, next) => {
    try {
      return sendSuccess(
        res,
        await FinanceService.getReceiptById(
          req.user!.schoolId!,
          objectId.parse(req.params.id),
        ),
        "Payment receipt retrieved.",
      );
    } catch (error) {
      next(error);
    }
  },
);

// Payments & Receipts
router.post(
  "/collect-payment",
  requireUserType(...allowedRoles),
  requirePermission("fees.collect"),
  validate(CollectPaymentSchema),
  FinanceController.collectPayment,
);
router.post(
  "/challans/:challanId/void",
  requireUserType(...allowedRoles),
  requirePermission("fees.delete"),
  validate(VoidReasonSchema),
  FinanceController.voidChallan,
);

// Bulk Challan Generation
router.post("/preview-batch", requireUserType(...allowedRoles), requirePermission("fees.view"), validate(FeeBatchSchema), FinanceController.previewBulkChallans);
router.post(
  "/generate-batch",
  requireUserType(...allowedRoles),
  requirePermission("fees.update"),
  validate(FeeBatchSchema),
  FinanceController.generateBulkChallans,
);

// Expenses
router.get(
  "/expenses",
  requireUserType(...allowedRoles),
  requirePermission("fees.view"),
  FinanceController.getExpenses,
);
router.get("/expenses/report", requireUserType(...allowedRoles), requirePermission("fees.view"), FinanceController.exportExpenses);
router.get("/expenses/:expenseId/attachment", requireUserType(...allowedRoles), requirePermission("fees.view"), FinanceController.getExpenseAttachment);
router.put("/expenses/:expenseId/attachment", requireUserType(...allowedRoles), requirePermission("fees.update"), validate(z.object({filename:z.string().trim().min(1).max(180),mime:z.enum(["application/pdf","image/jpeg","image/png","image/webp"]),data:z.string().max(7_100_000)}).strict()), FinanceController.saveExpenseAttachment);
router.delete("/expenses/:expenseId/attachment", requireUserType(...allowedRoles), requirePermission("fees.delete"), FinanceController.deleteExpenseAttachment);
router.post(
  "/expenses",
  requireUserType(...allowedRoles),
  requirePermission("fees.update"),
  validate(ExpenseSchema),
  FinanceController.createExpense,
);
router.put("/expenses/:expenseId", requireUserType(...allowedRoles), requirePermission("fees.update"), validate(ExpenseUpdateSchema), FinanceController.updateExpense);
router.post(
  "/expenses/:expenseId/void",
  requireUserType(...allowedRoles),
  requirePermission("fees.delete"),
  validate(VoidReasonSchema),
  FinanceController.voidExpense,
);

export default router;
