import { ExamService } from "../services/exam.service";
import {CertificateRecord} from "../models/exam.model";
import {certificateList,certificateDetail,certificateId,revokeCertificate,reissueCertificate} from "../services/certificateManagement.service";
import rateLimit from "express-rate-limit";
import { date } from "../validators/workforce.validator";
import { User } from "../models/user.model";
import { annualMarksheet } from "../services/marksheet.service";
import { readMarksheetPrintSettings } from "../services/marksheetPrintSettings.service";
import { preprintedMarksheetPdf } from "../services/preprintedMarksheetPdf.service";
import { AssessmentPolicy } from "../models/assessmentPolicy.model";
import { ExamDefinition, ExamSchedule } from "../models/exam.model";
import { admitCardDashboard, admitCardJob, enqueueAdmitCardGeneration, getAdminAdmitCardPdf, publishAdmitCards, regenerateAdmitCards, verifyPublicAdmitCard } from "../services/examAdmitCard.service";
import { examAdmitCardsPdf } from "../services/examAdmitCardPdf.service";
import { examTimetableReport, examTimetableReportPdf } from "../services/examTimetableReport.service";
import { SchoolService } from "../services/school.service";
import { AcademicSession } from "../models/academicSession.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { ClassCategory } from "../models/classCategory.model";
import { Student } from "../models/student.model";
import { TimetableSlot } from "../models/subject.model";
import { SchoolCalendar } from "../models/workforce.model";
import { ProcessedResult } from "../models/exam.model";
import { AuditLog } from "../models/auditLog.model";
import { calculateAssessment } from "../services/assessmentMath";
import {
  marksheetPdf,
  bulkMarksheetPdf,
} from "../services/marksheetPdf.service";
import { z } from "zod";
import {
  examTimetable,
  saveExamTimetable,
  saveExamTimetableBatch,
  examTimetableReadiness,
} from "../services/examTimetable.service";
import { sendSuccess } from "../utils/response.util";
import { Router } from "express";
import { ExamController } from "../controllers/exam.controller";
import { authenticate } from "../middlewares/auth.middleware";
import { enforceSchoolTenant } from "../middlewares/tenant.middleware";
import {
  requireUserType,
  requirePermission,
} from "../middlewares/rbac.middleware";
import { UserType } from "../constants/roles.constant";
import { validate } from "../middlewares/validate.middleware";
import {
  ExamScheduleSchema,
  GradingScaleSchema,
  MarksEntrySchema,
  ProcessResultsSchema,
  PublishResultsSchema,
  CertificateSchema,
} from "../validators/domain.validator";

const router = Router();
router.get("/certificates/verify/:token",rateLimit({windowMs:60000,limit:30,standardHeaders:true,legacyHeaders:false}),async(req,res,next)=>{try{const token=z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.token);const r:any=await CertificateRecord.findOne({verificationId:token}).select("certificateNumber type status issueDate").lean();res.set("Cache-Control","no-store");if(!r)return res.status(404).json({success:false,message:"Certificate verification not found."});return sendSuccess(res,{certificateNumber:r.certificateNumber,type:r.type,status:r.status||"ISSUED",issueDate:r.issueDate});}catch(e){next(e)}});
router.get("/admit-cards/verify/:token",rateLimit({windowMs:60000,limit:30,standardHeaders:true,legacyHeaders:false}),async(req,res,next)=>{try{const token=z.string().regex(/^[a-f0-9]{64}$/).parse(req.params.token);res.set("Cache-Control","no-store");return sendSuccess(res,await verifyPublicAdmitCard(token));}catch(e){next(e)}});

// Protect all exam routes with authentication and strict tenant enforcement
router.use(authenticate, enforceSchoolTenant);

// Restricted to EXAM_STAFF, TEACHER, SCHOOL_ADMIN, and SUPER_ADMIN
const allowedRoles = [
  UserType.EXAM_STAFF,
  UserType.SCHOOL_ADMIN,
  UserType.SUPER_ADMIN,
];

// Dashboard Metrics
router.get(
  "/dashboard",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getDashboard,
);

