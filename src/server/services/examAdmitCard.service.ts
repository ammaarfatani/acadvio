import mongoose from "mongoose";
import { createHash } from "node:crypto";
import { AdmitCardStatus, ExamAdmitCard, ExamAdmitCardJob } from "../models/examAdmitCard.model";
import { ExamSchedule, ExamTimetable } from "../models/exam.model";
import { Student } from "../models/student.model";
import { ParentProfile } from "../models/parentProfile.model";
import { TeacherNotification } from "../models/teacherNotification.model";
import { SchoolService } from "./school.service";
import { defaultDocumentStyle } from "../../lib/document-templates";
import { examAdmitCardsPdf } from "./examAdmitCardPdf.service";
import { AuditLog } from "../models/auditLog.model";
import { School } from "../models/school.model";

const activeWorkers = new Set<string>();
const batchSize = 200;
const objectId = (value: any) => new mongoose.Types.ObjectId(String(value));

function buildSnapshot(exam: any, student: any, lessons: any[], profile: any, settings: any) {
  const timetable = lessons.filter((p) => String(p.classId) === String(student.classId) && String(p.sectionId) === String(student.sectionId || ""))
    .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime))
    .map((p) => ({ date: p.date, day: new Date(`${p.date}T12:00:00Z`).toLocaleDateString("en", { weekday: "long", timeZone: "UTC" }), subject: p.subjectName, startTime: p.startTime, endTime: p.endTime, duration: p.duration || "", room: p.room || "" }));
  const template = { ...defaultDocumentStyle("exam-admit-card" as any), ...(profile.documentSettings?.templates?.["exam-admit-card"] || {}) };
  return {
    school: { name: profile.name, logoUrl: profile.logoUrl, address: profile.address, phone: profile.phone, email: profile.email, branchName: profile.name, signature: profile.documentSettings?.branding?.signature, controllerSignature: profile.documentSettings?.branding?.staffSignature, stamp: profile.documentSettings?.branding?.stamp },
    session: exam.academicSessionName || student.academicSessionName || "",
    exam: { id: String(exam._id), name: exam.title, term: exam.term, startDate: exam.startDate, endDate: exam.endDate, center: exam.center || "" },
    student: { id: String(student._id), name: student.name, fatherName: student.parentInfo?.fatherName || student.parentInfo?.guardianName || "", guardianName: student.parentInfo?.guardianName || student.parentInfo?.fatherName || "", photoUrl: student.photoUrl || "", rollNumber: student.rollNumber || "", admissionNumber: student.admissionNumber || student.studentId || "", examRollNumber: student.examRollNumber || "", className: student.className || "", sectionName: student.sectionName || "" },
    timetable,
    issueDate: new Date(),
    template: { ...template, version: profile.documentSettingsRevision || 0 },
    instructions: template.examInstructions || "Bring this admit card to every examination paper.",
    referenceNumber: `AC-${String(exam._id).slice(-6).toUpperCase()}-${String(student.admissionNumber || student._id).replace(/[^a-z0-9]/gi, "").slice(-12).toUpperCase()}`,
  };
}

