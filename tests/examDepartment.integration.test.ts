import assert from "node:assert/strict";
import test from "node:test";

const enabled = process.env.RUN_EXAM_DEPARTMENT_DB_TESTS === "1";

test("isolated examination lifecycle: custom definition, draft, cards, bulk publish, parent view and PDF", { skip: !enabled }, async () => {
  const uri = process.env.MONGODB_URI || "";
  assert.equal(uri, "mongodb://127.0.0.1:27017/acadivo_exam_audit_tmp", "This integration test may only use its explicitly named local test database.");
  process.env.JWT_ACCESS_SECRET ||= "local-exam-audit-access-secret-only-0001";
  process.env.JWT_REFRESH_SECRET ||= "local-exam-audit-refresh-secret-only-0002";

  const mongoose = (await import("mongoose")).default;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  const database = mongoose.connection.db!;
  const existingCollections = await database.listCollections().toArray();
  assert.equal(existingCollections.length, 0, "Refusing to use a non-empty test database.");

  try {
    const [{ School }, { AcademicSession }, { ClassModel, SectionModel }, { ClassCategory }, { Subject }, { Student }, { ExamDefinition, ExamSchedule, ExamTimetable }, { ExamAdmitCard }, { ExamService }, admitCards, timetable] = await Promise.all([
      import("../src/server/models/school.model"),
      import("../src/server/models/academicSession.model"),
      import("../src/server/models/classSection.model"),
      import("../src/server/models/classCategory.model"),
      import("../src/server/models/subject.model"),
      import("../src/server/models/student.model"),
      import("../src/server/models/exam.model"),
      import("../src/server/models/examAdmitCard.model"),
      import("../src/server/services/exam.service"),
      import("../src/server/services/examAdmitCard.service"),
      import("../src/server/services/examTimetable.service"),
    ]);

    const school = await School.create({
      name: "Exam Audit Synthetic School",
      code: "exam-audit-synthetic",
      email: "exam-audit-synthetic@example.invalid",
      phone: "+923000000001",
      address: "Local test fixture",
      studentCountRange: "1-250",
      teacherCount: 1,
      plan: "PROFESSIONAL",
      registrationType: "paid",
      status: "ACTIVE",
    });
    const schoolId = String(school._id);
    const session = await AcademicSession.create({ schoolId, name: "Audit Session 2026", startDate: new Date("2026-01-01"), endDate: new Date("2026-12-31"), isCurrent: true });
    const category = await ClassCategory.create({ schoolId, name: "Audit Classes", displayOrder: 1, status: "ACTIVE" });
    const klass = await ClassModel.create({ schoolId, name: "Synthetic Class", code: "AUDIT-1", numericLevel: 1, classCategoryId: category._id });
    const section = await SectionModel.create({ schoolId, classId: klass._id, className: klass.name, name: "A", capacity: 300 });
    const subject = await Subject.create({ schoolId, classId: klass._id, className: klass.name, name: "Mathematics", code: "AUDIT-MATH", totalMarks: 100, passingMarks: 33 });
    const definition = await ExamDefinition.create({ schoolId, academicSessionId: session._id, name: "Monthly Test", shortName: "MT", type: "Monthly Test", displayOrder: 0, status: "ACTIVE" });

    const students = Array.from({ length: 250 }, (_, index) => ({
      schoolId,
      studentId: `AUDIT-STU-${String(index + 1).padStart(4, "0")}`,
      admissionNumber: `AUDIT-ADM-${String(index + 1).padStart(4, "0")}`,
      name: `Synthetic Student ${String(index + 1).padStart(3, "0")}`,
      dob: new Date("2015-01-01"),
      gender: index % 2 ? "Female" : "Male",
      classId: klass._id,
      className: klass.name,
      sectionId: section._id,
      sectionName: section.name,
      rollNumber: String(index + 1),
      admissionDate: new Date("2025-09-01"),
      academicSessionId: session._id,
      academicSessionName: session.name,
      address: "Local test fixture",
      parentInfo: { fatherName: "Synthetic Parent", fatherPhone: "+923000000002" },
      emergencyContact: { name: "Synthetic Contact", phone: "+923000000003", relation: "Parent" },
      status: "ACTIVE",
    }));
    await Student.insertMany(students);

    const exam = await ExamService.createExam(schoolId, {
      examDefinitionId: String(definition._id),
      academicSessionId: String(session._id),
      classes: [String(klass._id)],
      sections: [String(section._id)],
      startDate: "2026-12-01",
      endDate: "2026-12-10",
    });
    assert.equal(exam.title, "Monthly Test");
    assert.equal(String(exam.examDefinitionId), String(definition._id));
    assert.equal(exam.term, "Monthly Test");
    assert.equal(exam.status, "DRAFT");

    let job: any = null;
    for (let attempt = 0; attempt < 80; attempt++) {
      job = await admitCards.admitCardJob(schoolId, String(exam._id));
      if (job?.status === "COMPLETE" || job?.status === "FAILED") break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    assert.equal(job?.status, "COMPLETE", job?.lastError || "Admit-card generation job did not complete.");
    assert.equal(job.created, 250);

    const firstPage = await admitCards.admitCardDashboard(schoolId, String(exam._id), { page: 1, pageSize: 100, categoryId: String(category._id) });
    const secondPage = await admitCards.admitCardDashboard(schoolId, String(exam._id), { page: 2, pageSize: 100, categoryId: String(category._id) });
    const thirdPage = await admitCards.admitCardDashboard(schoolId, String(exam._id), { page: 3, pageSize: 100, categoryId: String(category._id) });
    assert.equal(firstPage.pagination.total, 250);
    assert.deepEqual([firstPage.records.length, secondPage.records.length, thirdPage.records.length], [100, 100, 50]);
    const allCardIds = [...firstPage.records, ...secondPage.records, ...thirdPage.records].map((card: any) => String(card._id));
    assert.equal(new Set(allCardIds).size, 250);

    await ExamTimetable.create({ schoolId, examId: exam._id, classId: klass._id, sectionId: section._id, subjectId: subject._id, date: "2026-12-02", startTime: "09:00", endTime: "10:00", room: "Audit Room" });
    const readiness = await timetable.examTimetableReadiness(schoolId, String(exam._id));
    assert.equal(readiness.ready, true);
    await ExamService.finalizeExamSchedule(schoolId, String(exam._id), "Synthetic Auditor");
    const published = await admitCards.publishAdmitCards(schoolId, String(exam._id), allCardIds, "000000000000000000000001");
    assert.equal(published.published, 250);
    assert.equal(published.failed, 0);
    assert.equal(await ExamAdmitCard.countDocuments({ schoolId, examId: exam._id, status: "PUBLISHED" }), 250);

    const parentVisibleCards = await admitCards.getParentAdmitCards(schoolId, String(firstPage.records[0].studentId));
    assert.equal(parentVisibleCards.length, 1);
    const pdf = await admitCards.getAdminAdmitCardPdf(schoolId, String(exam._id), { cardIds: allCardIds.slice(0, 2), categoryId: String(category._id) });
    assert.equal(pdf.file.subarray(0, 4).toString(), "%PDF");
    const repeatPublish = await admitCards.publishAdmitCards(schoolId, String(exam._id), allCardIds.slice(0, 2), "000000000000000000000001");
    assert.equal(repeatPublish.published, 0);
    assert.equal(repeatPublish.failed, 2);
  } finally {
    await database.dropDatabase();
    await mongoose.disconnect();
  }
});
