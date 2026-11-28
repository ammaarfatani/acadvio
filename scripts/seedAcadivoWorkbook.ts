import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import mongoose, { Types } from "mongoose";
import { AcademicSession } from "../src/server/models/academicSession.model";
import { AuditLog } from "../src/server/models/auditLog.model";
import { BulkImport } from "../src/server/models/bulkImport.model";
import { ClassCategory } from "../src/server/models/classCategory.model";
import { ClassModel, SectionModel } from "../src/server/models/classSection.model";
import { FeeStructure } from "../src/server/models/fee.model";
import { School } from "../src/server/models/school.model";
import { Student } from "../src/server/models/student.model";
import { User } from "../src/server/models/user.model";
import { permanentIdentity } from "../src/server/services/permanentIdentity.service";
import { SubscriptionEntitlementService } from "../src/server/services/subscriptionEntitlement.service";
import { UniversalImportService } from "../src/server/services/universalImport.service";

type Row = {
  sheet: string;
  entity: string;
  rowNumber: number;
  status: string;
  values: Record<string, string>;
  data: Record<string, any> | null;
  recordId: string;
  credential?: string;
  issues: string[];
};

const norm = (value: unknown) => String(value ?? "").trim().toLowerCase();
const objectId = (value: unknown) => new Types.ObjectId(String(value));

async function mapLimit<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let nextIndex = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      await worker(items[index]);
    }
  });
  await Promise.all(runners);
}

function summarizeRows(rows: Row[]) {
  const sheets: Record<string, { total: number; valid: number; invalid: number; duplicate: number; imported: number; failed: number }> = {};
  for (const row of rows) {
    const sheet = row.sheet || row.entity;
    const counts = sheets[sheet] ||= { total: 0, valid: 0, invalid: 0, duplicate: 0, imported: 0, failed: 0 };
    counts.total++;
    if (row.status === "VALID" || row.status === "IMPORTED") counts.valid++;
    if (row.status === "INVALID") counts.invalid++;
    if (row.status === "DUPLICATE") counts.duplicate++;
    if (row.status === "IMPORTED") counts.imported++;
    if (row.status === "FAILED") counts.failed++;
  }
  return {
    total: rows.length,
    valid: rows.filter(row => row.status === "VALID" || row.status === "IMPORTED").length,
    invalid: rows.filter(row => row.status === "INVALID").length,
    duplicate: rows.filter(row => row.status === "DUPLICATE").length,
    imported: rows.filter(row => row.status === "IMPORTED").length,
    failed: rows.filter(row => row.status === "FAILED").length,
    ready: rows.filter(row => row.status === "VALID").length,
    sheets,
  };
}

function requireArgs() {
  const [adminEmail, workbookPath] = process.argv.slice(2);
  if (!adminEmail || !workbookPath) {
    throw new Error("Usage: pnpm exec tsx scripts/seedAcadivoWorkbook.ts <school-admin-email> <workbook-path>");
  }
  return { adminEmail: adminEmail.trim().toLowerCase(), workbookPath: path.resolve(workbookPath) };
}

