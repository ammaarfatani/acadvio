import { SchoolService } from "./school.service";
import {
  defaultDocumentStyle,
  DocumentType,
} from "../../lib/document-templates";
import { randomUUID } from "crypto";
import { School } from "../models/school.model";
import { enqueueAdmitCardGeneration } from "./examAdmitCard.service";
import { examTimetableReadiness } from "./examTimetable.service";
import { persistMarks } from "./marksPersistence.service";
import { configuredGrade } from "./assessmentMath";
import mongoose from "mongoose";
import {
  ExamSchedule,
  ExamDefinition,
  GradingScale,
  MarksEntry,
  ProcessedResult,
  CertificateRecord,
} from "../models/exam.model";
import { Student } from "../models/student.model";
import { AuditLog } from "../models/auditLog.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { Subject } from "../models/subject.model";
import { AcademicSession } from "../models/academicSession.model";
import { StudentAttendance } from "../models/attendance.model";
import { TeachingAssignment } from "../models/teacherProfile.model";
import { ParentProfile } from "../models/parentProfile.model";
import { TeacherNotification } from "../models/teacherNotification.model";

export class ExamService {
  // 1. DEFAULT GRADING SCALE HELPER
  static getDefaultRules() {
    return [
      {
        grade: "A+",
        minPercentage: 90,
        maxPercentage: 100,
        remarks: "Outstanding",
      },
      {
        grade: "A",
        minPercentage: 80,
        maxPercentage: 89.99,
        remarks: "Excellent",
      },
      {
        grade: "B",
        minPercentage: 70,
        maxPercentage: 79.99,
        remarks: "Very Good",
      },
      { grade: "C", minPercentage: 60, maxPercentage: 69.99, remarks: "Good" },
      {
        grade: "D",
        minPercentage: 50,
        maxPercentage: 59.99,
        remarks: "Satisfactory",
      },
      {
        grade: "F",
        minPercentage: 0,
        maxPercentage: 49.99,
        remarks: "Needs Improvement",
      },
    ];
  }

  static calculateGrade(
    percentage: number,
    rules: Array<{
      grade: string;
      minPercentage: number;
      maxPercentage: number;
    }>,
  ) {
    return configuredGrade(percentage, rules);
  }

  // 2. DASHBOARD METRICS
  static async getDashboardMetrics(schoolId: string) {
    const today = new Date();
    const [
      totalExams,
      upcomingExams,
      activeExams,
      completedExams,
      candidateCount,
      marksEntriesCount,
      publishedResultsCount,
      recentLogs,
    ] = await Promise.all([
      ExamSchedule.countDocuments({ schoolId }),
      ExamSchedule.countDocuments({ schoolId, startDate: { $gt: today } }),
      ExamSchedule.countDocuments({
        schoolId,
        startDate: { $lte: today },
        endDate: { $gte: today },
      }),
      ExamSchedule.countDocuments({
        schoolId,
        status: { $in: ["PROCESSED", "PUBLISHED"] },
      }),
      Student.countDocuments({ schoolId, status: "ACTIVE" }),
      MarksEntry.countDocuments({ schoolId }),
      ProcessedResult.countDocuments({ schoolId, isPublished: true }),
      AuditLog.find({
        schoolId,
        action: { $regex: "^(EXAM|MARKS|CERTIFICATE)" },
      })
        .sort({ createdAt: -1 })
        .limit(8),
    ]);

    return {
      totalExams,
      upcomingExams,
      activeExams,
      completedExams,
      candidateCount,
      marksEntriesCount,
      publishedResultsCount,
      recentLogs,
    };
  }

  // 3. EXAM SCHEDULES
  static async getExams(schoolId: string) {
    return ExamSchedule.find({ schoolId }).sort({ startDate: -1 });
  }

