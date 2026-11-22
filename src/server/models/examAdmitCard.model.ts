import { branchScoped } from "../utils/branchScope";
import mongoose, { Schema, Document } from "mongoose";
import { randomBytes } from "node:crypto";

export type AdmitCardStatus = "DRAFT" | "PUBLISHED" | "INELIGIBLE";
export interface IExamAdmitCard extends Document {
  schoolId: mongoose.Types.ObjectId;
  examId: mongoose.Types.ObjectId;
  studentId: mongoose.Types.ObjectId;
  classId: mongoose.Types.ObjectId;
  sectionId?: mongoose.Types.ObjectId;
  status: AdmitCardStatus;
  referenceNumber: string;
  verificationToken: string;
  snapshot: Record<string, any>;
  publishedAt?: Date;
  publishedBy?: mongoose.Types.ObjectId;
  timetableOutdatedAt?: Date;
  version: number;
  history: Array<{ version: number; status: AdmitCardStatus; snapshot: any; changedAt: Date; changedBy?: mongoose.Types.ObjectId }>;
  createdAt: Date;
  updatedAt: Date;
}

const HistorySchema = new Schema({
  version: { type: Number, required: true },
  status: { type: String, enum: ["DRAFT", "PUBLISHED", "INELIGIBLE"], required: true },
  snapshot: { type: Schema.Types.Mixed, required: true },
  changedAt: { type: Date, required: true },
  changedBy: { type: Schema.Types.ObjectId, ref: "User" },
}, { _id: false });

const ExamAdmitCardSchema = new Schema<IExamAdmitCard>({
  schoolId: { type: Schema.Types.ObjectId, ref: "School", required: true, index: true },
  examId: { type: Schema.Types.ObjectId, ref: "ExamSchedule", required: true },
  studentId: { type: Schema.Types.ObjectId, ref: "Student", required: true },
  classId: { type: Schema.Types.ObjectId, ref: "ClassModel", required: true },
  sectionId: { type: Schema.Types.ObjectId, ref: "SectionModel" },
  status: { type: String, enum: ["DRAFT", "PUBLISHED", "INELIGIBLE"], default: "DRAFT", index: true },
  referenceNumber: { type: String, required: true },
  verificationToken: { type: String, required: true, default: () => randomBytes(32).toString("hex") },
  snapshot: { type: Schema.Types.Mixed, required: true },
  publishedAt: Date,
  publishedBy: { type: Schema.Types.ObjectId, ref: "User" },
  timetableOutdatedAt: Date,
  version: { type: Number, default: 1 },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true });
ExamAdmitCardSchema.index({ schoolId: 1, examId: 1, studentId: 1 }, { unique: true });
ExamAdmitCardSchema.index({ verificationToken: 1 }, { unique: true });
ExamAdmitCardSchema.index({ schoolId: 1, examId: 1, status: 1, classId: 1, sectionId: 1 });
ExamAdmitCardSchema.plugin(branchScoped);
export const ExamAdmitCard = mongoose.models.ExamAdmitCard || mongoose.model<IExamAdmitCard>("ExamAdmitCard", ExamAdmitCardSchema);

const ExamAdmitCardJobSchema = new Schema({
  schoolId: { type: Schema.Types.ObjectId, ref: "School", required: true, index: true },
  examId: { type: Schema.Types.ObjectId, ref: "ExamSchedule", required: true },
  status: { type: String, enum: ["QUEUED", "RUNNING", "COMPLETE", "FAILED"], default: "QUEUED", index: true },
  eligible: { type: Number, default: 0 },
  processed: { type: Number, default: 0 },
  created: { type: Number, default: 0 },
  updated: { type: Number, default: 0 },
  errors: [{ studentId: Schema.Types.ObjectId, message: String }],
  startedAt: Date,
  completedAt: Date,
  lastError: String,
}, { timestamps: true });
ExamAdmitCardJobSchema.index({ schoolId: 1, examId: 1 }, { unique: true });
ExamAdmitCardJobSchema.plugin(branchScoped);
export const ExamAdmitCardJob = mongoose.models.ExamAdmitCardJob || mongoose.model("ExamAdmitCardJob", ExamAdmitCardJobSchema);
