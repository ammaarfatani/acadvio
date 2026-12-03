import { z } from "zod";
import { FEE_BILLING_FREQUENCIES } from "../../lib/fee-frequency";

const text = (label: string, min = 1) =>
  z
    .string()
    .trim()
    .min(
      min,
      `${label} must be at least ${min} character${min === 1 ? "" : "s"}.`,
    );
const amount = z.coerce
  .number()
  .finite("Enter a valid number.")
  .nonnegative("Amount cannot be negative.");
const positive = z.coerce
  .number()
  .finite("Enter a valid number.")
  .positive("Enter an amount greater than zero.");
const date = z.coerce.date({ error: "Enter a valid date." });
const id = z.string().regex(/^[a-f\d]{24}$/i, "Select a valid record.");

export const StudentCreateSchema = z.object({
  nameUrdu: z.string().trim().max(2000).optional(),
  nationality: z.string().trim().max(2000).optional(),
  religion: z.string().trim().max(2000).optional(),
  bloodGroup: z.string().trim().max(2000).optional(),
  placeOfBirth: z.string().trim().max(2000).optional(),
  previousSchool: z.string().trim().max(2000).optional(),
  previousClass: z.string().trim().max(2000).optional(),
  permanentAddress: z.string().trim().max(2000).optional(),
  billingAddress: z.string().trim().max(2000).optional(),
  motherOccupation: z.string().trim().max(2000).optional(),
  medicalInformation: z.string().trim().max(2000).optional(),
  allergies: z.string().trim().max(2000).optional(),
  supportRequirements: z.string().trim().max(2000).optional(),
  name: text("Student name", 2),
  dob: date,
  gender: z.enum(["Male", "Female", "Other"]),
  classId: id,
  className: text("Class"),
  rollNumber: z.string().optional(),
  admissionNumber: z.string().optional(),
  studentId: z.string().optional(),
  sectionId: id,
  sectionName: z.string().optional(),
  admissionDate: date.optional(),
  academicSessionId: id,
  academicSessionName: z.string().optional(),
  address: text("Address", 5),
  phone: z.string().optional(),
  feeEffectiveDate: date.optional(),
  feeChangeReason: z.string().trim().max(500).optional(),
  feeStructureId: id.optional(),
  feeStructureTitle: z.string().trim().optional(),
  scholarship: z.object({ percentage: z.coerce.number().min(0).max(100), eligibleComponents: z.array(z.enum(["tuitionFee", "admissionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"])).min(1).optional(), reason: z.string().trim().max(500).optional(), remarks: z.string().trim().max(2000).optional(), effectiveDate: date.optional() }).optional(),
  concessionType: z.enum(["FIXED", "PERCENTAGE"]).optional(),
  concessionValue: z.coerce.number().min(0).optional(),
  concessionReason: z.string().trim().optional(),
  photoUrl: z.string().optional(),
  bFormNumber: z.string().trim().max(32).optional(),
  photoData: z.string().max(7000000).nullable().optional(),
  parentInfo: z.object({
    fatherName: text("Father name"),
    fatherPhone: text("Father phone"),
    fatherCnic: z.string().optional(),
    fatherOccupation: z.string().optional(),
    motherName: z.string().optional(),
    motherPhone: z.string().optional(),
    guardianName: z.string().optional(),
    guardianPhone: z.string().optional(),
    guardianEmail: z
      .string()
      .email("Enter a valid guardian email.")
      .optional()
      .or(z.literal("")),
    guardianRelation: z.string().optional(),
  }),
  parentAccount: z.object({ password: z.string().min(8).max(128) }).optional(),
  emergencyContact: z.object({
    name: text("Emergency contact name"),
    phone: text("Emergency contact phone"),
    relation: text("Emergency contact relation"),
  }),
});