  static async createExam(schoolId: string, data: any) {
    const classes = await ClassModel.find({
      schoolId,
      $or: [
        {
          _id: {
            $in: data.classes.filter((v: string) =>
              mongoose.Types.ObjectId.isValid(v),
            ),
          },
        },
        { name: { $in: data.classes } },
      ],
    });
    if (classes.length !== new Set(data.classes).size)
      throw {
        statusCode: 400,
        message: "Select classes belonging to this school.",
      };
    const requestedSections = [...new Set((data.sections || []).map(String))];
    const sections = requestedSections.length ? await SectionModel.find({ _id: { $in: requestedSections }, schoolId, classId: { $in: classes.map((c) => c._id) } }).select("_id classId") : [];
    if (sections.length !== requestedSections.length) throw { statusCode: 400, message: "Choose sections belonging to the selected examination classes." };
    const session = data.academicSessionId
      ? await AcademicSession.findOne({ _id: data.academicSessionId, schoolId })
      : await AcademicSession.findOne({ schoolId, isCurrent: true });
    if (!session)
      throw {
        statusCode: 400,
        message: "Select an academic session belonging to this school.",
      };
    const definition = data.examDefinitionId ? await ExamDefinition.findOne({ _id: data.examDefinitionId, schoolId, academicSessionId: session._id, status: "ACTIVE" }) : null;
    if (data.examDefinitionId && !definition) throw { statusCode: 400, message: "Choose an active examination configured for the selected academic session." };
    const subjects = await Subject.find({
      schoolId,
      classId: { $in: classes.map((c) => c._id) },
    }).select("_id");
    data = {
      ...data,
      title: String(data.title || definition?.name || "").trim(),
      term: data.term || definition?.type || undefined,
      classes: classes.map((c) => String(c._id)),
      sections: sections.map((section) => String(section._id)),
      subjects: subjects.map((s) => String(s._id)),
      academicSessionId: session._id,
    };
    const academicSessionName = session.name;

    const exam = await ExamSchedule.create({
      ...data,
      schoolId,
      academicSessionName: academicSessionName || "Current Session",
      status: "DRAFT",
    });

    await AuditLog.create({
      schoolId,
      action: "EXAM_SCHEDULE_CREATED",
      performedByName: "Examination Staff",
      details: `Created examination schedule for "${exam.title}".`,
    });

    // Queue draft card creation immediately; branch-local work continues in bounded batches.
    await enqueueAdmitCardGeneration(schoolId, String(exam._id));

    return exam;
  }

  static async finalizeExamSchedule(schoolId: string, examId: string, actorName: string) {
    const exam: any = await ExamSchedule.findOne({ _id: examId, schoolId });
    if (!exam) throw { statusCode: 404, message: "Examination not found." };
      const subjectRows = await Subject.find({ schoolId, classId: { $in: exam.classes } }).select("classId").lean();
      const configuredClasses = new Set(subjectRows.map((subject: any) => String(subject.classId)));
      const missingClassIds = exam.classes.filter((id: string) => !configuredClasses.has(String(id)));
      if (missingClassIds.length) {
        const missingClasses: any[] = await ClassModel.find({ _id: { $in: missingClassIds }, schoolId }).select("name").lean();
        throw { statusCode: 409, message: `Subjects are not configured for: ${missingClasses.map((item) => item.name).join(", ")}. Add the class subjects or remove those classes, then try finalizing again.`, details: { missingClasses } };
      }
      const readiness = await examTimetableReadiness(schoolId, examId);
      if (!readiness.ready) throw { statusCode: 409, message: `Complete the examination timetable before finalizing. ${readiness.missing.length} paper(s) are missing.`, details: readiness };
      if (exam.status === "DRAFT") {
        exam.status = "SCHEDULED"; await exam.save();
        const assignments: any[] = await TeachingAssignment.find({schoolId,academicSessionId:exam.academicSessionId,status:"ACTIVE",classId:{$in:exam.classes}}).select("teacherUserId classId sectionId subjectId").lean();
        const teacherIds=[...new Set(assignments.map(assignment=>String(assignment.teacherUserId)))];
        for(const teacherUserId of teacherIds)await TeacherNotification.updateOne({schoolId,teacherUserId,dedupeKey:`exam-published:${examId}`},{$setOnInsert:{schoolId,teacherUserId,dedupeKey:`exam-published:${examId}`,title:`${exam.title} timetable published`,message:"Your assigned examination papers are available in My Examination Schedule.",href:"/teacher/examinations",isRead:false}},{upsert:true});
        const eligibleStudents:any[]=await Student.find({schoolId,classId:{$in:exam.classes},...(exam.sections?.length?{sectionId:{$in:exam.sections}}:{})}).select("_id").lean();
        const parents:any[]=await ParentProfile.find({schoolId,studentIds:{$in:eligibleStudents.map(student=>student._id)}}).select("userId studentIds").lean();
        const eligibleIds=new Set(eligibleStudents.map(student=>String(student._id)));
        for(const parent of parents)for(const studentId of parent.studentIds.map(String).filter((id:string)=>eligibleIds.has(id)))await TeacherNotification.updateOne({schoolId,teacherUserId:parent.userId,dedupeKey:`exam-published:${examId}:${studentId}`},{$setOnInsert:{schoolId,teacherUserId:parent.userId,studentId,dedupeKey:`exam-published:${examId}:${studentId}`,title:`${exam.title} timetable published`,message:"Your child's examination timetable is available in Academics.",href:"/parent/academics",isRead:false}},{upsert:true});
      }
    await AuditLog.create({ schoolId, action: "EXAM_SCHEDULE_FINALIZED", performedByName: actorName, details: `Finalized examination schedule ${exam.title}; draft admit cards may now be published.` });
    return exam;
  }

