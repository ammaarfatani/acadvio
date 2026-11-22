const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);

const ui = fs.readFileSync("src/app/school-admin/teachers/page.tsx", "utf8");
const service = fs.readFileSync("src/server/services/schoolAdmin.service.ts", "utf8");
const model = fs.readFileSync("src/server/models/teacherProfile.model.ts", "utf8");
const teacherPortal = fs.readFileSync("src/server/services/teacher.service.ts", "utf8");
const teacherDashboard = fs.readFileSync("src/app/teacher/page.tsx", "utf8");
const { TeacherAdminCreateSchema } = require("../src/server/validators/domain.validator.ts");

assert.match(ui, /Teaching Responsibilities/);
assert.match(ui, /All Categories/);
assert.match(ui, /All Classes in scope/);
assert.match(ui, /future categories and classes are not added automatically/);
assert.match(ui, /Add Another Teaching Assignment/);
assert.equal((ui.match(/>Teaching Responsibilities</g) || []).length, 1, "the form has one responsibilities editor");
assert.doesNotMatch(ui, /\+ Assign Class|>\s*Assigned Classes\s*</, "the redundant bottom assignment UI is removed");
assert.match(ui, /classTeacherSectionIds/);
assert.equal((ui.match(/<span>Sections<\/span>/g) || []).length, 1, "each class row has one section picker");
assert.match(ui, /Class teacher for \$\{s\.name\}/, "class-teacher role is selected alongside a chosen section");
assert.match(ui, /classTeacherSectionIds: row\.classTeacherSectionIds\.filter\(id => values\.includes\(id\)\)/, "deselecting a section removes its class-teacher role");
assert.match(ui, /for \(const a of teacher\.classAssignments \|\| \[\]\)/, "legacy class-teacher assignments load into the unified editor");
assert.match(ui, /const uniqueClassAssignments = \[\.\.\.new Map\(cleanAssignments\.map/);
assert.match(ui, /classAssignments: uniqueClassAssignments/);
assert.match(ui, /setResponsibilities\(\[newResponsibility\(/);
assert.match(ui, /id: globalThis\.crypto\?\.randomUUID/);
assert.match(ui, /key=\{group\.id\}/);
assert.match(ui, /if \(sectionId && !row\.sectionIds\.includes\(sectionId\)\)/);
assert.match(ui, /if \(subjectId && !row\.subjectIds\.includes\(subjectId\)\)/);
assert.match(ui, /new Set\(assignmentKeys\)\.size/);
const classesUi = fs.readFileSync("src/app/school-admin/academics/classes/page.tsx", "utf8");
assert.doesNotMatch(classesUi, /roomNumber|Default classroom/, "class editor no longer manages class-level rooms");
const classesModel = fs.readFileSync("src/server/models/classSection.model.ts", "utf8");
assert.match(classesModel, /export interface ISection[\s\S]*?roomNumber\?: string/, "section room data remains supported");
const schoolAdminService = fs.readFileSync("src/server/services/schoolAdmin.service.ts", "utf8");
assert.doesNotMatch(schoolAdminService, /linkedClass\.roomNumber/, "timetable room defaults do not fall back to class rooms");
assert.match(ui, /schoolAdminApi\.getClassCategories\(\{ status: "ACTIVE" \}\)/);
assert.match(ui, /schoolAdminApi\.getSections\(classId\)/);
assert.match(ui, /schoolAdminApi\.getSubjects\(classId\)/);
assert.match(ui, /All Subjects/);
assert.match(ui, /row\.sectionIds\.flatMap\(sectionId => row\.subjectIds\.map/);
assert.match(ui, /assignments: teachingAssignments/);
assert.match(service, /SectionModel\.findOne\(\{ _id: assignment\.sectionId, classId: assignment\.classId, schoolId \}\)/);
assert.match(service, /ClassTeacherAssignment\.find\(\{schoolId,teacherUserId:\{\$in:ids\}\}\).*populate\("classId","name classCategoryId"\)/, "legacy assignments include class category context in the edit form data");
assert.match(service, /Subject\.findOne\(\{ _id: assignment\.subjectId, classId: assignment\.classId, schoolId \}\)/);
assert.match(service, /categoryMatches = !assignment\.classCategoryId/);
assert.match(service, /The same teaching assignment was added more than once/);
assert.match(service, /academicSessionId: \{ \$in: editableSessionIds \}/);
assert.match(service, /isArchived: \{ \$ne: true \}/);
assert.match(model, /classCategoryId\?: mongoose\.Types\.ObjectId/);
assert.match(model, /teachingAssignmentsManaged\?: boolean/);
assert.match(model, /TeachingAssignmentSchema\.index\(\{ schoolId: 1, teacherUserId: 1, academicSessionId: 1, status: 1 \}\)/);
assert.match(teacherPortal, /TeachingAssignment\.find\(\{ schoolId, teacherUserId, status: "ACTIVE"/);
assert.match(teacherPortal, /teachingResponsibilities: \[\.\.\.responsibilityGroups\.values\(\)\]/);
assert.match(teacherDashboard, /My Teaching Responsibilities/);
assert.match(teacherPortal, /hasManagedTeachingAssignments/);

const oid = (letter) => letter.repeat(24);
const validTeacher = TeacherAdminCreateSchema.safeParse({
  name: "Teacher Fixture",
  email: "teacher@example.test",
  password: "fixture-password",
  assignments: [{ academicSessionId: oid("a"), classCategoryId: oid("b"), classId: oid("c"), sectionId: oid("d"), subjectId: oid("e") }],
});
assert.equal(validTeacher.success, true, "category-scoped assignment passes API validation");
const invalidTeacher = TeacherAdminCreateSchema.safeParse({
  name: "Teacher Fixture",
  email: "teacher@example.test",
  password: "fixture-password",
  assignments: [{ academicSessionId: oid("a"), classCategoryId: "bad-category-id", classId: oid("c"), sectionId: oid("d"), subjectId: oid("e") }],
});
assert.equal(invalidTeacher.success, false, "malformed category id is rejected by API schema");

console.log("PASS: one-group initialization, edit deduplication, category-scoped API schema, class mapping validations, and grouped Teacher Portal responsibility data.");