export async function enqueueAdmitCardGeneration(schoolId: string, examId: string) {
  let job: any = await ExamAdmitCardJob.findOneAndUpdate(
    { schoolId, examId },
    { $setOnInsert: { schoolId, examId, status: "QUEUED", eligible: 0, processed: 0, created: 0, updated: 0, errors: [] } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean();
  if (["FAILED", "COMPLETE"].includes(job.status)) job = await ExamAdmitCardJob.findOneAndUpdate({ _id: job._id, schoolId }, { $set: { status: "QUEUED", processed: 0, created: 0, errors: [], lastError: "", completedAt: null } }, { new: true }).lean();
  if (job.status !== "COMPLETE") scheduleWorker(String(job._id), schoolId, examId);
  return job;
}

function scheduleWorker(jobId: string, schoolId: string, examId: string) {
  const key = `${schoolId}:${jobId}`;
  if (activeWorkers.has(key)) return;
  activeWorkers.add(key);
  setImmediate(() => void processGenerationJob(jobId, schoolId, examId).catch(async (error: any) => {
    await ExamAdmitCardJob.updateOne({ _id: jobId, schoolId }, { $set: { status: "FAILED", lastError: "Generation failed. Retry the job or contact support.", completedAt: new Date() } }).catch(() => undefined);
    console.error("[EXAM-ADMIT-CARD] generation job failed", { jobId, schoolId, message: error?.message });
  }).finally(() => activeWorkers.delete(key)));
}

async function processGenerationJob(jobId: string, schoolId: string, examId: string) {
  const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId }).lean();
  if (!exam) throw new Error("Examination not found.");
  const studentFilter: any = studentFilterForExam(schoolId, exam);
  const eligible = await Student.countDocuments(studentFilter);
  await ExamAdmitCardJob.updateOne({ _id: jobId, schoolId }, { $set: { status: "RUNNING", eligible, startedAt: new Date(), lastError: "" } });
  const [profile, lessons] = await Promise.all([
    SchoolService.getSchoolProfile(schoolId),
    ExamTimetable.find({ schoolId, examId }).populate({ path: "subjectId", select: "name", match: { schoolId } }).lean(),
  ]);
  let after: any = null, processed = 0, created = 0;
  while (true) {
    const students: any[] = await Student.find({ ...studentFilter, ...(after ? { _id: { $gt: after } } : {}) }).select("name photoUrl admissionNumber studentId rollNumber classId className sectionId sectionName academicSessionName parentInfo branchId").sort({ _id: 1 }).limit(batchSize).lean();
    if (!students.length) break;
    after = students[students.length - 1]._id;
    const rows = students.map((student) => {
      const snapshot = buildSnapshot(exam, student, (lessons as any[]).map((p) => ({ ...p, subjectName: p.subjectId?.name || p.subjectName })), profile, profile.documentSettings);
      return { schoolId, examId: objectId(examId), studentId: student._id, classId: student.classId, ...(student.sectionId ? { sectionId: student.sectionId } : {}), referenceNumber: snapshot.referenceNumber, status: "DRAFT", version: 1, history: [], snapshot };
    });
    const existing: any[] = await ExamAdmitCard.find({ schoolId, examId, studentId: { $in: students.map((student) => student._id) } }).select("_id studentId status version snapshot").lean();
    const existingStudentIds = new Set(existing.map((card) => String(card.studentId)));
    const snapshots = new Map(rows.map((row) => [String(row.studentId), row.snapshot]));
    for (const card of existing.filter((row) => row.status === "INELIGIBLE")) {
      const snapshot = snapshots.get(String(card.studentId));
      if (!snapshot) continue;
      await ExamAdmitCard.updateOne({ _id: card._id, schoolId, status: "INELIGIBLE" }, { $push: { history: { version: card.version, status: card.status, snapshot: card.snapshot, changedAt: new Date() } }, $set: { snapshot, referenceNumber: snapshot.referenceNumber, status: "DRAFT" }, $inc: { version: 1 } });
    }
    const insertRows = rows.filter((row) => !existingStudentIds.has(String(row.studentId)));
    try {
      const inserted = insertRows.length ? await ExamAdmitCard.insertMany(insertRows, { ordered: false }) : [];
      created += inserted.length;
    } catch (error: any) {
      if (error?.code !== 11000 && !Array.isArray(error?.writeErrors)) throw error;
      created += Math.max(0, insertRows.length - (error.writeErrors?.length || 0));
    }
    processed += students.length;
    await ExamAdmitCardJob.updateOne({ _id: jobId, schoolId }, { $set: { processed, created } });
  }
  const oldDrafts: any[] = await ExamAdmitCard.find({ schoolId, examId, status: "DRAFT" }).select("_id studentId").lean();
  for (const oldCard of oldDrafts) {
    const stillEligible = await Student.exists({ _id: oldCard.studentId, ...studentFilter });
    if (!stillEligible) await ExamAdmitCard.updateOne({ _id: oldCard._id, schoolId, status: "DRAFT" }, { $set: { status: "INELIGIBLE" } });
  }
  await ExamAdmitCardJob.updateOne({ _id: jobId, schoolId }, { $set: { status: "COMPLETE", processed, created, completedAt: new Date(), lastError: "" } });
}

export async function admitCardJob(schoolId: string, examId: string) {
  const job: any = await ExamAdmitCardJob.findOne({ schoolId, examId }).lean();
  if (job && ["QUEUED", "RUNNING"].includes(job.status) && !activeWorkers.has(`${schoolId}:${job._id}`)) scheduleWorker(String(job._id), schoolId, examId);
  return job;
}