  // 4. GRADING SCALE CONFIGURATION
  static async getGradingScale(schoolId: string) {
    let scale = await GradingScale.findOne({ schoolId });
    if (!scale) {
      scale = await GradingScale.create({
        schoolId,
        title: "Standard School Grading Scale",
        rules: this.getDefaultRules(),
        isDefault: true,
      });
    }
    return scale;
  }

  static async updateGradingScale(schoolId: string, rules: any[]) {
    const scale = await GradingScale.findOneAndUpdate(
      { schoolId },
      { $set: { rules, isDefault: false } },
      { upsert: true, new: true },
    );
    return scale;
  }

  // 5. MARKS LOOKUP
  static async getMarks(
    schoolId: string,
    examId?: string,
    classId?: string,
    subjectId?: string,
    sectionId?: string,
  ) {
    const query: any = { schoolId };
    if (examId && mongoose.Types.ObjectId.isValid(examId))
      query.examId = examId;
    if (classId && mongoose.Types.ObjectId.isValid(classId))
      query.classId = classId;
    if (subjectId && mongoose.Types.ObjectId.isValid(subjectId))
      query.subjectId = subjectId;

    const entries = await MarksEntry.find(query).sort({ createdAt: -1 });

    if (sectionId && mongoose.Types.ObjectId.isValid(sectionId)) {
      const sectionStudents = await Student.find({
        schoolId,
        classId,
        sectionId,
        status: "ACTIVE",
      }).select("_id");
      const sectionStudentIds = new Set(
        sectionStudents.map((s) => s._id.toString()),
      );

      return entries.map((entry) => {
        const doc = entry.toObject();
        doc.records = doc.records.filter((r: any) =>
          sectionStudentIds.has(r.studentId.toString()),
        );
        return doc;
      });
    }

    return entries;
  }

  // 6. MARKS ENTRY & AUDIT
  static async saveMarksEntry(
    schoolId: string,
    data: {
      examId: string;
      classId: string;
      subjectId: string;
      subjectName?: string;
      maxMarks: number;
      passingMarks?: number;
      records: Array<{
        studentId: string;
        studentName?: string;
        rollNumber?: string;
        obtainedMarks: number;
        remarks?: string;
        isAbsent?: boolean;
      }>;
    },
    userName: string,
  ) {
    const exam = await ExamSchedule.findOne({ _id: data.examId, schoolId });
    if (!exam) throw { statusCode: 404, message: "Exam not found." };
    if (!exam.classes.includes(data.classId))
      throw {
        statusCode: 400,
        message: "This class is not included in the examination.",
      };
    const examTitle = exam ? exam.title : "Exam Session";

    const linkedClass = await ClassModel.findOne({
      _id: data.classId,
      schoolId,
    }).select("name");
    const className = linkedClass ? linkedClass.name : "Class";

    const subject = await Subject.findOne({
      _id: data.subjectId,
      schoolId,
      classId: data.classId,
    }).select("name");
    const subjectName = subject?.name || "Subject";

    if (!linkedClass || !subject)
      throw { statusCode: 400, message: "Select a valid class subject." };
    const scale = await this.getGradingScale(schoolId);

    // Populate student names and roll numbers if missing
    const studentIds = data.records.map((r) => r.studentId);
    const studentsMap = new Map<string, any>();
    if (studentIds.length > 0) {
      const studentDocs = await Student.find({
        _id: { $in: studentIds },
        schoolId,
        classId: data.classId,
      }).select("name rollNumber");
      studentDocs.forEach((s) => studentsMap.set(s._id.toString(), s));
    }

    if (
      studentsMap.size !== new Set(studentIds).size ||
      new Set(studentIds).size !== studentIds.length
    )
      throw {
        statusCode: 400,
        message:
          "Every student must belong to this class and appear only once.",
      };
    const processedRecords = data.records.map((r: any) => {
      const sDoc = studentsMap.get(r.studentId.toString());
      const studentName = sDoc.name;
      const rollNumber = sDoc.rollNumber;

      const obtainedMarks = r.isAbsent ? 0 : Number(r.obtainedMarks);
      if (
        !Number.isFinite(obtainedMarks) ||
        obtainedMarks < 0 ||
        obtainedMarks > data.maxMarks
      )
        throw {
          statusCode: 400,
          message: "Marks must be within the subject maximum.",
        };
      const pct = data.maxMarks > 0 ? (obtainedMarks / data.maxMarks) * 100 : 0;
      const grade = r.isAbsent ? "F" : this.calculateGrade(pct, scale.rules);

      return {
        studentId: r.studentId,
        studentName,
        rollNumber,
        obtainedMarks,
        grade,
        remarks: r.remarks || (r.isAbsent ? "Absent" : ""),
        isAbsent: Boolean(r.isAbsent),
      };
    });

    const doc = await persistMarks(
      schoolId,
      {
        schoolId,
        examId: data.examId,
        examTitle,
        classId: data.classId,
        className,
        subjectId: data.subjectId,
        subjectName,
        maxMarks: data.maxMarks,
        passingMarks: data.passingMarks ?? 33,
        enteredByTeacherName: userName,
        status: "SUBMITTED",
      },
      processedRecords,
    );

    await AuditLog.create({
      schoolId,
      action: "MARKS_ENTRY_UPDATED",
      performedByName: userName,
      details: `Marks saved for ${subjectName} (${className}) - ${processedRecords.length} student records.`,
    });

    return doc;
  }