export const StudentUpdateSchema = StudentCreateSchema.partial()
  .extend({
    status: z
      .enum([
        "ACTIVE",
        "INACTIVE",
        "LEFT",
        "GRADUATED",
        "TRANSFERRED",
        "ARCHIVED",
      ])
      .optional(),
    lifecycleReason: z.string().trim().optional(),
    effectiveDate: date.optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one student field to update.",
  );
export const AdmissionCreateSchema = z.object({
  studentName: text("Student name", 2),
  guardianName: text("Guardian name", 2),
  guardianPhone: text("Guardian phone", 7),
  guardianEmail: z.string().email().optional().or(z.literal("")),
  previousSchool: z.string().trim().optional(),
  previousClass: z.string().trim().optional(),
  applyingClassId: id,
  academicSessionId: id,
  admissionSource: z.string().trim().optional(),
  followUpDate: date.optional(),
  notes: z.string().trim().optional(),
});
export const AdmissionUpdateSchema = z
  .object({
    status: z
      .enum([
        "NEW",
        "CONTACTED",
        "FOLLOW_UP",
        "APPLIED",
        "APPROVED",
        "REJECTED",
        "CANCELLED",
      ])
      .optional(),
    followUpDate: date.nullable().optional(),
    notes: z.string().trim().optional(),
    documentsStatus: z.enum(["PENDING", "PARTIAL", "COMPLETE"]).optional(),
  })
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one admission field to update.",
  );
export const AdmissionAdmitSchema = z.object({
  nameUrdu: z.string().trim().max(2000).optional(),
  nationality: z.string().trim().max(2000).optional(),
  religion: z.string().trim().max(2000).optional(),
  bloodGroup: z.string().trim().max(2000).optional(),
  placeOfBirth: z.string().trim().max(2000).optional(),
  previousSchool: z.string().trim().max(2000).optional(),
  previousClass: z.string().trim().max(2000).optional(),
  permanentAddress: z.string().trim().max(2000).optional(),
  billingAddress: z.string().trim().max(2000).optional(),
  motherOccupation: z.string().trim().max(2000).optional(),
  medicalInformation: z.string().trim().max(2000).optional(),
  allergies: z.string().trim().max(2000).optional(),
  supportRequirements: z.string().trim().max(2000).optional(),
  parentPassword: z.string().min(8).max(128).optional(),
  dob: date,
  gender: z.enum(["Male", "Female", "Other"]),
  sectionId: id,
  address: text("Address", 5),
  phone: z.string().optional(),
  feeEffectiveDate: date.optional(),
  feeChangeReason: z.string().trim().max(500).optional(),
  feeStructureId: id.optional(),
  feeStructureTitle: z.string().trim().optional(),
  scholarship: z.object({ percentage: z.coerce.number().min(0).max(100), eligibleComponents: z.array(z.enum(["tuitionFee", "admissionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"])).min(1).optional(), reason: z.string().trim().max(500).optional(), remarks: z.string().trim().max(2000).optional(), effectiveDate: date.optional() }).optional(),
  concessionType: z.enum(["FIXED", "PERCENTAGE"]).optional(),
  concessionValue: z.coerce.number().min(0).optional(),
  concessionReason: z.string().trim().optional(),
  photoUrl: z.string().optional(),
  bFormNumber: z.string().trim().max(32).optional(),
  photoData: z.string().max(7000000).nullable().optional(),
  fatherCnic: z.string().optional(),
  fatherOccupation: z.string().optional(),
  motherName: z.string().optional(),
  motherPhone: z.string().optional(),
  guardianEmail: z.string().email().optional().or(z.literal("")),
  guardianRelation: z.string().optional(),
  emergencyName: z.string().optional(),
  emergencyPhone: z.string().optional(),
  emergencyRelation: z.string().optional(),
});
export const ClassCategoryCreateSchema = z.object({
  name: text("Category name", 1),
  description: z.string().trim().max(1000).optional().default(""),
  displayOrder: z.coerce.number().int().min(0).optional().default(0),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional().default("ACTIVE"),
});

export const ClassCategoryUpdateSchema = z.object({
  name: text("Category name", 1).optional(),
  description: z.string().trim().max(1000).optional(),
  displayOrder: z.coerce.number().int().min(0).optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
});

export const ClassCreateSchema = z.object({
  name: text("Class name"),
  code: text("Class code"),
  numericLevel: z.coerce.number().int().positive().optional(),
  classTeacherId: z.string().optional(),
  classTeacherName: z.string().optional(),
  classCategoryId: z.string().optional().nullable(),
});