async function backupTenant(schoolId: Types.ObjectId) {
  const db = mongoose.connection.db!;
  const scopedCollections = ["academicsessions", "classcategories", "classmodels", "sectionmodels", "students", "feestructures"];
  const records: Record<string, any[]> = {};
  const counts: Record<string, number> = {};
  for (const name of scopedCollections) {
    records[name] = await db.collection(name).find({ schoolId }).toArray();
    counts[name] = records[name].length;
  }
  const identityCollections = ["permanentidentities", "identitysequences"];
  records.permanentidentities = await db.collection("permanentidentities").find({ schoolId: String(schoolId) }).toArray();
  counts.permanentidentities = records.permanentidentities.length;
  const escapedSchoolId = String(schoolId).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  records.identitysequences = await db.collection("identitysequences").find({ _id: { $regex: `^${escapedSchoolId}:` } } as any).toArray();
  counts.identitysequences = records.identitysequences.length;
  const file = path.join(os.tmpdir(), `acadivo-workbook-seed-backup-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ createdAt: new Date().toISOString(), schoolId: String(schoolId), records }), { encoding: "utf8", mode: 0o600, flag: "wx" });
  return { file, counts };
}

async function withTransaction<T>(work: (session: mongoose.ClientSession) => Promise<T>) {
  const session = await mongoose.startSession();
  try {
    let result!: T;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

async function main() {
  const { adminEmail, workbookPath } = requireArgs();
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not configured.");
  if (!fs.existsSync(workbookPath)) throw new Error("Workbook file was not found.");
  const file = fs.readFileSync(workbookPath);
  if (!file.length || file.length > 25 * 1024 * 1024) throw new Error("Workbook must be under 25 MB.");

  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 30000 });
  try {
    const actor: any = await User.findOne({ email: adminEmail }).select("_id name email userType status schoolId").lean();
    if (!actor || actor.userType !== "SCHOOL_ADMIN" || actor.status !== "ACTIVE" || !actor.schoolId) {
      throw new Error("The supplied account is not an active school administrator for a school tenant.");
    }
    const school: any = await School.findById(actor.schoolId).select("name plan status currency").lean();
    if (!school || school.status !== "ACTIVE" || school.plan !== "PROFESSIONAL") {
      throw new Error("Target school is not active on the Professional plan; import stopped without writing school records.");
    }

    const existingStudents = await Student.countDocuments({ schoolId: actor.schoolId });
    const entitlement = await SubscriptionEntitlementService.evaluateSchoolSubscription(String(actor.schoolId));
    const backup = await backupTenant(actor.schoolId);
    const previousJob: any = await BulkImport.findOne({
      schoolId: actor.schoolId,
      entity: "master",
      filename: path.basename(workbookPath).replace(/[\\/]/g, "_").slice(0, 150),
      status: "COMPLETED",
    }).select("+rows").sort({ createdAt: -1 }).lean();
    const previousIds = new Map<string, string>();
    for (const row of (previousJob?.rows || []) as Row[]) {
      if (row.recordId) previousIds.set(`${row.sheet}:${row.rowNumber}`, String(row.recordId));
    }

    const resolution = {
      branches: [],
      sessions: await AcademicSession.find({ schoolId: actor.schoolId }).lean(),
      departments: [],
      classCategories: await ClassCategory.find({ schoolId: actor.schoolId }).lean(),
      classes: await ClassModel.find({ schoolId: actor.schoolId }).lean(),
      sections: await SectionModel.find({ schoolId: actor.schoolId }).lean(),
      subjects: [],
      gradingScales: [],
      users: [],
      teacherProfiles: [],
      students: await Student.find({ schoolId: actor.schoolId }).select("_id studentId admissionNumber rollNumber classId sectionId academicSessionId status").lean(),
      feeStructures: await FeeStructure.find({ schoolId: actor.schoolId }).lean(),
      feeChallans: [],
      exams: [],
      payrollRecords: [],
    };
    const service: any = UniversalImportService;
    const originalResolutionBuilder = service.buildResolutionContext;
    service.buildResolutionContext = async () => resolution;
    let preview: any;
    try {
      preview = await UniversalImportService.preview(
        String(actor.schoolId),
        String(actor._id),
        "master",
        path.basename(workbookPath),
        file.toString("base64"),
      );
    } finally {
      service.buildResolutionContext = originalResolutionBuilder;
    }
    const job: any = await BulkImport.findOne({ _id: preview.id, schoolId: actor.schoolId, actorId: actor._id }).select("+rows").lean();
    if (!job || !job.isMaster) throw new Error("Workbook could not be staged as an Acadivo master import.");
    const rows = (job.rows || []) as Row[];
    const summary = summarizeRows(rows);
    const activeSheets = Object.keys(summary.sheets || {});
    if (summary.invalid > 0 || summary.failed > 0 || summary.valid !== 730 || summary.duplicate !== 1 || rows.length !== 731) {
      throw new Error(`Preflight did not match expected workbook scope (rows=${rows.length}, valid=${summary.valid}, duplicate=${summary.duplicate}, invalid=${summary.invalid}). No school records were written.`);
    }
    console.log(`Preflight complete: ${rows.length} workbook rows, ${summary.valid} valid, ${summary.duplicate} existing-session duplicate.`);
    if (existingStudents + summary.valid > entitlement.limits.maxStudents) {
      throw new Error(`Professional plan capacity would be exceeded (${existingStudents} existing + ${summary.valid} incoming; limit ${entitlement.limits.maxStudents}).`);
    }
    if (existingStudents > 0) {
      throw new Error("The target school now contains student records. To protect them from a duplicate import, this seed requires a reviewed resume path.");
    }

    for (const row of rows) {
      const priorId = previousIds.get(`${row.sheet}:${row.rowNumber}`);
      if (priorId) row.recordId = priorId;
    }
    const valid = rows.filter(row => row.status === "VALID" && row.data);
    const categoriesRows = valid.filter(row => row.entity === "classCategories");
    const classRows = valid.filter(row => row.entity === "classes");
    const sectionRows = valid.filter(row => row.entity === "sections");
    const feeRows = valid.filter(row => row.entity === "feeStructures");
    const studentRows = valid.filter(row => row.entity === "students");
    const sessionRows = rows.filter(row => row.entity === "academicSessions" && row.status === "DUPLICATE");
    if (categoriesRows.length !== 3 || classRows.length !== 13 || sectionRows.length !== 38 || feeRows.length !== 13 || studentRows.length !== 663 || sessionRows.length !== 1) {
      throw new Error("The workbook’s populated module counts changed; import stopped before writing school records.");
    }

    const studentIds = studentRows.map(row => row.recordId);
    const registry = mongoose.connection.db!.collection("permanentidentities");
    const existingReservations = await registry.find({
      schoolId: String(actor.schoolId),
      kind: { $in: ["student", "admission"] },
      subjectId: { $in: studentIds },
    }).toArray();
    const reservationByKey = new Map(existingReservations.map(record => [`${record.kind}:${record.subjectId}`, String(record.value)]));
    const studentIdentityByRecordId = new Map<string, { studentId: string; admissionNumber: string }>();
    await mapLimit(studentRows, 24, async row => {
      const sourceStudentId = String(row.values.studentId || "").trim();
      const sourceAdmissionNumber = String(row.values.admissionNumber || row.data!.admissionNumber || "").trim();
      const resolve = async (kind: "student" | "admission", sourceId: string) => {
        const reserved = reservationByKey.get(`${kind}:${row.recordId}`);
        if (reserved) return reserved;
        try {
          return await permanentIdentity(actor.schoolId, kind, row.recordId, sourceId || undefined);
        } catch (error: any) {
          if (!sourceId || error?.statusCode !== 409) throw error;
          // The workbook ID is already reserved by another record; retain it below as source metadata.
          return await permanentIdentity(actor.schoolId, kind, row.recordId);
        }
      };
      studentIdentityByRecordId.set(row.recordId, {
        studentId: await resolve("student", sourceStudentId),
        admissionNumber: await resolve("admission", sourceAdmissionNumber),
      });
    });
    console.log(`Permanent identities resolved for ${studentRows.length} student records.`);

    const existingStudentIds = await Student.find({
      schoolId: actor.schoolId,
      $or: [
        { _id: { $in: studentIds.map(objectId) } },
        { admissionNumber: { $in: studentRows.map(row => String(row.data!.admissionNumber || "")) } },
      ],
    }).select("_id admissionNumber").lean();
    const existingStudentIdSet = new Set(existingStudentIds.map((student: any) => String(student._id)));

    const sessionName = String(sessionRows[0].values.name || sessionRows[0].data?.name || "");
    const sessionDoc: any = await AcademicSession.findOne({ schoolId: actor.schoolId, name: sessionName }).lean();
    if (!sessionDoc) throw new Error("The duplicate academic session no longer exists in the target school.");

    const categoryByRef = new Map<string, any>();
    const categoryByName = new Map<string, any>();
    const classByRef = new Map<string, any>();
    const classByName = new Map<string, any>();
    const sectionByKey = new Map<string, any>();
    const feeByRef = new Map<string, any>();
    const studentDocuments: any[] = [];
    const createdCounts = { classCategories: 0, classes: 0, sections: 0, students: 0, feeStructures: 0 };
    const skippedCounts = { classCategories: 0, classes: 0, sections: 0, students: 0, feeStructures: 0 };

    console.log("Writing scoped school records in a database transaction.");
    await withTransaction(async session => {
      for (const row of categoriesRows) {
        const data = row.data!;
        const existing: any = await ClassCategory.findOne({ schoolId: actor.schoolId, name: data.name }).session(session).lean();
        const category = existing || (await ClassCategory.create([{
          ...data,
          _id: objectId(row.recordId),
          schoolId: actor.schoolId,
          organizationId: actor.schoolId,
          branchId: actor.schoolId,
          status: norm(data.status) === "inactive" ? "INACTIVE" : "ACTIVE",
        }], { session }))[0].toObject();
        if (existing) skippedCounts.classCategories++; else createdCounts.classCategories++;
        const sourceRef = norm(row.values.categoryRef);
        if (sourceRef) categoryByRef.set(sourceRef, category);
        categoryByName.set(norm(category.name), category);
      }

      for (const row of classRows) {
        const data = row.data!;
        const sourceRef = norm(row.values.categoryRef || data.categoryRef);
        const category = sourceRef ? categoryByRef.get(sourceRef) || categoryByName.get(sourceRef) : null;
        if (sourceRef && !category) throw new Error(`Class row ${row.rowNumber} references an unresolved class category.`);
        const existing: any = await ClassModel.findOne({ schoolId: actor.schoolId, name: data.name }).session(session).lean();
        const cls = existing || (await ClassModel.create([{
          schoolId: actor.schoolId,
          organizationId: actor.schoolId,
          branchId: actor.schoolId,
          name: data.name,
          code: data.code,
          numericLevel: data.numericLevel,
          ...(category ? { classCategoryId: category._id, classCategoryName: category.name } : {}),
          _id: objectId(row.recordId),
        }], { session }))[0].toObject();
        if (existing) skippedCounts.classes++; else createdCounts.classes++;
        classByRef.set(norm(row.values.classRef || data.code), cls);
        classByRef.set(norm(data.code), cls);
        classByName.set(norm(cls.name), cls);
      }

      for (const row of sectionRows) {
        const data = row.data!;
        const classRef = norm(row.values.classRef || data.className);
        const cls = classByName.get(classRef) || classByRef.get(classRef);
        if (!cls) throw new Error(`Section row ${row.rowNumber} references an unresolved class.`);
        const existing: any = await SectionModel.findOne({ schoolId: actor.schoolId, classId: cls._id, name: data.name }).session(session).lean();
        const section = existing || (await SectionModel.create([{
          ...data,
          _id: objectId(row.recordId),
          schoolId: actor.schoolId,
          organizationId: actor.schoolId,
          branchId: actor.schoolId,
          classId: cls._id,
          className: cls.name,
        }], { session }))[0].toObject();
        if (existing) skippedCounts.sections++; else createdCounts.sections++;
        sectionByKey.set(`${String(cls._id)}:${norm(section.name)}`, section);
        sectionByKey.set(`${norm(cls.name)}:${norm(section.name)}`, section);
      }

      for (const row of feeRows) {
        const data = row.data!;
        const classRef = norm(row.values.classRef || data.className);
        const cls = classByName.get(classRef) || classByRef.get(classRef);
        if (!cls) throw new Error(`Fee structure row ${row.rowNumber} references an unresolved class.`);
        const sectionName = norm(row.values.sectionRef || data.sectionName);
        const section = sectionName ? sectionByKey.get(`${String(cls._id)}:${sectionName}`) || sectionByKey.get(`${norm(cls.name)}:${sectionName}`) : null;
        if (sectionName && !section) throw new Error(`Fee structure row ${row.rowNumber} references an unresolved section.`);
        const existing: any = await FeeStructure.findOne({ schoolId: actor.schoolId, title: data.title, classId: cls._id, ...(section ? { sectionId: section._id } : {}) }).session(session).lean();
        const fee = existing || (await FeeStructure.create([{
          ...data,
          _id: objectId(row.recordId),
          schoolId: actor.schoolId,
          organizationId: actor.schoolId,
          branchId: actor.schoolId,
          classId: cls._id,
          className: cls.name,
          classCategoryName: cls.classCategoryName,
          ...(section ? { sectionId: section._id } : {}),
        }], { session }))[0].toObject();
        if (existing) skippedCounts.feeStructures++; else createdCounts.feeStructures++;
        const sourceRef = norm(row.values.title || data.title);
        if (sourceRef) feeByRef.set(sourceRef, fee);
        feeByRef.set(`${norm(cls.name)}:${sourceRef}`, fee);
      }

      for (const row of studentRows) {
        const data = row.data!;
        const classRef = norm(row.values.classRef || data.className);
        const cls = classByName.get(classRef) || classByRef.get(classRef);
        if (!cls) throw new Error(`Student row ${row.rowNumber} references an unresolved class.`);
        const sectionName = norm(row.values.sectionRef || data.sectionName);
        const section = sectionName ? sectionByKey.get(`${String(cls._id)}:${sectionName}`) || sectionByKey.get(`${norm(cls.name)}:${sectionName}`) : null;
        if (sectionName && !section) throw new Error(`Student row ${row.rowNumber} references an unresolved section.`);
        if (existingStudentIdSet.has(row.recordId)) {
          skippedCounts.students++;
          continue;
        }

        const sourceStudentId = String(row.values.studentId || "").trim();
        const sourceAdmissionNumber = String(row.values.admissionNumber || data.admissionNumber || "").trim();
        const assignedIdentity = studentIdentityByRecordId.get(row.recordId);
        if (!assignedIdentity) throw new Error(`Student row ${row.rowNumber} has no assigned permanent identity.`);
        const feeRef = norm(row.values.feeStructureRef || data.feeStructureRef);
        const fee = feeRef ? feeByRef.get(feeRef) || feeByRef.get(`${norm(cls.name)}:${feeRef}`) : null;
        const now = new Date();
        const studentDoc = {
          _id: objectId(row.recordId),
          schoolId: actor.schoolId,
          organizationId: actor.schoolId,
          branchId: actor.schoolId,
          name: data.name,
          nameUrdu: data.nameUrdu,
          nationality: data.nationality,
          religion: data.religion,
          bloodGroup: data.bloodGroup,
          placeOfBirth: data.placeOfBirth,
          previousSchool: data.previousSchool,
          previousClass: data.previousClass,
          permanentAddress: data.permanentAddress,
          billingAddress: data.billingAddress,
          medicalInformation: data.medicalInformation,
          allergies: data.allergies,
          supportRequirements: data.supportRequirements,
          bFormNumber: data.bFormNumber,
          dob: data.dob,
          gender: data.gender,
          studentId: assignedIdentity.studentId,
          admissionNumber: assignedIdentity.admissionNumber,
          ...(sourceStudentId && sourceStudentId !== assignedIdentity.studentId ? { sourceStudentId } : {}),
          ...(sourceAdmissionNumber && sourceAdmissionNumber !== assignedIdentity.admissionNumber ? { sourceAdmissionNumber } : {}),
          status: data.status || "ACTIVE",
          classId: cls._id,
          className: cls.name,
          classCategoryName: cls.classCategoryName,
          ...(section ? { sectionId: section._id, sectionName: section.name } : {}),
          rollNumber: data.rollNumber || "1",
          admissionDate: data.admissionDate || now,
          academicSessionId: sessionDoc._id,
          academicSessionName: sessionDoc.name,
          address: data.address || "Address on file",
          phone: data.phone,
          parentInfo: data.parentInfo,
          emergencyContact: data.emergencyContact,
          ...(fee ? { feeStructureId: fee._id, feeStructureTitle: fee.title } : {}),
          concessionType: data.concessionType,
          concessionValue: data.concessionValue ?? 0,
          concessionReason: data.concessionReason,
          feeStructureHistory: [],
          createdAt: now,
          updatedAt: now,
        };
        studentDocuments.push(studentDoc);
      }
    });
    console.log("Database transaction committed.");

    if (studentDocuments.length) {
      const db = mongoose.connection.db!;
      await db.collection("students").insertMany(studentDocuments, { ordered: true });
      createdCounts.students = studentDocuments.length;
      const cardOps = studentDocuments.map((student: any) => ({
        updateOne: {
          filter: { schoolId: actor.schoolId, kind: "student", subjectId: student._id },
          update: {
            $setOnInsert: {
              schoolId: actor.schoolId,
              organizationId: actor.schoolId,
              branchId: actor.schoolId,
              kind: "student",
              subjectId: student._id,
              status: "PENDING_APPROVAL",
              revision: 0,
              version: 0,
              createdAt: new Date(),
            },
            $set: { updatedAt: new Date() },
          },
          upsert: true,
        },
      }));
      await db.collection("identitycards").bulkWrite(cardOps, { ordered: false });
    }

    const finalRows = rows.map(row => {
      if (row.status !== "VALID") return row;
      row.status = "IMPORTED";
      row.data = null;
      row.credential = undefined;
      return row;
    });
    const finalSummary = summarizeRows(finalRows);
    await BulkImport.updateOne({ _id: job._id, schoolId: actor.schoolId, actorId: actor._id }, {
      $set: { status: "COMPLETED", rows: finalRows, summary: finalSummary, sheets: summary.sheets, processed: rows.length, message: "Direct tenant-scoped seed completed." },
    });

    await AuditLog.create({
      actorUserId: actor._id,
      actorName: actor.name || "School Administrator",
      actorEmail: actor.email,
      actorRole: "SCHOOL_ADMIN",
      schoolId: actor.schoolId,
      schoolName: school.name,
      action: "UNIVERSAL_BULK_IMPORT_DIRECT_SEED",
      resource: "master",
      details: JSON.stringify({ importId: String(job._id), createdCounts, skippedCounts, sourceRows: rows.length, duplicateRows: summary.duplicate }),
    }).catch(() => {});

    const finalCounts = {
      sessions: await AcademicSession.countDocuments({ schoolId: actor.schoolId }),
      classCategories: await ClassCategory.countDocuments({ schoolId: actor.schoolId }),
      classes: await ClassModel.countDocuments({ schoolId: actor.schoolId }),
      sections: await SectionModel.countDocuments({ schoolId: actor.schoolId }),
      students: await Student.countDocuments({ schoolId: actor.schoolId }),
      feeStructures: await FeeStructure.countDocuments({ schoolId: actor.schoolId }),
    };
    console.log(JSON.stringify({
      result: "COMPLETED",
      school: school.name,
      plan: school.plan,
      importId: String(job._id),
      backup: backup.file,
      backupCounts: backup.counts,
      workbook: { rows: rows.length, sheets: activeSheets, valid: summary.valid, duplicates: summary.duplicate, invalid: summary.invalid },
      createdCounts,
      skippedCounts,
      finalCounts,
      studentPlaceholderCells: studentRows.reduce((count, row) => count + Object.values(row.values || {}).filter(value => /placeholder|unavailable|not provided/i.test(String(value || ""))).length, 0),
    }));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch(error => {
  console.error("Direct school seed failed:", error?.message || error);
  process.exitCode = 1;
});