  // 7. RESULT PROCESSING & MERIT RANK COMPUTATION
  static async processResults(
    schoolId: string,
    examId: string,
    classId: string,
    userName: string,
    dbSession?: mongoose.ClientSession,
  ) {

    if (!dbSession) {
      const tx = await mongoose.startSession();
      let result: any;
      try {
        await tx.withTransaction(async () => {
          await School.updateOne(
            { _id: schoolId },
            { $inc: { academicRevision: 1 } },
            { session: tx },
          );
          result = await this.processResults(
            schoolId,
            examId,
            classId,
            userName,
            tx,
          );
        });
        return result;
      } finally {
        await tx.endSession();
      }
    }
    const exam = await ExamSchedule.findOne({ _id: examId, schoolId }).session(
      dbSession,
    );
    if (!exam) throw { statusCode: 404, message: "Exam session not found." };

    const marksEntries = await MarksEntry.find({
      schoolId,
      examId,
      classId,
      status: { $ne: "DRAFT" },
    }).session(dbSession);
    if (marksEntries.length === 0) {
      throw {
        statusCode: 400,
        message: "No marks entries found for this class and exam session.",
      };
    }

    const scale = await this.getGradingScale(schoolId);
    const students = await Student.find({
      schoolId,
      classId,
      status: "ACTIVE",
      ...(exam.academicSessionId
        ? {
            $or: [
              { academicSessionId: exam.academicSessionId },
              { academicSessionId: null },
            ],
          }
        : {}),
    }).session(dbSession);

    // Pre-calculate student attendance percentage if attendance records exist
    const attendanceRecords = await StudentAttendance.find({
      schoolId,
      classId,
    }).session(dbSession);
    const attendanceMap = new Map<string, { present: number; total: number }>();

    attendanceRecords.forEach((att: any) => {
      att.records.forEach((rec: any) => {
        const sId = rec.studentId.toString();
        const curr = attendanceMap.get(sId) || { present: 0, total: 0 };
        curr.total += 1;
        if (rec.status === "PRESENT" || rec.status === "LATE")
          curr.present += 1;
        attendanceMap.set(sId, curr);
      });
    });

    const classSubjects = await Subject.find({ schoolId, classId })
      .sort({ name: 1 })
      .session(dbSession);
    const studentResults: any[] = [];

    for (const student of students) {
      let studentTotalMax = 0;
      let studentTotalObtained = 0;
      const subjectScores: any[] = [];
      let isAnySubjectFailed = false;

      let pending = false;
      for (const subject of classSubjects) {
        const entry = marksEntries.find(
          (e) => String(e.subjectId) === String(subject._id),
        );
        const studentRec = entry?.records.find(
          (r: any) => String(r.studentId) === String(student._id),
        );
        const max = entry?.maxMarks ?? subject.totalMarks ?? 100;
        studentTotalMax += max;
        if (!studentRec) {
          pending = true;
          subjectScores.push({
            subjectId: subject._id,
            subjectName: subject.name,
            maxMarks: max,
            obtainedMarks: null,
            grade: "PENDING",
            remarks: "Marks not entered",
          });
          continue;
        }
        const obtained = studentRec.isAbsent ? 0 : studentRec.obtainedMarks;
        const pct = max > 0 ? (obtained / max) * 100 : 0;
        const grade = studentRec.isAbsent
          ? "ABSENT"
          : this.calculateGrade(pct, scale.rules);
        if (
          studentRec.isAbsent ||
          obtained < (entry?.passingMarks ?? subject.passingMarks ?? 33)
        )
          isAnySubjectFailed = true;
        studentTotalObtained += obtained;
        subjectScores.push({
          subjectId: subject._id,
          subjectName: subject.name,
          maxMarks: max,
          obtainedMarks: obtained,
          grade,
          isAbsent: !!studentRec.isAbsent,
          remarks: studentRec.isAbsent ? "Absent" : studentRec.remarks || "",
        });
      }
      const overallPct = pending
        ? null
        : studentTotalMax > 0
          ? Number(((studentTotalObtained / studentTotalMax) * 100).toFixed(2))
          : null;
      const overallGrade =
        overallPct === null
          ? "PENDING"
          : this.calculateGrade(overallPct, scale.rules);
      const status =
        pending || overallPct === null
          ? "PENDING"
          : isAnySubjectFailed
            ? "FAILED"
            : "PASSED";
      const attStats = attendanceMap.get(String(student._id));
      const attendancePercentage = attStats?.total
        ? Number(((attStats.present / attStats.total) * 100).toFixed(1))
        : undefined;

      studentResults.push({
        schoolId,
        examId,
        examTitle: exam.title,
        classId,
        className: student.className || "Class",
        studentId: student._id,
        studentName: student.name,
        rollNumber: student.rollNumber,
        admissionNumber: student.admissionNumber,
        subjectScores,
        totalMaxMarks: studentTotalMax,
        totalObtainedMarks: studentTotalObtained,
        percentage: overallPct,
        overallGrade,
        status,
        attendancePercentage,
        isPublished: false,
        needsProcessing: false,
      });
    }

    // Compute Merit Position Ranks
    studentResults.sort((a, b) => (b.percentage ?? -1) - (a.percentage ?? -1));
    let rank = 0;
    studentResults.forEach((res) => {
      res.rank = res.status === "PENDING" ? undefined : ++rank;
    });

    // Save Processed Results
    for (const resData of studentResults) {
      await ProcessedResult.findOneAndUpdate(
        { schoolId, examId, studentId: resData.studentId },
        { $set: resData },
        { upsert: true, new: true, session: dbSession },
      );
    }

    exam.status = "PROCESSED";
    await exam.save({ session: dbSession });

    await AuditLog.create(
      [
        {
          schoolId,
          action: "EXAM_RESULTS_PROCESSED",
          performedByName: userName,
          details: `Processed & ranked results for ${exam.title} (${studentResults.length} students ranked).`,
        },
      ],
      { session: dbSession },
    );

    return {
      count: studentResults.length,
      message: `Processed & ranked results for ${studentResults.length} students.`,
    };
  }