export const ClassUpdateSchema = z.object({
  name: text("Class name").optional(),
  code: text("Class code").optional(),
  numericLevel: z.coerce.number().int().positive().optional(),
  classTeacherId: z.string().optional().nullable(),
  classTeacherName: z.string().optional().nullable(),
  classCategoryId: z.string().optional().nullable(),
});

export const ClassBulkAssignCategorySchema = z.object({
  classIds: z.array(id).min(1, "Select at least one class to assign a category."),
  classCategoryId: id,
});
export const SectionCreateSchema = z.object({
  classId: id,
  className: text("Class name"),
  name: text("Section name"),
  roomNumber: z.string().optional(),
  capacity: z.coerce.number().int().positive().optional(),
});
export const SubjectCreateSchema = z
  .object({
    name: text("Subject name"),
    code: z.string().trim().optional(),
    type: z.enum(["Core", "Elective", "Practical"]).optional(),
    classId: id,
    className: text("Class name"),
    totalMarks: positive.optional(),
    passingMarks: amount.optional(),
    teacherId: id.optional(),
    teacherName: z.string().optional(),
    teachingAssignment: z.object({ academicSessionId: id, sectionId: id, teacherId: id }).optional(),
  })
  .refine(
    (value) =>
      value.passingMarks === undefined ||
      value.totalMarks === undefined ||
      value.passingMarks <= value.totalMarks,
    {
      message: "Passing marks cannot exceed total marks.",
      path: ["passingMarks"],
    },
  );

export const SubjectTeachingAssignmentSchema = z.object({
  academicSessionId: id,
  sectionId: id,
  teacherId: id,
  replaceTeacher: z.boolean().optional().default(false),
});

export const SubjectTeachingAssignmentDeleteSchema = z.object({
  academicSessionId: id,
  sectionId: id,
});

const attendanceRecord = z.object({
  studentId: id,
  studentName: z.string().optional(),
  rollNumber: z.string().optional(),
  status: z.enum(["PRESENT", "ABSENT", "LEAVE", "LATE"]),
  remarks: z.string().optional(),
});
export const StudentAttendanceSchema = z.object({
  date,
  classId: id,
  className: text("Class name"),
  sectionId: z.string().optional(),
  sectionName: z.string().optional(),
  records: z
    .array(attendanceRecord)
    .min(1, "Add at least one student attendance record."),
});
export const TeacherClassAttendanceSchema = z.object({
  date,
  classId: id,
  sectionId: z.string().optional(),
  records: z
    .array(attendanceRecord)
    .min(1, "Add at least one student attendance record."),
});
export const TeacherAttendanceSchema = z.object({
  date,
  records: z
    .array(
      z.object({
        teacherUserId: id,
        teacherName: text("Teacher name"),
        status: z.enum(["PRESENT", "ABSENT", "LEAVE", "LATE"]),
        arrivalTime: z.string().optional(),
        remarks: z.string().optional(),
      }),
    )
    .min(1, "Add at least one teacher attendance record."),
});

