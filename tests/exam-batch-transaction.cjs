const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const ts = require("typescript");
const mongoose = require("mongoose");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
const { ClassModel, SectionModel } = require("../src/server/models/classSection.model.ts");
const { Subject } = require("../src/server/models/subject.model.ts");
const { ExamSchedule, ExamTimetable } = require("../src/server/models/exam.model.ts");
const { User } = require("../src/server/models/user.model.ts");
const { saveExamTimetableBatch } = require("../src/server/services/examTimetable.service.ts");

async function run() {
  const dbName = `acadivo_exam_batch_${crypto.randomBytes(6).toString("hex")}`;
  await mongoose.connect(`mongodb://127.0.0.1:27117/${dbName}?replicaSet=acadivo_exam_test`, { serverSelectionTimeoutMS: 5000 });
  try {
    await ExamTimetable.init();
    const schoolId = new mongoose.Types.ObjectId();
    const cls = await ClassModel.create({ schoolId, name: "Fictional Grade 8", code: "TEST8" });
    const sections = await SectionModel.create([{ schoolId, classId: cls._id, className: cls.name, name: "A" }, { schoolId, classId: cls._id, className: cls.name, name: "B" }]);
    const subjects = await Subject.create([{ schoolId, classId: cls._id, className: cls.name, name: "English", code: "ENG" }, { schoolId, classId: cls._id, className: cls.name, name: "Mathematics", code: "MATH" }]);
    const exam = await ExamSchedule.create({ schoolId, title: "Fictional Final Term", classes: [String(cls._id)], sections: sections.map((section) => section._id), subjects: subjects.map((subject) => String(subject._id)), startDate: new Date("2026-12-01T00:00:00Z"), endDate: new Date("2026-12-10T00:00:00Z"), status: "DRAFT" });
    const base = { examId: String(exam._id), classId: String(cls._id), sectionIds: sections.map((section) => String(section._id)), papers: [{ subjectId: String(subjects[0]._id), date: "2026-12-01", startTime: "09:00", endTime: "12:00" }, { subjectId: String(subjects[1]._id), date: "2026-12-03", startTime: "09:00", endTime: "12:00" }] };
    const first = await saveExamTimetableBatch(String(schoolId), base); assert.equal(first.saved, 4);
    assert.equal(await ExamTimetable.countDocuments({ schoolId, examId: exam._id }), 4, "two subjects copied to two sections");
    await assert.rejects(saveExamTimetableBatch(String(schoolId), base), (error) => error.statusCode === 409, "replacement requires confirmation");
    assert.equal(await ExamTimetable.countDocuments({ schoolId, examId: exam._id }), 4, "retry does not duplicate papers");
    await saveExamTimetableBatch(String(schoolId), { ...base, replaceExisting: true, papers: [{ ...base.papers[0], date: "2026-12-02" }] });
    assert.equal(await ExamTimetable.countDocuments({ schoolId, examId: exam._id, date: "2026-12-02" }), 2, "confirmed replacement updates both sections");
    const before = await ExamTimetable.find({ schoolId, examId: exam._id }).sort({ sectionId: 1, subjectId: 1 }).lean();
    await assert.rejects(saveExamTimetableBatch(String(schoolId), { ...base, replaceExisting: true, sectionIds: [String(sections[0]._id)], papers: [{ ...base.papers[0], date: "2026-12-04" }, { ...base.papers[1], date: "2026-12-04" }] }), (error) => error.statusCode === 409, "overlapping papers conflict");
    const after = await ExamTimetable.find({ schoolId, examId: exam._id }).sort({ sectionId: 1, subjectId: 1 }).lean();
    assert.deepEqual(after.map((row) => row.date), before.map((row) => row.date), "failed transaction rolls back earlier row updates");
    const teacherId = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id: teacherId, schoolId, userType: "TEACHER", status: "ACTIVE", name: "Fictional Supervisor" });
    await assert.rejects(saveExamTimetableBatch(String(schoolId), { ...base, replaceExisting: true, papers: [{ ...base.papers[0], date: "2026-12-05", supervisorId: String(teacherId) }] }), (error) => error.statusCode === 409, "one supervisor cannot supervise two sections at the same time");
    assert.equal(await ExamTimetable.countDocuments({ schoolId, examId: exam._id, date: "2026-12-05" }), 0, "supervisor conflict rolls back both sections");
    await assert.rejects(saveExamTimetableBatch(String(schoolId), { ...base, papers: [{ ...base.papers[0], date: "2026-11-30" }] }), (error) => error.statusCode === 400, "out-of-period dates are rejected");
    await assert.rejects(saveExamTimetableBatch(String(new mongoose.Types.ObjectId()), base), (error) => error.statusCode === 404, "another school cannot modify the examination");
    const concurrent = await Promise.allSettled([saveExamTimetableBatch(String(schoolId), { ...base, replaceExisting: true }), saveExamTimetableBatch(String(schoolId), { ...base, replaceExisting: true })]);
    assert.ok(concurrent.some((result) => result.status === "fulfilled"), "one concurrent update succeeds");
    assert.equal(await ExamTimetable.countDocuments({ schoolId, examId: exam._id }), 4, "concurrent updates do not create duplicates");
    console.log("PASS: replica-set bulk save, section copy, replacement, duplicate prevention, conflict rollback, tenant isolation, and concurrent updates.");
  } finally { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