  static async getResults(schoolId: string, examId?: string, classId?: string) {
    const query: any = { schoolId };
    if (examId && mongoose.Types.ObjectId.isValid(examId))
      query.examId = examId;
    if (classId && mongoose.Types.ObjectId.isValid(classId))
      query.classId = classId;

    let results = await ProcessedResult.find(query).sort({
      rank: 1,
      percentage: -1,
    });

    return results;
  }

  // 8. RESULT PUBLISHING & UNPUBLISHING
  static async publishResults(
    schoolId: string,
    examId: string,
    classId: string,
    publish: boolean,
    userName: string,
    dbSession?: mongoose.ClientSession,
  ) {
    if (!dbSession) {
      const tx = await mongoose.startSession();
      let result: any;
      try {
        await tx.withTransaction(async () => {
          await School.updateOne(
            { _id: schoolId },
            { $inc: { academicRevision: 1 } },
            { session: tx },
          );
          result = await this.publishResults(
            schoolId,
            examId,
            classId,
            publish,
            userName,
            tx,
          );
        });
        return result;
      } finally {
        await tx.endSession();
      }
    }
    const selectedExam = await ExamSchedule.findOne({
      _id: examId,
      schoolId,
      classes: classId,
    }).session(dbSession);
    if (!selectedExam)
      throw { statusCode: 404, message: "Examination class not found." };
    if (
      publish &&
      !(await ProcessedResult.exists({
        schoolId,
        examId,
        classId,
        status: { $ne: "PENDING" },
        needsProcessing: { $ne: true },
      }).session(dbSession))
    )
      throw {
        statusCode: 409,
        message:
          "No complete processed results are ready to publish. Process pending or changed marks first.",
      };
    await ProcessedResult.updateMany(
      {
        schoolId,
        examId,
        classId,
        ...(publish
          ? { status: { $ne: "PENDING" }, needsProcessing: { $ne: true } }
          : {}),
      },
      {
        $set: {
          isPublished: publish,
          publishedAt: publish ? new Date() : null,
        },
      },
      { session: dbSession },
    );

    const exam = await ExamSchedule.findOne({ _id: examId, schoolId }).session(
      dbSession,
    );
    if (exam) {
      exam.status = publish ? "PUBLISHED" : "PROCESSED";
      exam.publishedAt = publish ? new Date() : undefined;
      exam.publishedByUserName = userName;
      await exam.save({ session: dbSession });
    }

    await AuditLog.create(
      [
        {
          schoolId,
          action: publish
            ? "EXAM_RESULTS_PUBLISHED"
            : "EXAM_RESULTS_UNPUBLISHED",
          performedByName: userName,
          details: `${publish ? "Published" : "Unpublished"} results for ${exam?.title || "Exam Session"}.`,
        },
      ],
      { session: dbSession },
    );

    return { status: publish ? "PUBLISHED" : "UNPUBLISHED" };
  }