const feeAmounts = {
  admissionFee: amount.optional(),
  tuitionFee: amount.default(0),
  examFee: amount.optional(),
  transportFee: amount.optional(),
  libraryFee: amount.optional(),
  computerFee: amount.optional(),
  otherCharges: amount.optional(),
  defaultDiscount: amount.optional(),
  lateFeeFineRate: amount.optional(),
  dueDateDay: z.coerce.number().int().min(1).max(31).optional(),
};
const feeBillingFrequency = z.enum(["MONTHLY", "QUARTERLY", "HALF_YEARLY", "ANNUALLY", "ONE_TIME", "PER_EXAMINATION", "CUSTOM_SCHEDULE"]);
export const AnnualChargeAssignmentSchema = z.object({
  academicSessionId: id,
  feeStructureId: id,
  feeComponentId: id,
  studentIds: z.array(id).max(5000).optional(),
  classIds: z.array(id).max(500).optional(),
  sectionIds: z.array(id).max(2000).optional(),
  categories: z.array(z.string().trim().min(1).max(100)).max(100).optional(),
  dueDate: z.string().date().optional(),
}).strict().superRefine((input, ctx) => {
  for (const key of ["studentIds", "classIds", "sectionIds", "categories"] as const) {
    const rows = input[key] || [];
    if (new Set(rows).size !== rows.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message: "Duplicate selection values are not allowed." });
  }
});
export const FeeStructureSchema = z.object({
  customCharges: z.array(z.object({
    label: z.string().trim().min(1).max(60),
    amount,
    billingFrequency: feeBillingFrequency.default("MONTHLY"),
    billingMonth: z.coerce.number().int().min(1).max(12).optional(),
    billingMonths: z.array(z.coerce.number().int().min(1).max(12)).max(12).optional(),
    componentType: z.enum(["LAB_FEE", "ANNUAL_CHARGE", "OTHER"]).default("OTHER"),
  }).superRefine((charge, ctx) => {
    if (["QUARTERLY", "HALF_YEARLY", "ANNUALLY"].includes(charge.billingFrequency) && !charge.billingMonth) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["billingMonth"], message: "Choose the first billing month for this schedule." });
    }
    if (["PER_EXAMINATION", "CUSTOM_SCHEDULE"].includes(charge.billingFrequency) && !charge.billingMonths?.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["billingMonths"], message: "Choose at least one billing month." });
    }
    if (new Set(charge.billingMonths || []).size !== (charge.billingMonths || []).length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["billingMonths"], message: "Billing months must be unique." });
    }
  })).max(12).optional(),
  title: text("Fee structure title"),
  structureType: z.string().trim().optional(),
  isDefault: z.boolean().optional(),
  academicSession: z.string().optional(),
  classScope: z.enum(["SPECIFIC", "ALL"]).default("SPECIFIC"),
  classId: id.optional(),
  className: z.string().trim().optional(),
  classCategoryName: z.string().trim().optional(),
  sectionId: z.string().optional(),
  sectionName: z.string().optional(),
  earlyPaymentDiscount: z
    .object({
      enabled: z.boolean().default(false),
      type: z.enum(["FIXED", "PERCENTAGE"]).default("FIXED"),
      amount: z.coerce.number().min(0).default(0),
      cutoffDaysBeforeDue: z.coerce.number().min(0).optional(),
    })
    .optional(),
  lateFeeFinePolicy: z
    .object({
      type: z.enum(["FIXED", "PERCENTAGE"]).default("FIXED"),
      model: z.enum(["ONE_TIME", "STAGES", "RECURRING", "DISABLED"]).default("DISABLED"),
      amount: z.coerce.number().min(0).default(0),
      graceDays: z.coerce.number().min(0).optional(),
      stages: z
        .array(
          z.object({
            daysAfterDue: z.coerce.number().min(1),
            fineAmount: z.coerce.number().min(0),
          })
        )
        .optional(),
      dailyRate: z.coerce.number().min(0).optional(),
      maxFineCap: z.coerce.number().min(0).optional(),
    })
    .optional(),
  ...feeAmounts,
}).superRefine((value, ctx) => {
  if (value.classScope !== "ALL" && !value.classId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["classId"], message: "Select a class or choose All Classes." });
});

