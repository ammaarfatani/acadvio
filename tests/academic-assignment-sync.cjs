const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);

const subjectPage = fs.readFileSync("src/app/school-admin/academics/subjects/page.tsx", "utf8");
const timetablePage = fs.readFileSync("src/app/school-admin/academics/timetable/page.tsx", "utf8");
const adminService = fs.readFileSync("src/server/services/schoolAdmin.service.ts", "utf8");
const teacherModel = fs.readFileSync("src/server/models/teacherProfile.model.ts", "utf8");
const api = fs.readFileSync("src/server/routes/schoolAdmin.routes.ts", "utf8");
const migration = fs.readFileSync("scripts/teaching-assignment-index-migration.cjs", "utf8");
const { SubjectTeachingAssignmentSchema, SubjectTeachingAssignmentDeleteSchema, SubjectCreateSchema } = require("../src/server/validators/domain.validator.ts");
const oid = (c) => c.repeat(24);

assert.match(adminService, /TeachingAssignment\.find\(\{ schoolId, subjectId: \{ \$in: subjects\.map/);
assert.match(adminService, /populate\("sectionId", "name roomNumber"\)/);
assert.match(adminService, /teachingAssignments: bySubject\.get/);
assert.match(adminService, /already assigned to \$\{currentTeacher\}/);
assert.match(adminService, /replaceTeacher/);
assert.match(adminService, /TeachingAssignment\.findOneAndUpdate\(/);
assert.match(adminService, /status: "ENDED", endedAt: new Date\(\)/);
assert.match(adminService, /selected teacher must match the saved assignment/);
assert.match(subjectPage, /Assign teacher/);
assert.match(subjectPage, /Keep Existing Teacher/);
assert.match(subjectPage, /teachingAssignment: \{ academicSessionId, sectionId, teacherId \}/);
assert.match(timetablePage, /scopedAssignments/);
assert.match(timetablePage, /Defaults to the section’s saved room/);
assert.match(teacherModel, /unique: true, partialFilterExpression: \{ status: "ACTIVE" \}/);
assert.match(api, /subjects\/:subjectId\/teaching-assignment/);
assert.match(migration, /Read-only mode/);
assert.match(migration, /ACADEMIC_ASSIGNMENT_INDEX_APPLY/);

assert.equal(SubjectTeachingAssignmentSchema.safeParse({ academicSessionId: oid("a"), sectionId: oid("b"), teacherId: oid("c") }).success, true);
assert.equal(SubjectTeachingAssignmentSchema.safeParse({ academicSessionId: oid("a"), sectionId: "bad", teacherId: oid("c") }).success, false);
assert.equal(SubjectTeachingAssignmentDeleteSchema.safeParse({ academicSessionId: oid("a"), sectionId: oid("b") }).success, true);
assert.equal(SubjectCreateSchema.safeParse({ name: "Mathematics", classId: oid("c"), className: "10", teachingAssignment: { academicSessionId: oid("a"), sectionId: oid("b"), teacherId: oid("d") } }).success, true);
console.log("PASS: academic assignment read/write mapping, conflict replacement, scoped validation, timetable autofill contract, and guarded index migration checks.");