// Exam Schedules
router.get(
  "/schedules",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getExams,
);
router.post(
  "/schedules",
  requireUserType(
    UserType.EXAM_STAFF,
    UserType.SCHOOL_ADMIN,
    UserType.SUPER_ADMIN,
  ),
  requirePermission("exams.manage"),
  validate(ExamScheduleSchema),
  ExamController.createExam,
);
router.get("/definitions", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try {
    const query = z.object({ academicSessionId: z.string().regex(/^[a-f\d]{24}$/i) }).strict().parse(req.query);
    const definitions = await ExamDefinition.find({ schoolId: req.user!.schoolId, academicSessionId: query.academicSessionId }).sort({ displayOrder: 1, _id: 1 }).lean();
    return sendSuccess(res, definitions);
  } catch (error) { next(error); }
});
router.post("/definitions", requireUserType(UserType.SCHOOL_ADMIN, UserType.EXAM_STAFF), requirePermission("exams.manage"), async (req, res, next) => {
  try {
    const input = z.object({ academicSessionId: z.string().regex(/^[a-f\d]{24}$/i), name: z.string().trim().min(1).max(100), shortName: z.string().trim().min(1).max(30), displayOrder: z.number().int().min(0).max(1000), type: z.string().trim().max(60).optional(), defaultMaxMarks: z.number().positive().max(10000).optional() }).strict().parse(req.body);
    if (!(await AcademicSession.exists({ _id: input.academicSessionId, schoolId: req.user!.schoolId }))) throw { statusCode: 404, message: "Academic session not found in this school." };
    const definition = await ExamDefinition.create({ ...input, schoolId: req.user!.schoolId, status: "ACTIVE" });
    await AuditLog.create({ schoolId: req.user!.schoolId, actorUserId: req.user!.userId, actorEmail: req.user!.email, actorRole: req.user!.userType, action: "EXAM_DEFINITION_CREATED", resource: "ExamDefinition", entityId: String(definition._id), details: JSON.stringify(input) });
    return sendSuccess(res, definition, "Examination added to this session's settings.", 201);
  } catch (error) { next(error); }
});
router.patch("/definitions/:definitionId", requireUserType(UserType.SCHOOL_ADMIN, UserType.EXAM_STAFF), requirePermission("exams.manage"), async (req, res, next) => {
  try {
    const definitionId = z.string().regex(/^[a-f\d]{24}$/i).parse(req.params.definitionId);
    const input = z.object({ name: z.string().trim().min(1).max(100).optional(), shortName: z.string().trim().min(1).max(30).optional(), displayOrder: z.number().int().min(0).max(1000).optional(), type: z.string().trim().max(60).optional(), defaultMaxMarks: z.number().positive().max(10000).nullable().optional(), status: z.enum(["ACTIVE", "INACTIVE"]).optional() }).strict().refine((value) => Object.keys(value).length > 0).parse(req.body);
    const definition = await ExamDefinition.findOneAndUpdate({ _id: definitionId, schoolId: req.user!.schoolId }, { $set: input }, { new: true, runValidators: true });
    if (!definition) throw { statusCode: 404, message: "Examination definition not found." };
    await AuditLog.create({ schoolId: req.user!.schoolId, actorUserId: req.user!.userId, actorEmail: req.user!.email, actorRole: req.user!.userType, action: "EXAM_DEFINITION_UPDATED", resource: "ExamDefinition", entityId: String(definition._id), details: JSON.stringify(input) });
    return sendSuccess(res, definition);
  } catch (error) { next(error); }
});

// Lookups for Dropdowns & Candidate Management
router.get(
  "/classes",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getClasses,
);
router.get("/classes/categories", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try { return sendSuccess(res, await ClassCategory.find({ schoolId: req.user!.schoolId }).sort({ displayOrder: 1, name: 1 }).lean()); }
  catch (error) { next(error); }
});
router.get(
  "/sections",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getSections,
);
router.get(
  "/subjects",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getSubjects,
);
router.get(
  "/sessions",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getSessions,
);
router.get(
  "/students",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getStudents,
);

router.get(
  "/teachers",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  async (req, res, next) => {
    try {
      return sendSuccess(
        res,
        await User.find({
          schoolId: req.user!.schoolId,
          userType: "TEACHER",
          status: "ACTIVE",
        })
          .select("name")
          .sort({ name: 1 })
          .lean(),
      );
    } catch (e) {
      next(e);
    }
  },
);
// Configurable Grading Scale
router.get(
  "/grading-scale",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  ExamController.getGradingScale,
);
router.put(
  "/grading-scale",
  requireUserType(
    UserType.EXAM_STAFF,
    UserType.SCHOOL_ADMIN,
    UserType.SUPER_ADMIN,
  ),
  requirePermission("exams.manage"),
  validate(GradingScaleSchema),
  ExamController.updateGradingScale,
);

// Marks Entry & Lookup
router.get(
  "/marks",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  ExamController.getMarks,
);
router.post(
  "/marks",
  requireUserType(...allowedRoles),
  requirePermission("results.enter"),
  validate(MarksEntrySchema),
  ExamController.saveMarksEntry,
);