export const StudentFeeStructureChangeSchema = z.object({
  feeStructureId: id,
  effectiveDate: date.optional(),
  academicSession: z.string().trim().optional(),
  reason: z.string().trim().optional(),
  scholarship: z.object({ percentage: z.coerce.number().min(0).max(100), eligibleComponents: z.array(z.enum(["tuitionFee", "admissionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"])).min(1).optional(), reason: z.string().trim().max(500).optional(), remarks: z.string().trim().max(2000).optional(), effectiveDate: date.optional() }).optional(),
  concessionType: z.enum(["FIXED", "PERCENTAGE"]).optional(),
  concessionValue: z.coerce.number().min(0).optional(),
  concessionReason: z.string().trim().optional(),
});
export const FeeBatchSchema = z.object({
  classId: id,
  className: z.string().optional(),
  month: text("Fee month"),
  academicSessionId: id.optional(),
  sectionId: id.optional(),
  studentIds: z
    .array(id)
    .min(1)
    .max(5000)
    .refine((v) => new Set(v).size === v.length, "Choose unique students.")
    .optional(),
});
export const CollectPaymentSchema = z.object({
  requestId: z.string().uuid().optional(),
  transactionReference: z.string().trim().max(160).optional(),
  paymentDate: z.string().date().optional(),
  challanId: id,
      amountPKR: amount,
  paymentMethod: z.enum(["Cash", "Bank Transfer", "Online", "Cheque", "Other"]),
});
export const CollectMultiplePaymentSchema = z.object({
  requestId: z.string().uuid(),
  studentId: id,
  paymentDate: z.string().date(),
  paymentMethod: z.enum(["Cash", "Bank Transfer", "Online", "Cheque", "Other"]),
  transactionReference: z.string().trim().max(160).optional(),
  remarks: z.string().trim().max(500).optional(),
  allocations: z.array(z.object({
    challanId: id,
      amountPKR: amount,
      discountPKR: amount.optional(),
      discountReason: z.string().trim().max(500).optional(),
    adjustedLateFinePKR: z.number().min(0).optional(),
    fineAdjustmentReason: z.string().trim().max(500).optional(),
    components: z.array(z.object({ key: z.string().trim().min(1).max(80), label: z.string().trim().min(1).max(120), amountPKR: positive, feeComponentId: id.optional(), componentType: z.enum(["LAB_FEE", "ANNUAL_CHARGE", "OTHER"]).optional(), billingFrequency: z.enum(FEE_BILLING_FREQUENCIES).optional() }).strict()).max(30).optional(),
  }).strict()).min(1).max(100).refine(rows => new Set(rows.map(row => row.challanId)).size === rows.length, "Select each fee obligation once."),
}).strict().superRefine((body, ctx) => {
  for (let i = 0; i < body.allocations.length; i++) {
    const row = body.allocations[i];
      if (row.components?.length && Math.abs(row.components.reduce((sum, item) => sum + item.amountPKR, 0) - row.amountPKR) > 0.01)
      ctx.addIssue({ code: "custom", path: ["allocations", i, "components"], message: "Component allocations must equal the amount collected for that fee obligation." });
      if (row.amountPKR <= 0 && Number(row.discountPKR || 0) <= 0 && row.adjustedLateFinePKR === undefined)
        ctx.addIssue({ code: "custom", path: ["allocations", i, "amountPKR"], message: "Enter a payment or an authorized fee adjustment for this obligation." });
    if (row.fineAdjustmentReason && !row.fineAdjustmentReason.trim())
      ctx.addIssue({ code: "custom", path: ["allocations", i, "fineAdjustmentReason"], message: "Enter a reason for the late fine adjustment." });
      if (Number(row.discountPKR || 0) > 0 && !row.discountReason?.trim())
        ctx.addIssue({ code: "custom", path: ["allocations", i, "discountReason"], message: "A reason is required for a fee discount." });
  }
});
export const VoidReasonSchema = z.object({ reason: text("Reason", 3) });
export const ExpenseSchema = z.object({
  title: text("Expense title"),
  category: z.enum([
    "Rent",
    "Water",
    "Electricity",
    "Stationery",
    "Maintenance",
    "Transport",
    "Other",
  ]),
  amountPKR: positive,
  expenseDate: date.optional(),
  description: z.string().optional(),
  vendorName: z.string().trim().max(160).optional(),
  paymentMethod: z.enum(["Cash", "Bank Transfer", "Cheque", "Online", "Other"]),
  receiptRef: z.string().optional(),
}).strict();
export const ExpenseUpdateSchema = ExpenseSchema.partial().strict().refine((value) => Object.keys(value).length > 0, "Provide at least one expense field to update.");

export const ExamScheduleSchema = z
  .object({
    title: text("Exam title"),
      examDefinitionId: id.optional(),
    term: z.string().trim().max(60).optional(),
    academicSessionId: z.string().optional(),
    academicSessionName: z.string().optional(),
    classes: z.array(z.string()).min(1, "Select at least one class."),
    sections: z.array(id).optional(),
    subjects: z.array(z.string()).optional(),
    startDate: date,
    endDate: date,
    status: z.enum(["DRAFT", "SCHEDULED"]).optional(),
    center: z.string().trim().max(160).optional(),
  })
  .refine((value) => value.endDate >= value.startDate, {
    message: "End date must be on or after the start date.",
    path: ["endDate"],
  });