export async function admitCardDashboard(schoolId: string, examId: string, query: any = {}) {
  const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId }).lean();
  if (!exam) throw { statusCode: 404, message: "Examination not found." };
  const pendingJob: any = await ExamAdmitCardJob.findOne({ schoolId, examId }).lean();
  if (pendingJob && ["QUEUED", "RUNNING"].includes(pendingJob.status) && !activeWorkers.has(`${schoolId}:${pendingJob._id}`)) scheduleWorker(String(pendingJob._id), schoolId, examId);
  const studentFilter: any = studentFilterForExam(schoolId, exam);
  const filter: any = { schoolId, examId };
  if (query.classId) { studentFilter.classId = filter.classId = query.classId; }
  if (query.sectionId) { studentFilter.sectionId = filter.sectionId = query.sectionId; }
  if (query.status) filter.status = query.status;
  const search = String(query.search || "").trim();
  const regex = search ? new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
  const recordFilter = { ...filter, ...(regex ? { $or: [{ "snapshot.student.name": regex }, { "snapshot.student.rollNumber": regex }, { "snapshot.student.admissionNumber": regex }] } : {}) };
  const page = Math.max(1, Math.min(10000, Number(query.page) || 1)), pageSize = Math.max(1, Math.min(200, Number(query.pageSize) || 100));
  const scope = { schoolId, examId };
  const [eligible, total, drafts, published, ineligible, job, recordTotal, records] = await Promise.all([
    Student.countDocuments(studentFilter),
    ExamAdmitCard.countDocuments({ ...scope, status: { $ne: "INELIGIBLE" } }),
    ExamAdmitCard.countDocuments({ ...scope, status: "DRAFT" }),
    ExamAdmitCard.countDocuments({ ...scope, status: "PUBLISHED" }),
    ExamAdmitCard.countDocuments({ ...scope, status: "INELIGIBLE" }),
    Promise.resolve(pendingJob),
    ExamAdmitCard.countDocuments(recordFilter),
    ExamAdmitCard.find(recordFilter).sort({ classId: 1, sectionId: 1, "snapshot.student.rollNumber": 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
  ]);
  return { exam, summary: { eligible, generated: total, drafts, published, ineligible, missing: Math.max(0, eligible - total), job }, records, pagination: { page, pageSize, total: recordTotal, pages: Math.ceil(recordTotal / pageSize) } };
}

export async function regenerateAdmitCards(schoolId: string, examId: string, cardIds: string[], actorUserId: string) {
  const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId }).lean();
  if (!exam) throw { statusCode: 404, message: "Examination not found." };
  const cards: any[] = await ExamAdmitCard.find({ _id: { $in: cardIds }, schoolId, examId }).lean();
  if (cards.length !== new Set(cardIds).size) throw { statusCode: 404, message: "One or more selected admit cards were not found." };
  const [profile, lessons] = await Promise.all([SchoolService.getSchoolProfile(schoolId), ExamTimetable.find({ schoolId, examId }).populate({ path: "subjectId", select: "name", match: { schoolId } }).lean()]);
  let updated = 0;
  for (const card of cards) {
    const student: any = await Student.findOne({ _id: card.studentId, ...studentFilterForExam(schoolId, exam) }).select("name photoUrl admissionNumber studentId rollNumber classId className sectionId sectionName academicSessionName parentInfo branchId").lean();
    if (!student) continue;
    const snapshot = buildSnapshot(exam, student, (lessons as any[]).map((p) => ({ ...p, subjectName: p.subjectId?.name || p.subjectName })), profile, profile.documentSettings);
    await ExamAdmitCard.updateOne({ _id: card._id, schoolId }, { $push: { history: { version: card.version, status: card.status, snapshot: card.snapshot, changedAt: new Date(), changedBy: actorUserId } }, $set: { snapshot, referenceNumber: snapshot.referenceNumber, status: card.status === "PUBLISHED" ? "PUBLISHED" : "DRAFT", timetableOutdatedAt: null, ...(card.status === "DRAFT" || card.status === "INELIGIBLE" ? { publishedAt: null, publishedBy: null } : {}) }, $inc: { version: 1 } });
    updated++;
  }
  await AuditLog.create({ schoolId, actorUserId, action: "EXAM_ADMIT_CARDS_REGENERATED", performedByName: actorUserId, details: `Regenerated ${updated} admit card(s) for examination ${exam.title}; prior snapshots were retained.` });
  return { updated };
}