// Result Processing & Publishing
router.get(
  "/results",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  ExamController.getResults,
);
router.post(
  "/process",
  requireUserType(
    UserType.EXAM_STAFF,
    UserType.SCHOOL_ADMIN,
    UserType.SUPER_ADMIN,
  ),
  requirePermission("exams.manage"),
  validate(ProcessResultsSchema),
  ExamController.processResults,
);
router.post(
  "/publish",
  requireUserType(
    UserType.EXAM_STAFF,
    UserType.SCHOOL_ADMIN,
    UserType.SUPER_ADMIN,
  ),
  requirePermission("results.publish"),
  validate(PublishResultsSchema),
  ExamController.publishResults,
);

// Reports & Analytics
router.get(
  "/reports/tabulation",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  ExamController.getTabulationSheet,
);
router.get(
  "/reports/analytics",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  ExamController.getAnalytics,
);

// Certificates
router.get("/certificates/print-class",requireUserType(...allowedRoles),requirePermission("results.view"),async(req,res,next)=>{try{const q=z.object({classId:certificateId,type:z.enum(["BONAFIDE","CHARACTER","LEAVING","TRANSFER","RESULT"]),sectionId:certificateId.optional()}).strict().parse(req.query);const students=await Student.find({schoolId:req.user!.schoolId,classId:q.classId,status:{$ne:"ARCHIVED"},...(q.sectionId?{sectionId:q.sectionId}:{})}).select("_id").limit(501).lean();if(students.length>500)throw {statusCode:400,message:"Choose a section with up to 500 students."};const records=await CertificateRecord.find({schoolId:req.user!.schoolId,studentId:{$in:students.map(s=>s._id)},type:q.type,status:{$ne:"REVOKED"}}).select("studentId certificateNumber").sort({issueDate:-1,_id:-1}).lean();const latest=new Map();for(const r of records)if(!latest.has(String(r.studentId)))latest.set(String(r.studentId),r);return sendSuccess(res,{records:[...latest.values()],students:students.length,missing:students.length-latest.size});}catch(e){next(e)}});
router.get("/certificates/:id/pdf",requireUserType(...allowedRoles),requirePermission("results.view"),async(req,res,next)=>{try{const c:any=await certificateDetail(req.user!.schoolId!,certificateId.parse(req.params.id));if(c.status==="REVOKED")throw {statusCode:409,message:"Revoked certificates cannot be downloaded as valid documents. View the marked original snapshot instead."};const {documentData,hydrateDocumentPhoto}=await import("../services/schoolDocument.service");const category=({BONAFIDE:"bonafide",CHARACTER:"character",LEAVING:"leaving",TRANSFER:"transfer",RESULT:"report-card"} as any)[c.type];const data=await hydrateDocumentPhoto(await documentData(req.user!,{type:category,certificateId:String(c._id),studentId:String(c.studentId)}));const bytes=await (await import("../services/certificatePdf.service")).certificatePdf(data);res.set("Cache-Control","private, no-store");return sendSuccess(res,{file:bytes.toString("base64"),filename:c.certificateNumber+".pdf",mime:"application/pdf"});}catch(e){next(e)}});
router.get("/certificates/:id/details",requireUserType(...allowedRoles),requirePermission("results.view"),async(req,res,next)=>{try{return sendSuccess(res,await certificateDetail(req.user!.schoolId!,certificateId.parse(req.params.id)));}catch(e){next(e)}});
router.post("/certificates/:id/revoke",requireUserType(...allowedRoles),requirePermission("results.publish"),async(req,res,next)=>{try{const body=z.object({reason:z.string().trim().min(3).max(1000)}).strict().parse(req.body);return sendSuccess(res,await revokeCertificate(req.user,certificateId.parse(req.params.id),body.reason),"Certificate revoked. Original record preserved.");}catch(e){next(e)}});
router.post("/certificates/:id/reissue",requireUserType(...allowedRoles),requirePermission("results.publish"),async(req,res,next)=>{try{const body=z.object({reason:z.string().trim().min(3).max(1000),requestId:z.string().uuid(),issueDate:z.string().date().optional(),examId:certificateId.optional(),conductRemarks:z.string().max(1000).optional()}).strict().parse(req.body);return sendSuccess(res,await reissueCertificate(req.user,certificateId.parse(req.params.id),body),"Replacement issued; original record preserved.",201);}catch(e){next(e)}});
router.get(
  "/certificates",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  ExamController.getCertificates,
);
router.post(
  "/certificates",
  requireUserType(
    UserType.EXAM_STAFF,
    UserType.SCHOOL_ADMIN,
    UserType.SUPER_ADMIN,
  ),
  requirePermission("results.publish"),
  validate(CertificateSchema),
  ExamController.issueCertificate,
);