  // 9. TABULATION SHEET MATRIX GENERATOR
  static async getTabulationSheet(
    schoolId: string,
    examId: string,
    classId: string,
  ) {
    const [
      exam,
      linkedClass,
      subjects,
      students,
      marksEntries,
      processedResults,
    ] = await Promise.all([
      ExamSchedule.findOne({ _id: examId, schoolId }),
      ClassModel.findOne({ _id: classId, schoolId }),
      Subject.find({ schoolId, classId }),
      Student.find({ schoolId, classId, status: "ACTIVE" }).sort({
        rollNumber: 1,
      }),
      MarksEntry.find({ schoolId, examId, classId }),
      ProcessedResult.find({ schoolId, examId, classId }),
    ]);

    const processedMap = new Map<string, any>();
    processedResults.forEach((pr) =>
      processedMap.set(pr.studentId.toString(), pr),
    );

    const rows = students.map((student) => {
      const sId = student._id.toString();
      const pr = processedMap.get(sId);
      const subjectMarks: Record<
        string,
        { obtained: number; max: number; grade: string }
      > = {};

      subjects.forEach((subj) => {
        const subId = subj._id.toString();
        const entry = marksEntries.find(
          (me) => me.subjectId.toString() === subId,
        );
        if (entry) {
          const rec = entry.records.find(
            (r: any) => r.studentId.toString() === sId,
          );
          if (rec) {
            subjectMarks[subId] = {
              obtained: rec.obtainedMarks,
              max: entry.maxMarks,
              grade: rec.grade || "F",
            };
          }
        }
      });

      return {
        studentId: student._id,
        studentName: student.name,
        rollNumber: student.rollNumber,
        admissionNumber: student.admissionNumber,
        subjectMarks,
        totalObtained: pr ? pr.totalObtainedMarks : 0,
        totalMax: pr ? pr.totalMaxMarks : 0,
        percentage: pr ? pr.percentage : null,
        grade: pr ? pr.overallGrade : "—",
        rank: pr ? pr.rank : "—",
        status: pr ? pr.status : "PENDING",
      };
    });

    return {
      examTitle: exam ? exam.title : "Exam Session",
      className: linkedClass ? linkedClass.name : "Class",
      subjects: subjects.map((s) => ({
        _id: s._id,
        name: s.name,
        code: s.code,
      })),
      rows,
    };
  }

  // 10. RESULT PERFORMANCE ANALYTICS
  static async getAnalytics(
    schoolId: string,
    examId?: string,
    classId?: string,
  ) {
    const query: any = { schoolId, status: { $ne: "PENDING" } };
    if (examId && mongoose.Types.ObjectId.isValid(examId))
      query.examId = examId;
    if (classId && mongoose.Types.ObjectId.isValid(classId))
      query.classId = classId;

    const results = await ProcessedResult.find(query);
    if (results.length === 0) {
      return {
        totalStudents: 0,
        passedCount: 0,
        failedCount: 0,
        passPercentage: 0,
        classAverage: 0,
        highestMarks: 0,
        lowestMarks: 0,
        gradeDistribution: {},
      };
    }

    const totalStudents = results.length;
    const passedCount = results.filter(
      (r) => r.status === "PASSED" || r.status === "PROMOTED",
    ).length;
    const failedCount = totalStudents - passedCount;
    const passPercentage = Number(
      ((passedCount / totalStudents) * 100).toFixed(1),
    );

    const totalObtainedSum = results.reduce(
      (sum, r) => sum + r.totalObtainedMarks,
      0,
    );
    const totalMaxSum = results.reduce((sum, r) => sum + r.totalMaxMarks, 0);
    const classAverage =
      totalMaxSum > 0
        ? Number(((totalObtainedSum / totalMaxSum) * 100).toFixed(1))
        : 0;

    const highestMarks = Math.max(...results.map((r) => r.totalObtainedMarks));
    const lowestMarks = Math.min(...results.map((r) => r.totalObtainedMarks));

    const gradeDistribution: Record<string, number> = {};
    results.forEach((r) => {
      const g = r.overallGrade || "F";
      gradeDistribution[g] = (gradeDistribution[g] || 0) + 1;
    });

    return {
      totalStudents,
      passedCount,
      failedCount,
      passPercentage,
      classAverage,
      highestMarks,
      lowestMarks,
      gradeDistribution,
    };
  }