export async function publishAdmitCards(schoolId: string, examId: string, cardIds: string[], actorUserId: string) {
  const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId }).lean();
  if (!exam) throw { statusCode: 404, message: "Examination not found." };
  if (exam.status === "DRAFT") throw { statusCode: 409, message: "Finalize this examination schedule before publishing admit cards." };
  let cards: any[] = await ExamAdmitCard.find({ _id: { $in: cardIds }, schoolId, examId, status: "DRAFT" }).lean();
  if (cards.length !== new Set(cardIds).size) throw { statusCode: 409, message: "Select existing draft admit cards to publish." };
  const regenerated = await regenerateAdmitCards(schoolId, examId, cardIds, actorUserId);
  if (regenerated.updated !== cards.length) throw { statusCode: 409, message: "A selected student is no longer eligible. Regenerate the examination cards and review the selection." };
  cards = await ExamAdmitCard.find({ _id: { $in: cardIds }, schoolId, examId, status: "DRAFT" }).lean();
  const publishedAt = new Date();
  await ExamAdmitCard.updateMany({ _id: { $in: cardIds }, schoolId, examId, status: "DRAFT" }, { $set: { status: "PUBLISHED", publishedAt, publishedBy: actorUserId } });
  for (const card of cards) {
    const parents: any[] = await ParentProfile.find({ schoolId, studentIds: card.studentId }).select("userId").lean();
    if (parents.length) await TeacherNotification.insertMany(parents.map((parent) => ({ schoolId, teacherUserId: parent.userId, studentId: card.studentId, dedupeKey: `exam-admit-card:${card._id}:v${card.version}`, title: `${exam.title} admit card available`, message: `The admit card and examination timetable for ${card.snapshot.student.name} are now available.`, href: "/parent/academics" })), { ordered: false }).catch((error: any) => { if (error?.code !== 11000 && !Array.isArray(error?.writeErrors)) throw error; });
  }
  await AuditLog.create({ schoolId, actorUserId, action: "EXAM_ADMIT_CARDS_PUBLISHED", performedByName: actorUserId, details: `Published ${cards.length} admit card(s) for examination ${exam.title}.` });
  return { published: cards.length, publishedAt };
}

export async function notifyPublishedAdmitCardsScheduleChanged(schoolId: string, lesson: any) {
  const changedAt = new Date();
  const cards: any[] = await ExamAdmitCard.find({ schoolId, examId: lesson.examId, classId: lesson.classId, sectionId: lesson.sectionId, status: { $in: ["DRAFT", "PUBLISHED"] } }).lean();
  if (!cards.length) return { notified: 0 };
  const [exam, profile, lessons, students] = await Promise.all([
    ExamSchedule.findOne({ _id: lesson.examId, schoolId }).lean(),
    SchoolService.getSchoolProfile(schoolId),
    ExamTimetable.find({ schoolId, examId: lesson.examId }).populate({ path: "subjectId", select: "name", match: { schoolId } }).lean(),
    Student.find({ schoolId, _id: { $in: cards.map((card) => card.studentId) } }).select("name photoUrl admissionNumber studentId rollNumber classId className sectionId sectionName academicSessionName parentInfo branchId").lean(),
  ]);
  const studentsById = new Map((students as any[]).map((student) => [String(student._id), student]));
  const publishedCards = cards.filter((card) => card.status === "PUBLISHED");
  for (const card of cards) {
    const student = studentsById.get(String(card.studentId));
    if (!student || !exam) continue;
    const snapshot = buildSnapshot(exam, student, (lessons as any[]).map((p) => ({ ...p, subjectName: p.subjectId?.name || p.subjectName })), profile, profile.documentSettings);
    await ExamAdmitCard.updateOne({ _id: card._id, schoolId, status: card.status }, {
      $push: { history: { version: card.version, status: card.status, snapshot: card.snapshot, changedAt } },
      $set: { snapshot, referenceNumber: snapshot.referenceNumber, ...(card.status === "PUBLISHED" ? { timetableOutdatedAt: changedAt } : {}) },
      $inc: { version: 1 },
    });
  }
  if (!publishedCards.length) return { notified: 0 };
  const studentIds = [...new Set(cards.map((card) => String(card.studentId)))];
  const parents: any[] = await ParentProfile.find({ schoolId, studentIds: { $in: studentIds } }).select("userId studentIds").lean();
  const affected = new Set(publishedCards.map((card) => String(card.studentId)));
  const lessonHash = createHash("sha256").update([lesson._id, lesson.date, lesson.startTime, lesson.endTime, lesson.room, lesson.subjectId].join("|")).digest("hex").slice(0, 20);
  const notifications = parents.flatMap((parent) => (parent.studentIds || []).map(String).filter((id: string) => affected.has(id)).map((studentId: string) => ({
    schoolId, teacherUserId: parent.userId, studentId,
    dedupeKey: `admit-card-schedule:${lesson._id}:${lessonHash}:${studentId}`,
    title: "Examination timetable updated",
    message: "A published examination timetable has changed. Check the updated admit card and examination schedule.",
    href: "/parent/academics",
  })));
  if (notifications.length) await TeacherNotification.insertMany(notifications, { ordered: false }).catch((error: any) => { if (error?.code !== 11000 && !Array.isArray(error?.writeErrors)) throw error; });
  return { notified: notifications.length };
}