router.post(
  "/certificates/bulk-issue",
  requireUserType(...allowedRoles),
  requirePermission("results.publish"),
  async (req, res, next) => {
    try {
      const input = z
        .object({
          classId: z.string().regex(/^[a-f0-9]{24}$/i),
          studentIds: z
            .array(z.string().regex(/^[a-f0-9]{24}$/i))
            .min(1)
            .max(500)
            .refine((v) => new Set(v).size === v.length)
            .optional(),
          type: z.enum([
            "BONAFIDE",
            "CHARACTER",
            "LEAVING",
            "TRANSFER",
            "RESULT",
          ]),
          reason: z.string().trim().max(1000).optional(),
          conductRemarks: z.string().trim().max(1000).optional(),
          requestId: z.string().uuid(),
          onlyIfMissing: z.boolean().optional(),
          issueDate:z.string().date().optional(),
          examId:certificateId.optional(),
        })
        .strict()
        .parse(req.body);
      const certificates = await ExamService.issueClassCertificates(
        req.user!.schoolId!,
        input,
        req.user!.email || "Exam Officer",
      );
      res.set("Cache-Control", "private, no-store");
      return sendSuccess(
        res,
        { certificates, count: certificates.length },
        "Certificates issued successfully.",
        201,
      );
    } catch (error) {
      next(error);
    }
  },
);

