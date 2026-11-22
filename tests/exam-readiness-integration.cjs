const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const ts = require("typescript");
const mongoose = require("mongoose");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
const { ClassModel, SectionModel } = require("../src/server/models/classSection.model.ts");
const { Subject } = require("../src/server/models/subject.model.ts");
const { ExamSchedule, ExamTimetable } = require("../src/server/models/exam.model.ts");
const { examTimetableReadiness } = require("../src/server/services/examTimetable.service.ts");
const { examTimetableReport, examTimetableReportPdf } = require("../src/server/services/examTimetableReport.service.ts");
const { School } = require("../src/server/models/school.model.ts");
const { ParentProfile } = require("../src/server/models/parentProfile.model.ts");
const { Student } = require("../src/server/models/student.model.ts");
const { linkedChild } = require("../src/server/services/parent.service.ts");
const { branchContext } = require("../src/server/utils/branchScope.ts");

async function run() {
  const dbName = `acadivo_exam_isolated_${crypto.randomBytes(6).toString("hex")}`;
  await mongoose.connect(`mongodb://127.0.0.1:27017/${dbName}`, { serverSelectionTimeoutMS: 3000 });
  try {
    const schoolId = new mongoose.Types.ObjectId();
    await School.create({ _id: schoolId, name: "Fictional Academy", code: dbName, email: `${dbName}@example.test`, phone: "0000000000", address: "Test campus", studentCountRange: "1-100" });
    const cls = await ClassModel.create({ schoolId, name: "Fictional Grade 8", code: "TEST8" });
    const section = await SectionModel.create({ schoolId, classId: cls._id, className: cls.name, name: "A" });
    const subjects = await Subject.create([{ schoolId, classId: cls._id, className: cls.name, name: "English", code: "ENG" }, { schoolId, classId: cls._id, className: cls.name, name: "Mathematics", code: "MATH" }]);
    const exam = await ExamSchedule.create({ schoolId, title: "Fictional Final Term", classes: [String(cls._id)], sections: [section._id], subjects: subjects.map((subject) => String(subject._id)), startDate: new Date("2026-12-01T00:00:00Z"), endDate: new Date("2026-12-10T00:00:00Z"), status: "DRAFT" });
    let state = await examTimetableReadiness(String(schoolId), String(exam._id));
    assert.equal(state.ready, false); assert.equal(state.missing.length, 2);
    await ExamTimetable.create({ schoolId, examId: exam._id, classId: cls._id, sectionId: section._id, subjectId: subjects[0]._id, date: "2026-12-01", startTime: "09:00", endTime: "12:00" });
    state = await examTimetableReadiness(String(schoolId), String(exam._id));
    assert.equal(state.ready, false); assert.equal(state.missing[0].subject, "Mathematics");
    await ExamTimetable.create({ schoolId, examId: exam._id, classId: cls._id, sectionId: section._id, subjectId: subjects[1]._id, date: "2026-12-03", startTime: "09:00", endTime: "12:00" });
    state = await examTimetableReadiness(String(schoolId), String(exam._id));
    assert.equal(state.ready, true); assert.equal(state.expected, 2); assert.equal(state.scheduled, 2);
    const all = await examTimetableReport(String(schoolId), { examId: String(exam._id) });
    assert.equal(all.papers.length, 2); assert.equal(all.papers[0].subjectName, "English");
    const filtered = await examTimetableReport(String(schoolId), { examId: String(exam._id), date: "2026-12-03", sectionId: String(section._id) });
    assert.equal(filtered.papers.length, 1); assert.equal(filtered.papers[0].subjectName, "Mathematics");
    const pdf = await examTimetableReportPdf(String(schoolId), { examId: String(exam._id) });
    assert.equal(pdf.file.subarray(0, 5).toString(), "%PDF-"); assert.ok(pdf.file.length > 1500);
    const otherSchool = await examTimetableReport(String(new mongoose.Types.ObjectId()), { examId: String(exam._id) }).then(() => false, (error) => error.statusCode === 404);
    assert.equal(otherSchool, true, "a second school cannot access the timetable");
    const otherBranch = await branchContext.run({ organizationId: String(schoolId), branchId: String(new mongoose.Types.ObjectId()), mainBranchId: String(schoolId), owner: false }, () => examTimetableReport(String(schoolId), { examId: String(exam._id) }).then(() => false, (error) => error.statusCode === 404));
    assert.equal(otherBranch, true, "a second branch cannot access the timetable");
    const childId = new mongoose.Types.ObjectId(), parentId = new mongoose.Types.ObjectId(), otherParentId = new mongoose.Types.ObjectId();
    await Student.collection.insertOne({ _id: childId, schoolId, classId: cls._id, sectionId: section._id, name: "Fictional Child" });
    await ParentProfile.collection.insertOne({ schoolId, userId: parentId, studentIds: [childId] });
    assert.equal(String((await linkedChild({ schoolId: String(schoolId), userId: String(parentId) }, String(childId)))._id), String(childId));
    const denied = await linkedChild({ schoolId: String(schoolId), userId: String(otherParentId) }, String(childId)).then(() => false, (error) => error.statusCode === 404);
    assert.equal(denied, true, "unlinked parent cannot access the child");
    console.log("PASS: isolated MongoDB readiness, timetable filters and PDF, school and branch isolation, and linked-child authorization.");
  } finally { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