  // 11. CERTIFICATES MANAGEMENT
  static async getCertificates(schoolId: string) {
    return CertificateRecord.find({ schoolId }).sort({ issueDate: -1 });
  }

  static async issueClassCertificates(
    schoolId: string,
    input: {
      issueDate?:string;
      examId?:string;
      classId: string;
      studentIds?: string[];
      type: "BONAFIDE" | "CHARACTER" | "LEAVING" | "TRANSFER" | "RESULT";
      reason?: string;
      conductRemarks?: string;
      requestId: string;
      onlyIfMissing?: boolean;
    },
    userName: string,
  ) {
    const tx = await mongoose.startSession();
    let certificates: any[] = [];
    try {
      await tx.withTransaction(async () => {
        if (
          !(await ClassModel.findOne({ _id: input.classId, schoolId }).session(
            tx,
          ))
        )
          throw {
            statusCode: 404,
            message: "Selected class was not found in this school.",
          };
        const students = await Student.find({
          schoolId,
          classId: input.classId,
          status: { $ne: "ARCHIVED" },
          ...(input.studentIds ? { _id: { $in: input.studentIds } } : {}),
        })
          .select("_id")
          .sort({ _id: 1 })
          .session(tx);
        if (!students.length)
          throw {
            statusCode: 400,
            message: "No eligible students in this class.",
          };
        if (input.studentIds && students.length !== input.studentIds.length)
          throw {
            statusCode: 400,
            message:
              "Every selected student must belong to the selected class and school.",
          };
        if (students.length > 500)
          throw {
            statusCode: 400,
            message:
              "Issue up to 500 students per batch using selected students.",
          };
        // Serialize missing-only issuance per class so concurrent administrators
        // reuse the first issued certificate instead of creating duplicate records.
        if (input.onlyIfMissing)
          await ClassModel.updateOne(
            { _id: input.classId, schoolId },
            { $inc: { __v: 1 } },
            { session: tx },
          );
        certificates = [];
        for (const student of students) {
          if (input.onlyIfMissing) {
            const issued = await CertificateRecord.findOne({
              schoolId,
              studentId: student._id,
              type: input.type,
            })
              .sort({ issueDate: -1, _id: -1 })
              .session(tx);
            if (issued) {
              certificates.push(issued);
              continue;
            }
          }
          certificates.push(
            await this.issueCertificate(
              schoolId,
              {
                type: input.type,
                issueDate:input.issueDate,
                examId:input.examId,
                classId: input.classId,
                studentId: String(student._id),
                reason: input.reason,
                conductRemarks: input.conductRemarks,
                issuanceKey: input.requestId + ":" + student._id,
              },
              userName,
              tx,
            ),
          );
        }
      });
      return certificates;
    } catch (error: any) {
      if (error.code === 11000)
        throw {
          statusCode: 409,
          message:
            "This batch is already being issued. Retry the same request to retrieve its certificates.",
        };
      throw error;
    } finally {
      await tx.endSession();
    }
  }