const objectId = z.string().regex(/^[a-f0-9]{24}$/i),
  clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const timetableReportQuery = z.object({ examId: objectId, classId: objectId.optional(), sectionId: objectId.optional(), subjectId: objectId.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
router.get("/timetable/report", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try { const filters = timetableReportQuery.parse(req.query); return sendSuccess(res, await examTimetableReport(req.user!.schoolId!, filters)); } catch (error) { next(error); }
});
router.get("/timetable/report/pdf", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try { const filters = timetableReportQuery.parse(req.query); const result = await examTimetableReportPdf(req.user!.schoolId!, filters); return sendSuccess(res, { file: result.file.toString("base64"), filename: result.filename }); } catch (error) { next(error); }
});
router.get(
  "/timetable",
  requireUserType(...allowedRoles),
  requirePermission("exams.view"),
  async (req, res, next) => {
    try {
      return sendSuccess(
        res,
        await examTimetable(
          req.user!.schoolId!,
          req.query.examId ? objectId.parse(req.query.examId) : undefined,
        ),
      );
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/timetable",
  requireUserType(...allowedRoles),
  requirePermission("exams.manage"),
  async (req, res, next) => {
    try {
      const input = z
        .object({
          examId: objectId,
          classId: objectId,
          sectionId: objectId,
          subjectId: objectId,
          supervisorId: objectId.optional(),
          date,
          startTime: clock,
          endTime: clock,
          room: z.string().trim().max(80).optional(),
        })
        .strict()
        .refine(
          (s) => s.endTime > s.startTime,
          "End time must be after start time.",
        )
        .parse(req.body);
      return sendSuccess(
        res,
        await saveExamTimetable(req.user!.schoolId!, input),
        "Exam timetable saved.",
      );
    } catch (e) {
      next(e);
    }
  },
);
const admitCardIds = z.array(objectId).min(1).max(1000);
router.post("/admit-cards/template-preview",requireUserType(UserType.SCHOOL_ADMIN,UserType.EXAM_STAFF),requirePermission("settings.view"),async(req,res,next)=>{
 try{
  const style=z.object({family:z.enum(["modern","classic","institutional"]),color:z.string().regex(/^#[a-f0-9]{6}$/i),font:z.enum(["sans","serif"]),admitCardLayout:z.enum(["ONE_PER_PAGE","TWO_PER_PAGE","COMPACT"]).optional(),examInstructions:z.string().max(500).optional(),showQrCode:z.boolean().optional(),showPhoto:z.boolean().optional(),showSignatures:z.boolean().optional(),margin:z.number().min(8).max(24).optional(),spacing:z.enum(["compact","comfortable"]).optional(),photoWidth:z.number().optional(),photoHeight:z.number().optional(),signatureWidth:z.number().optional(),signatureHeight:z.number().optional(),stampSize:z.number().optional(),pageSize:z.enum(["A4","A5","Letter"]).optional(),orientation:z.enum(["portrait","landscape"]).optional(),admitCardTemplate:z.string().optional()}).passthrough().parse(req.body?.style);
  const school=await SchoolService.getSchoolProfile(req.user!.schoolId!);
  const snapshot={school:{name:school.name,address:school.address,phone:school.phone,email:school.email,logoUrl:school.logoUrl,...school.documentSettings?.branding},student:{name:"Sample Student",fatherName:"Sample Guardian",className:"Class 8",sectionName:"A",rollNumber:"008",admissionNumber:"SAMPLE-008"},exam:{name:"Sample Examination",center:"Main Campus"},session:"Sample Session",timetable:[{date:"2026-12-01",day:"Tuesday",subject:"Mathematics",startTime:"09:00",endTime:"12:00",duration:"3 hours",room:"A1"}],template:style,instructions:style.examInstructions};
  const file=await examAdmitCardsPdf([{referenceNumber:"SAMPLE-008",snapshot}]);
  return sendSuccess(res,{file:file.toString("base64"),filename:"admit-card-template-preview.pdf"});
 }catch(error){next(error);}
});
router.post("/timetable/batch",requireUserType(UserType.EXAM_STAFF,UserType.SCHOOL_ADMIN,UserType.SUPER_ADMIN),requirePermission("exams.manage"),async(req,res,next)=>{
 try{
  const paper=z.object({subjectId:objectId,date,startTime:clock,endTime:clock,room:z.string().trim().max(80).optional(),supervisorId:objectId.optional()}).strict();
  const input=z.object({examId:objectId,classId:objectId,sectionIds:z.array(objectId).min(1).max(100),papers:z.array(paper).min(1).max(100),replaceExisting:z.boolean().optional()}).strict().parse(req.body);
  return sendSuccess(res,await saveExamTimetableBatch(req.user!.schoolId!,input),"Examination papers saved.");
 }catch(error){next(error);}
});
router.post("/schedules/:examId/finalize", requireUserType(UserType.EXAM_STAFF, UserType.SCHOOL_ADMIN, UserType.SUPER_ADMIN), requirePermission("exams.manage"), async (req, res, next) => {
  try { const params = z.object({ examId: objectId }).parse(req.params); return sendSuccess(res, await ExamService.finalizeExamSchedule(req.user!.schoolId!, params.examId, req.user!.email), "Examination schedule finalized."); }
  catch (error) { next(error); }
});
router.get("/schedules/:examId/readiness",requireUserType(...allowedRoles),requirePermission("exams.view"),async(req,res,next)=>{
 try{const examId=objectId.parse(req.params.examId);return sendSuccess(res,await examTimetableReadiness(req.user!.schoolId!,examId));}catch(error){next(error);}
});
router.get("/timetable/slots", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try {
    const query = z.object({ classId: objectId, sectionId: objectId, academicSessionId: objectId.optional(), from: z.string().date(), to: z.string().date() }).strict().refine((value) => value.to >= value.from, { path: ["to"], message: "End date must follow start date." }).parse(req.query);
    const [slots, calendar] = await Promise.all([
      TimetableSlot.find({ schoolId: req.user!.schoolId, classId: query.classId, $and: [{ $or: [{ sectionId: query.sectionId }, { sectionId: { $exists: false } }] }, ...(query.academicSessionId ? [{ $or: [{ academicSessionId: query.academicSessionId }, { academicSessionId: { $exists: false } }] }] : [])] }).populate({ path: "subjectId", select: "name", match: { schoolId: req.user!.schoolId } }).select("dayOfWeek periodNumber startTime endTime subjectId subjectName").sort({ dayOfWeek: 1, periodNumber: 1 }).lean(),
      SchoolCalendar.find({ schoolId: req.user!.schoolId, date: { $gte: query.from, $lte: query.to } }).select("date kind title").lean(),
    ]);
    return sendSuccess(res, { slots, calendar }, "Existing class and subject timetable loaded; the source timetable was not changed.");
  } catch (error) { next(error); }
});
router.get("/admit-cards/:examId", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try {
    const params = z.object({ examId: objectId }).parse(req.params);
      const query = z.object({ categoryId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), search: z.string().max(100).optional(), status: z.enum(["DRAFT", "PUBLISHED", "INELIGIBLE"]).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(200).optional() }).parse(req.query);
    return sendSuccess(res, await admitCardDashboard(req.user!.schoolId!, params.examId, query));
  } catch (error) { next(error); }
});
router.get("/admit-cards/:examId/job", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try { const params = z.object({ examId: objectId }).parse(req.params); const job = await admitCardJob(req.user!.schoolId!, params.examId); return sendSuccess(res, job); }
  catch (error) { next(error); }
});
router.post("/admit-cards/:examId/generate", requireUserType(UserType.EXAM_STAFF, UserType.SCHOOL_ADMIN, UserType.SUPER_ADMIN), requirePermission("exams.manage"), async (req, res, next) => {
  try { const params = z.object({ examId: objectId }).parse(req.params); const job = await enqueueAdmitCardGeneration(req.user!.schoolId!, params.examId); return sendSuccess(res, job, "Admit card generation queued.", 202); }
  catch (error) { next(error); }
});
router.post("/admit-cards/:examId/publish", requireUserType(UserType.EXAM_STAFF, UserType.SCHOOL_ADMIN, UserType.SUPER_ADMIN), requirePermission("results.publish"), async (req, res, next) => {
  try { const params = z.object({ examId: objectId }).parse(req.params); const body = z.object({ cardIds: admitCardIds }).strict().parse(req.body); return sendSuccess(res, await publishAdmitCards(req.user!.schoolId!, params.examId, body.cardIds, req.user!.userId)); }
  catch (error) { next(error); }
});
router.post("/admit-cards/:examId/regenerate", requireUserType(UserType.EXAM_STAFF, UserType.SCHOOL_ADMIN, UserType.SUPER_ADMIN), requirePermission("exams.manage"), async (req, res, next) => {
  try { const params = z.object({ examId: objectId }).parse(req.params); const body = z.object({ cardIds: admitCardIds }).strict().parse(req.body); return sendSuccess(res, await regenerateAdmitCards(req.user!.schoolId!, params.examId, body.cardIds, req.user!.userId), "Selected admit cards processed; review any failures."); }
  catch (error) { next(error); }
});
router.get("/admit-cards/:examId/pdf", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try {
    const params = z.object({ examId: objectId }).parse(req.params);
    const query = z.object({ cardIds: z.string().max(25000).optional(), categoryId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), status: z.enum(["DRAFT", "PUBLISHED", "INELIGIBLE"]).optional(), search: z.string().max(100).optional(), print: z.enum(["1"]).optional() }).parse(req.query);
    const cardIds = query.cardIds ? admitCardIds.parse(query.cardIds.split(",")) : undefined;
    const result = await getAdminAdmitCardPdf(req.user!.schoolId!, params.examId, { cardIds, categoryId: query.categoryId, classId: query.classId, sectionId: query.sectionId, status: query.status, search: query.search });
    return sendSuccess(res, { file: result.file.toString("base64"), filename: result.filename });
  } catch (error) { next(error); }
});
router.post("/admit-cards/:examId/pdf", requireUserType(...allowedRoles), requirePermission("exams.view"), async (req, res, next) => {
  try {
    const params = z.object({ examId: objectId }).parse(req.params);
    const body = z.object({ cardIds: z.array(objectId).min(1).max(5000).optional(), categoryId: objectId.optional(), classId: objectId.optional(), sectionId: objectId.optional(), status: z.enum(["DRAFT", "PUBLISHED", "INELIGIBLE"]).optional(), search: z.string().max(100).optional() }).strict().parse(req.body || {});
    const result = await getAdminAdmitCardPdf(req.user!.schoolId!, params.examId, body);
    return sendSuccess(res, { file: result.file.toString("base64"), filename: result.filename });
  } catch (error) { next(error); }
});
const sheetQuery = z
  .object({
    academicSessionId: objectId.optional(),
    classId: objectId.optional(),
    examId: objectId.optional(),
    view: z.enum(["ANNUAL", "EXAM"]).optional(),
    expectedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict();
router.get("/marksheets/print-settings", requireUserType(...allowedRoles), requirePermission("results.view"), async (req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    return sendSuccess(res, await readMarksheetPrintSettings(req.user!));
  } catch (error) { next(error); }
});
router.post("/marksheets/preprinted-pdf", requireUserType(...allowedRoles), requirePermission("results.view"), async (req, res, next) => {
  try {
    const user = req.user!;
    if (!user.branchId) throw { statusCode: 400, message: "Select a branch before printing." };
    const { studentIds, query } = z.object({
      studentIds: z.array(objectId).min(1).max(500).refine(ids => new Set(ids).size === ids.length),
      query: sheetQuery.extend({ view: z.enum(["EXAM", "ANNUAL"]) }),
    }).strict().parse(req.body);
    if (query.view === "EXAM" && !query.examId) throw { statusCode: 400, message: "Select an examination." };
    const settings = await readMarksheetPrintSettings(user);
    const sheets = [];
    for (const id of studentIds) {
      const sheet = await annualMarksheet(user.schoolId!, id, true, { ...query, stationery: true });
      if (!sheet.stationeryDetails?.publishedCount)
        throw { statusCode: 422, message: "Every selected student needs a published result for this examination or annual assessment." };
      sheets.push(sheet);
    }
    res.set("Cache-Control", "private, no-store");
    return res.type("application/pdf").send(await preprintedMarksheetPdf(settings, sheets));
  } catch (error) { next(error); }
});
router.get(
  "/marksheet-candidates",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      const input = z
          .object({
            academicSessionId: objectId,
            classId: objectId,
            sectionId: objectId.optional(),
            search: z.string().max(100).default(""),
            after: objectId.optional(),
          })
          .strict()
          .parse(req.query),
        schoolId = req.user!.schoolId;
      if (
        !(await AcademicSession.exists({
          _id: input.academicSessionId,
          schoolId,
        })) ||
        !(await ClassModel.exists({ _id: input.classId, schoolId }))
      )
        throw {
          statusCode: 400,
          message: "Choose an authorized class and academic session.",
        };
      if (
        input.sectionId &&
        !(await SectionModel.exists({
          _id: input.sectionId,
          classId: input.classId,
          schoolId,
        }))
      )
        throw {
          statusCode: 400,
          message: "Section does not belong to the selected class.",
        };
      const exams = await ExamSchedule.find({
        schoolId,
        academicSessionId: input.academicSessionId,
      })
        .select("_id")
        .limit(1000)
        .lean();
      const past = await ProcessedResult.find({
        schoolId,
        classId: input.classId,
        examId: { $in: exams.map((e) => e._id) },
      })
        .select("studentId")
        .limit(5001)
        .lean();
      if (past.length > 5000)
        throw {
          statusCode: 413,
          message: "Narrow the class/session selection.",
        };
      const escaped = input.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        students = await Student.find({
          schoolId,
          ...(input.after ? { _id: { $gt: input.after } } : {}),
          $and: [
            {
              $or: [
                {
                  classId: input.classId,
                  academicSessionId: input.academicSessionId,
                },
                { _id: { $in: past.map((r) => r.studentId) } },
              ],
            },
            ...(escaped
              ? [
                  {
                    $or: ["name", "studentId", "rollNumber"].map((f) => ({
                      [f]: { $regex: escaped, $options: "i" },
                    })),
                  },
                ]
              : []),
          ],
          ...(input.sectionId ? { sectionId: input.sectionId } : {}),
        })
          .select("name studentId rollNumber sectionName")
          .sort({ _id: 1 })
          .limit(51)
          .lean();
      return sendSuccess(res, {
        students: students.slice(0, 50),
        hasMore: students.length > 50,
        next: students.length > 50 ? String(students[49]._id) : null,
      });
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/marksheets/bulk-preview",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      const q = z
        .object({
          studentIds: z
            .array(objectId)
            .min(1)
            .max(20)
            .refine((v) => new Set(v).size === v.length),
          query: sheetQuery,
        })
        .strict()
        .parse(req.body);
      const documents = [];
      for (const id of q.studentIds)
        documents.push(
          await annualMarksheet(req.user!.schoolId!, id, false, q.query),
        );
      res.set("Cache-Control", "private, no-store");
      return sendSuccess(res, { documents });
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/marksheets/bulk-pdf",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      const q = z
        .object({
          studentIds: z
            .array(objectId)
            .min(1)
            .max(500)
            .refine((v) => new Set(v).size === v.length),
          query: sheetQuery,
          sourceHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)).optional(),
        })
        .strict()
        .parse(req.body);
      const documents = [];
      for (const id of q.studentIds) {
        const data = await annualMarksheet(
          req.user!.schoolId!,
          id,
          false,
          q.query,
        );
        if (q.sourceHashes?.[id] && q.sourceHashes[id] !== data.sourceHash)
          throw {
            statusCode: 409,
            message:
              "Results changed. Prepare class marksheets again before exporting.",
          };
        documents.push(data);
      }
      const pdf = await bulkMarksheetPdf(documents);
      res.set("Cache-Control", "private, no-store");
      res.type("application/pdf");
      res.set(
        "Content-Disposition",
        'attachment; filename="class-marksheets.pdf"',
      );
      return res.send(pdf);
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/marksheet/:studentId",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      return sendSuccess(
        res,
        await annualMarksheet(
          req.user!.schoolId!,
          objectId.parse(req.params.studentId),
          false,
          sheetQuery.parse(req.query),
        ),
      );
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/marksheet/:studentId/pdf",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      const studentId = objectId.parse(req.params.studentId),
        query = sheetQuery.parse(req.query),
        data = await annualMarksheet(
          req.user!.schoolId!,
          studentId,
          false,
          query,
        );
      if (query.expectedHash && query.expectedHash !== data.sourceHash)
        throw {
          statusCode: 409,
          message:
            "Marks, grading or assessment policy changed. Reload the preview before downloading.",
        };
      res.set({
        "Cache-Control": "private, no-store",
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="marksheet_${studentId}_${new Date().toISOString().slice(0, 10)}.pdf"`,
      });
      return res.send(await marksheetPdf(data));
    } catch (e) {
      next(e);
    }
  },
);
router.get(
  "/assessment-policy",
  requireUserType(...allowedRoles),
  requirePermission("results.view"),
  async (req, res, next) => {
    try {
      const input = z
        .object({ academicSessionId: objectId, classId: objectId })
        .strict()
        .parse(req.query);
      return sendSuccess(
        res,
        await AssessmentPolicy.findOne({
          schoolId: req.user!.schoolId,
          ...input,
        }).lean(),
      );
    } catch (e) {
      next(e);
    }
  },
);
router.put(
  "/assessment-policy",
  requireUserType(UserType.SCHOOL_ADMIN, UserType.EXAM_STAFF),
  requirePermission("exams.manage"),
  async (req, res, next) => {
    try {
      const input = z
          .object({
            academicSessionId: objectId,
            classId: objectId,
            method: z.enum(["WEIGHTED", "CUMULATIVE", "AVERAGE", "FINAL_ONLY"]),
            components: z
              .array(
                z
                  .object({
                    examId: objectId,
                    weight: z.number().positive().max(100).optional(),
                  })
                  .strict(),
              )
              .min(1)
              .max(12),
            absence: z.enum(["ZERO_FAIL", "INCOMPLETE"]),
            passingMode: z.enum(["OVERALL", "SUBJECTS", "BOTH"]).default("SUBJECTS"),
            passingPercentage: z.number().min(0).max(100).default(33),
            revision: z.number().int().min(0),
          })
          .strict()
          .parse(req.body),
        schoolId = req.user!.schoolId!;
      if (
        !(await AcademicSession.exists({
          _id: input.academicSessionId,
          schoolId,
        })) ||
        !(await ClassModel.exists({ _id: input.classId, schoolId }))
      )
        throw {
          statusCode: 404,
          message: "Class or academic session not found.",
        };
      const exams = await ExamSchedule.find({
        schoolId,
        academicSessionId: input.academicSessionId,
        _id: { $in: input.components.map((c) => c.examId) },
        classes: {
          $in: [
            input.classId,
            (
              (await ClassModel.findById(input.classId)
                .select("name")
                .lean()) as any
            )?.name,
          ],
        },
      }).lean();
      if (
        exams.length !== input.components.length
      )
        throw {
          statusCode: 400,
          message: "Select distinct examinations from this class and session.",
        };
      calculateAssessment({ ...input, requireAllSubjects: true }, [], [], []);
      const old: any = await AssessmentPolicy.findOne({
        schoolId,
        academicSessionId: input.academicSessionId,
        classId: input.classId,
      });
      if ((old?.revision || 0) !== input.revision)
        throw {
          statusCode: 409,
          message: "Assessment policy changed. Reload before saving.",
        };
      const { revision, ...values } = input;
      const update: any = {
        $set: {
          ...values,
          updatedBy: req.user!.userId,
          requireAllSubjects: true,
          passingMode: input.passingMode,
          passingPercentage: input.passingPercentage,
        },
        $inc: { revision: 1 },
      };
      if (old) update.$push = { history: { $each: [{ revision: old.revision, method: old.method, components: old.components, absence: old.absence, passingMode: old.passingMode || "SUBJECTS", passingPercentage: old.passingPercentage ?? 33, capturedAt: new Date(), changedBy: req.user!.userId }], $slice: -50 } };
      const policy = await AssessmentPolicy.findOneAndUpdate(
        {
          schoolId,
          academicSessionId: input.academicSessionId,
          classId: input.classId,
          ...(old ? { revision } : {}),
        },
        update,
        { upsert: !old, new: true, runValidators: true },
      );
      if (!policy)
        throw {
          statusCode: 409,
          message: "Assessment policy changed. Reload before saving.",
        };
      await AuditLog.create({
        schoolId,
        actorUserId: req.user!.userId,
        actorEmail: req.user!.email,
        actorRole: req.user!.userType,
        action: "ASSESSMENT_POLICY_UPDATED",
        resource: "AssessmentPolicy",
        entityId: String(policy._id),
        details: JSON.stringify({
          method: input.method,
          revision: policy.revision,
          examIds: input.components.map((c) => c.examId),
          components: input.components,
          absence: input.absence,
          passingMode: input.passingMode,
          passingPercentage: input.passingPercentage,
        }),
      });
      return sendSuccess(
        res,
        policy,
        "Assessment policy saved. Historical examination marks were preserved.",
      );
    } catch (e) {
      next(e);
    }
  },
);
export default router;