export const MarksEntrySchema = z
  .object({
    examId: id,
    classId: id,
    subjectId: id,
    subjectName: text("Subject name"),
    maxMarks: positive,
    passingMarks: amount.optional(),
    records: z
      .array(
        z.object({
          studentId: id,
          studentName: text("Student name"),
          rollNumber: text("Roll number"),
          obtainedMarks: amount.optional(),
          isAbsent: z.boolean().optional(),
          remarks: z.string().optional(),
        }),
      )
      .min(1, "Add at least one student's marks."),
  })
  .superRefine((value, ctx) => {
    if ((value.passingMarks ?? 0) > value.maxMarks)
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["passingMarks"],
        message: "Passing marks cannot exceed maximum marks.",
      });
    value.records.forEach((record, index) => {
      if (!record.isAbsent && record.obtainedMarks === undefined)
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["records", index, "obtainedMarks"],
          message: "Enter marks or mark the student absent.",
        });
      if (
        record.obtainedMarks !== undefined &&
        record.obtainedMarks > value.maxMarks
      )
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["records", index, "obtainedMarks"],
          message: "Obtained marks cannot exceed maximum marks.",
        });
    });
  });
export const GradingScaleSchema = z.object({
  rules: z
    .array(
      z.object({
        grade: text("Grade"),
        minPercentage: z.coerce.number().min(0).max(100),
        maxPercentage: z.coerce.number().min(0).max(100),
        gradePoint: amount.optional(),
        remarks: z.string().optional(),
      }),
    )
    .min(1, "Add at least one grading rule."),
}).superRefine((value, context) => {
  const ordered = [...value.rules].sort((a, b) => a.minPercentage - b.minPercentage);
  ordered.forEach((rule, index) => {
    if (rule.minPercentage > rule.maxPercentage) context.addIssue({ code: z.ZodIssueCode.custom, path: ["rules", index, "maxPercentage"], message: "Maximum percentage must be at least the minimum." });
    const previous = ordered[index - 1];
    if (previous && rule.minPercentage <= previous.maxPercentage) context.addIssue({ code: z.ZodIssueCode.custom, path: ["rules", index, "minPercentage"], message: "Grading ranges cannot overlap." });
  });
});
export const ProcessResultsSchema = z.object({ examId: id, classId: id });
export const PublishResultsSchema = ProcessResultsSchema.extend({
  publish: z.boolean(),
});
export const CertificateSchema = z.object({
  issuanceKey:z.string().uuid().optional(),
  examId:id.optional(),
  type: z.enum(["BONAFIDE", "CHARACTER", "LEAVING", "TRANSFER", "RESULT"]),
  studentId: id,
  classId: id.optional(),
  studentName: z.string().trim().optional(),
  rollNumber: z.string().trim().optional(),
  admissionNumber: z.string().optional(),
  className: z.string().trim().optional(),
  session: z.string().trim().optional(),
  issueDate: z.union([z.string().date(),z.string().datetime({offset:true}).transform(v=>new Date(v).toISOString().slice(0,10))]).optional(),
  reason: z.string().optional(),
  conductRemarks: z.string().optional(),
});
export const AnnouncementSchema = z.object({
  title: text("Announcement title", 3),
  content: text("Announcement message", 3),
  category: z
    .enum(["General", "Academic", "Examination", "Holiday", "Urgent"])
    .optional(),
  targetRoles: z.array(z.string()).optional(),
  isPublished: z.boolean().optional(),
});
export const AcademicSessionSchema = z
  .object({
    name: text("Academic session name"),
    startDate: date,
    endDate: date,
    isCurrent: z.boolean().optional(),
  })
  .refine((value) => value.endDate > value.startDate, {
    message: "End date must be after the start date.",
    path: ["endDate"],
  });
export const TeacherAdminCreateSchema = z.object({
  name: text("Teacher name", 2),
  email: z.string().email(),
  password: z.string().min(8),
  qualification: z.string().trim().optional(),
  employeeId: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  department: z.string().trim().min(2).max(100).optional(),
  joiningDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  salary: z.number().finite().min(0).max(1e9).optional(),
  classAssignments: z
    .array(z.object({ academicSessionId: id, classId: id, sectionId: id }))
    .optional(),
  assignments: z
    .array(
      z.object({
        academicSessionId: id,
        classCategoryId: id.optional(),
        classId: id,
        sectionId: id,
        subjectId: id,
      }),
    )
    .default([]),
});
export const TeacherAdminUpdateSchema = TeacherAdminCreateSchema.omit({
  email: true,
  password: true,
})
  .partial()
  .extend({ assignments: TeacherAdminCreateSchema.shape.assignments.unwrap().optional(), status: z.enum(["ACTIVE", "INACTIVE", "DEACTIVATED"]).optional() })
  .refine(
    (data) => Object.keys(data).length > 0,
    "Provide at least one teacher field to update.",
  );