export async function getAdminAdmitCardPdf(schoolId: string, examId: string, options: { cardIds?: string[]; classId?: string; sectionId?: string }) {
  const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId }).lean();
  if (!exam) throw { statusCode: 404, message: "Examination not found." };
  const query: any = { schoolId, examId, ...(options.cardIds?.length ? { _id: { $in: options.cardIds } } : {}), ...(options.classId ? { classId: options.classId } : {}), ...(options.sectionId ? { sectionId: options.sectionId } : {}) };
  const cards: any[] = await ExamAdmitCard.find(query).sort({ classId: 1, sectionId: 1, "snapshot.student.rollNumber": 1 }).limit(5000).lean();
  if (!cards.length) throw { statusCode: 404, message: "No admit cards are available for this selection." };
  return { file: await examAdmitCardsPdf(cards), filename: `${String(exam.title).replace(/[^a-z0-9]+/gi, "-")}-admit-cards.pdf` };
}

export async function getParentAdmitCards(schoolId: string, studentId: string) {
  return ExamAdmitCard.find({ schoolId, studentId, status: "PUBLISHED" }).sort({ "snapshot.exam.startDate": -1 }).select("referenceNumber status version publishedAt timetableOutdatedAt snapshot.exam snapshot.session snapshot.student.className snapshot.student.sectionName").lean();
}

export async function getParentAdmitCardPdf(schoolId: string, studentId: string, cardId: string) {
  const card: any = await ExamAdmitCard.findOne({ _id: cardId, schoolId, studentId, status: "PUBLISHED" }).lean();
  if (!card) throw { statusCode: 404, message: "Published admit card not found." };
  return { file: await examAdmitCardsPdf([card]), filename: `${String(card.snapshot.student.name).replace(/[^a-z0-9]+/gi, "-")}-admit-card.pdf` };
}

export async function verifyPublicAdmitCard(token: string) {
  const card: any = await ExamAdmitCard.findOne({ verificationToken: token }).select("schoolId examId status referenceNumber").lean();
  if (!card) throw { statusCode: 404, message: "Admit card verification record not found." };
  const [exam, school]: any[] = await Promise.all([ExamSchedule.findOne({ _id: card.examId, schoolId: card.schoolId }).select("title").lean(), School.findById(card.schoolId).select("name").lean()]);
  return { status: card.status === "PUBLISHED" ? "PUBLISHED" : "NOT_RELEASED", referenceNumber: card.referenceNumber, examination: exam?.title || "Examination", school: school?.name || "School" };
}

export function toPdfResponse(res: any, result: { file: Buffer; filename: string }, inline = false) {
  res.set({ "Cache-Control": "private, no-store", "Content-Type": "application/pdf", "Content-Length": String(result.file.length), "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${result.filename}"` });
  return res.send(result.file);
}

function studentFilterForExam(schoolId: string, exam: any) {
  const ids = (exam.classes || []).filter((value: string) => mongoose.Types.ObjectId.isValid(value));
  const names = (exam.classes || []).filter((value: string) => !mongoose.Types.ObjectId.isValid(value));
  return { schoolId, status: { $ne: "ARCHIVED" }, ...(exam.startDate ? { admissionDate: { $lte: exam.startDate } } : {}), ...(exam.sections?.length ? { sectionId: { $in: exam.sections } } : {}), $or: [{ classId: { $in: ids } }, ...(names.length ? [{ className: { $in: names } }] : [])] };
}