  static async issueCertificate(
    schoolId: string,
    data: {
      issueDate?: string;
      examId?: string;
      issuanceKey?: string;
      type: "BONAFIDE" | "CHARACTER" | "LEAVING" | "TRANSFER" | "RESULT";
      studentId: string;
      classId?: string;
      studentName?: string;
      rollNumber?: string;
      className?: string;
      session?: string;
      reason?: string;
      conductRemarks?: string;
    },
    userName: string,
    dbSession?: mongoose.ClientSession,
  ) {
    if(!dbSession){const tx=await mongoose.startSession();try{let issued:any;await tx.withTransaction(async()=>{issued=await this.issueCertificate(schoolId,data,userName,tx)});return issued;}finally{await tx.endSession()}}
    if (data.issuanceKey) {
      const existing = await CertificateRecord.findOne({
        schoolId,
        issuanceKey: data.issuanceKey,
      }).session(dbSession || null);
      if (existing) {
        if (
          existing.type !== data.type ||
          String(existing.studentId) !== data.studentId ||
          (existing.reason || "") !== (data.reason || "") ||
          (existing.conductRemarks || "") !== (data.conductRemarks || "")
          || (data.issueDate&&new Date(existing.issueDate).toISOString().slice(0,10)!==data.issueDate)
          || (data.examId&&String(existing.documentSnapshot?.exam?._id||"")!==data.examId)
        )
          throw {
            statusCode: 409,
            message:
              "This issuance request was already used with different certificate details. Start a new batch.",
          };
        return existing;
      }
    }
    const student = await Student.findOne({ _id: data.studentId, schoolId })
      .select("+photoStorageId")
      .session(dbSession || null);
    if (!student)
      throw {
        statusCode: 404,
        message:
          "Selected student record not found in database for this school.",
      };

    if (data.classId && String(student.classId) !== String(data.classId)) {
      throw {
        statusCode: 400,
        message: "Selected student does not belong to the selected class.",
      };
    }

    if (!student.rollNumber || !student.className)
      throw {
        statusCode: 400,
        message: `${student.name} needs a class and roll number before a certificate can be issued.`,
      };
    if(data.type==="CHARACTER"&&(!data.conductRemarks||data.conductRemarks.trim().length<3))throw {statusCode:400,message:"Enter the school's authorized conduct remarks for a character certificate."};

    const issuedAt=data.issueDate?new Date(data.issueDate+"T12:00:00Z"):new Date();
    if(data.issueDate&&(!/^\d{4}-\d{2}-\d{2}$/.test(data.issueDate)||Number.isNaN(issuedAt.getTime())||issuedAt.toISOString().slice(0,10)!==data.issueDate))throw {statusCode:400,message:"Enter a valid certificate issue date."};
    const certNo = `CERT-${data.type.slice(0, 3)}-${issuedAt.getUTCFullYear()}-${randomUUID().replace(/-/g, "").slice(0, 20).toUpperCase()}`;
    const currentSession = await AcademicSession.findOne({
      schoolId,
      isCurrent: true,
    }).select("name");

    const schoolProfile: any = await SchoolService.getSchoolProfile(schoolId);
    let result:any,exam:any;
    if(data.type==="RESULT"){
      if(!data.examId)throw {statusCode:400,message:"Select an examination with a published student result."};
      result=await ProcessedResult.findOne({schoolId,examId:data.examId,studentId:student._id,isPublished:true,needsProcessing:{$ne:true},status:{$ne:"PENDING"}}).session(dbSession||null).lean();
      exam=await ExamSchedule.findOne({_id:data.examId,schoolId}).session(dbSession||null).lean();
      if(!result||!exam||String(result.classId)!==String(student.classId)||!result.subjectScores?.length||result.subjectScores.some((r:any)=>r.obtainedMarks==null)||result.percentage==null)throw {statusCode:400,message:"A complete, current published result for the student's class is required. Process and publish the student result first."};
    }
    const category: DocumentType = (
      {
        BONAFIDE: "bonafide",
        CHARACTER: "character",
        LEAVING: "leaving",
        TRANSFER: "transfer",
        RESULT: "report-card",
      } as const
    )[data.type];
    const snapshotStudent: any = student.toObject();
    snapshotStudent.academicSessionName ||= currentSession?.name;
    const photoStorageId = snapshotStudent.photoStorageId;
    delete snapshotStudent.photoStorageId;
    delete snapshotStudent.documents;
    const documentSnapshot = {
      type: category,
      style:
        schoolProfile.documentSettings?.templates?.[category] ||
        defaultDocumentStyle(category),
      school: {
        name: schoolProfile.name,
        address: schoolProfile.address,
        phone: schoolProfile.phone,
        email: schoolProfile.email,
        logoUrl: schoolProfile.logoUrl,
        ...schoolProfile.documentSettings?.branding,
      },
      student: snapshotStudent,
      photoStorageId,
      photoStudentId: student._id,
      photoSchoolId: schoolId,
      generatedAt: new Date(),
      ...(result?{result,exam}:{}),
    };
    const [cert] = await CertificateRecord.create(
      [
        {
          issuanceKey: data.issuanceKey,
          verificationId: randomUUID().replace(/-/g,"")+randomUUID().replace(/-/g,""),
          numberProtected:true,
          status:"ISSUED",
          history:[{action:"ISSUED",at:new Date(),by:userName}],
          schoolId,
          documentSnapshot,
          certificateNumber: certNo,
          type: data.type,
          studentId: student._id,
          studentName: student.name,
          rollNumber: student.rollNumber,
          admissionNumber: student.admissionNumber,
          className: student.className,
          session:
            student.academicSessionName ||
            currentSession?.name ||
            "Not recorded",
          issueDate: issuedAt,
          reason: data.reason,
          conductRemarks: data.conductRemarks,
          issuedByUserName: userName,
        },
      ],
      { session: dbSession },
    );

    await AuditLog.create(
      [
        {
          schoolId,
          action: "CERTIFICATE_ISSUED",
          performedByName: userName,
          details: `Issued ${data.type} Certificate (${certNo}) for ${student.name}.`,
        },
      ],
      { session: dbSession },
    );

    return cert;
  }
}