export const BrandingSchema = z
  .object({
    name: text("School name", 3).optional(),
    email: z.string().email().optional(),
    phone: z
      .string()
      .min(7, "Enter a valid phone number.")
      .max(25, "Phone number is too long.")
      .optional(),
    alternativePhone: z.string().max(25).optional(),
    address: text("Address", 5).optional(),
    city: z.string().max(100).optional(),
    website: z.string().max(200).optional(),
    domain: z.string().optional(),
    currency: z.enum(["PKR"]).optional(),
    dateFormat: z.enum(["DD/MM/YYYY", "MM/DD/YYYY", "YYYY-MM-DD"]).optional(),
    bankDetails: z
      .object({
        bankName: z.string().optional(),
        accountTitle: z.string().optional(),
        accountNumber: z.string().optional(),
        iban: z.string().max(50).optional(),
        branch: z.string().max(150).optional(),
        instructions: z.string().max(2000).optional(),
        enabled: z.boolean().optional(),
      })
      .optional(),
    feePolicy: z
      .object({
        earlyDiscountEnabled: z.boolean().optional(),
        earlyDiscountAmount: z.coerce.number().min(0).optional(),
        earlyDiscountType: z.enum(["FIXED", "PERCENTAGE"]).optional(),
        earlyDiscountDaysBeforeDue: z.coerce.number().min(0).max(30).optional(),
        lateFineModel: z.enum(["ONE_TIME", "STAGES", "RECURRING", "DISABLED"]).optional(),
        lateFineAmount: z.coerce.number().min(0).optional(),
        lateFineGraceDays: z.coerce.number().min(0).max(30).optional(),
        lateFineCap: z.coerce.number().min(0).optional(),
        lateFineStages: z
          .array(
            z.object({
              afterDays: z.coerce.number().min(1),
              fineAmount: z.coerce.number().min(0),
            })
          )
          .optional(),
        lateFineDailyRate: z.coerce.number().min(0).optional(),
        unpaidBalancesCarryForward: z.boolean().optional(),
      })
      .optional(),
  })
  .strict()
  .refine(
    (value) => Object.keys(value).length > 0,
    "Provide at least one setting to update.",
  );
export const TimetableSlotSchema = z
  .object({
    academicSessionId: id.optional(),
    classId: id,
    sectionId: id.optional(),
    dayOfWeek: z.enum([
      "Monday",
      "Tuesday",
      "Wednesday",
      "Thursday",
      "Friday",
      "Saturday",
    ]),
    periodNumber: z.coerce.number().int().positive(),
    startTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid start time."),
    endTime: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid end time."),
    subjectId: id,
    subjectName: text("Subject name"),
    teacherId: id.optional(),
    teacherName: z.string().optional(),
    roomNumber: z.string().optional(),
  })
  .refine((value) => value.endTime > value.startTime, {
    message: "End time must be after start time.",
    path: ["endTime"],
  });
export const TimetableSlotUpdateSchema = TimetableSlotSchema;
export const LeaveRequestSchema = z
  .object({
    leaveType: z.enum(["Casual", "Sick", "Earned", "Maternity", "Unpaid"]),
    startDate: date,
    endDate: date,
    reason: text("Reason", 3),
  })
  .refine((value) => value.endDate >= value.startDate, {
    message: "End date must be on or after the start date.",
    path: ["endDate"],
  });
export const LeaveReviewSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().optional(),
});
export const TeacherMarksSchema = z.object({
  examId: id,
  classId: id,
  subjectId: id,
  marksRecords: z
    .array(
      z
        .object({
          studentId: id,
          obtainedMarks: amount.optional(),
          isAbsent: z.boolean().optional(),
          remarks: z.string().optional(),
        })
        .refine(
          (r) => r.isAbsent || r.obtainedMarks !== undefined,
          "Enter marks or mark the student absent.",
        ),
    )
    .min(1, "Add at least one student's marks."),
});
