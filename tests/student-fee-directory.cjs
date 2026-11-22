const ts = require("typescript");
const fs = require("fs");
const assert = require("node:assert/strict");

require.extensions[".ts"] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText,
  filename,
);
const mock = (file, exports) => {
  const resolved = require.resolve(file);
  require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
};
const studentModel = { Student: {} }, feeModel = { FeeStructure: {} }, classModels = { ClassModel: {}, SectionModel: {} }, categoryModel = { ClassCategory: {} }, branchModel = { Branch: {} }, schoolService = { SchoolService: { getSchoolProfile: async () => ({ name: "Test Academy", currency: "PKR", feePolicy: {} }) } };
mock("../src/server/models/student.model.ts", studentModel);
mock("../src/server/models/fee.model.ts", feeModel);
mock("../src/server/models/classSection.model.ts", classModels);
mock("../src/server/models/classCategory.model.ts", categoryModel);
mock("../src/server/models/branch.model.ts", branchModel);
mock("../src/server/services/school.service.ts", schoolService);
mock("../src/server/utils/branchScope.ts", { branchContext: { getStore: () => null } });
mock("../src/server/services/identityCardRender.service.ts", { normalizeCardImage: async () => "" });

const directory = require("../src/server/services/studentFeeDirectory.service.ts");
const { calculateEffectiveStudentFee, safeStudentDirectorySpreadsheetCell } = directory;
const month = "2026-11", dueDate = new Date("2026-11-10T00:00:00+05:00");
const student = { name: "Test Student" };
const structure = (overrides = {}) => ({ _id: "structure-1", title: "Test", tuitionFee: 1000, examFee: 0, transportFee: 0, libraryFee: 0, computerFee: 0, customCharges: [], otherCharges: 0, defaultDiscount: 0, ...overrides });
const evaluate = (feeStructure, assignment = {}, pupil = student) => calculateEffectiveStudentFee(pupil, feeStructure, assignment, {}, month, dueDate);
let assertions = 0;
const eq = (actual, expected, message) => { assert.equal(actual, expected, message); assertions++; };

let result = evaluate(structure({ title: "Free Education", tuitionFee: 0 }));
eq(result.feeStatus, "FREE", "an assigned zero-fee structure is classified as free");
eq(result.effectiveMonthlyFee, 0, "zero-fee structure has no effective recurring fee");
result = evaluate(structure(), { concessionType: "PERCENTAGE", concessionValue: 100 });
eq(result.feeStatus, "FREE", "a full saved student concession makes recurring tuition free");
eq(result.concessionAmount, 1000, "the full concession is included in the concession amount");
result = evaluate(structure(), { concessionType: "FIXED", concessionValue: 250 });
eq(result.feeStatus, "PAID", "a partial concession remains paid");
eq(result.effectiveMonthlyFee, 750, "partial concession uses canonical fee calculation");
result = evaluate(null);
eq(result.feeStatus, "UNASSIGNED", "a student without a resolvable assigned structure remains unassigned");
eq(result.effectiveMonthlyFee, null, "unassigned student does not receive an invented zero fee");
result = evaluate(structure(), {}, { ...student, hasPaidCurrentChallan: true, temporaryWaiver: 1000 });
eq(result.feeStatus, "PAID", "paid challans and temporary waivers are not treated as permanent free status");
eq(safeStudentDirectorySpreadsheetCell("=HYPERLINK(\"https://bad\")"), "'=HYPERLINK(\"https://bad\")", "formula-like text is neutralized for spreadsheet export");
eq(safeStudentDirectorySpreadsheetCell("01234"), "01234", "ordinary student identifiers remain unchanged");

const structureA = { ...structure(), _id: "structure-paid", title: "Primary Standard" };
const structureB = { ...structure({ tuitionFee: 0 }), _id: "structure-free", title: "Free Education" };
const classA = { _id: "class-primary", name: "Class 5", classCategoryId: "category-primary" };
const fakeStudents = Array.from({ length: 30 }, (_, index) => ({
  _id: `student-${index}`, studentId: `STU-${String(index).padStart(3, "0")}`, admissionNumber: `ADM-${String(index).padStart(3, "0")}`,
  name: `Learner ${String(index).padStart(2, "0")}`, parentInfo: { fatherName: "Guardian" }, classId: "class-primary", className: "Class 5",
  sectionId: "section-a", sectionName: "A", rollNumber: String(index + 1), feeStructureId: "structure-paid", feeStructureTitle: "Primary Standard", status: "ACTIVE",
}));
fakeStudents.push(
  { _id: "student-free", studentId: "STU-FREE", admissionNumber: "ADM-FREE", name: "Free Learner", parentInfo: { fatherName: "Guardian" }, classId: "class-primary", className: "Class 5", sectionId: "section-a", sectionName: "A", rollNumber: "31", feeStructureId: "structure-free", feeStructureTitle: "Free Education", status: "ACTIVE" },
  { _id: "student-unassigned", studentId: "STU-UNASSIGNED", admissionNumber: "ADM-UNASSIGNED", name: "Unassigned Learner", parentInfo: { fatherName: "Guardian" }, classId: "class-primary", className: "Class 5", sectionId: "section-a", sectionName: "A", rollNumber: "32", status: "ACTIVE" },
);
const listQuery = (rows) => ({ select() { return this; }, sort() { return this; }, lean() { return Promise.resolve(rows); } });
feeModel.FeeStructure.find = () => listQuery([structureA, structureB]);
classModels.ClassModel.find = (query = {}) => listQuery([classA].filter((row) => !query.classCategoryId || row.classCategoryId === String(query.classCategoryId)));
categoryModel.ClassCategory.find = () => listQuery([{ _id: "category-primary", name: "Primary" }]);
categoryModel.ClassCategory.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: "category-primary" }) });
classModels.SectionModel.findOne = () => ({ select() { return this; }, lean: async () => ({ _id: "section-a", name: "A", classId: "class-primary" }) });
const matchesStudentQuery = (student, query) => {
  if (query.classId?.$in && !query.classId.$in.includes(String(student.classId))) return false;
  if (query.sectionId && String(student.sectionId) !== String(query.sectionId)) return false;
  if (query.status === "ACTIVE" && student.status !== "ACTIVE") return false;
  if (query.status?.$ne === "ACTIVE" && student.status === "ACTIVE") return false;
  if (query.$or && !query.$or.some((item) => Object.entries(item).some(([field, pattern]) => pattern.test(String(field === "name" ? student.name : student[field] || ""))))) return false;
  return true;
};
studentModel.Student.find = (query) => ({
  select() { return this; }, sort() { return this; }, lean() { return this; },
  cursor() { return { async *[Symbol.asyncIterator]() { for (const item of fakeStudents) if (matchesStudentQuery(item, query)) yield item; } }; },
});
branchModel.Branch.findOne = () => ({ select() { return this; }, lean: async () => null });

(async () => {
  const filters = { feeStructureIds: ["structure-paid"], feeCategory: "ALL", classCategoryId: "category-primary", classId: "", sectionId: "", status: "ACTIVE", search: "", page: 1, pageSize: 25, sortBy: "studentName", sortOrder: "asc" };
  const preview = await directory.buildStudentFeeDirectory({ schoolId: "school-1" }, filters);
  eq(preview.total, 30, "specific fee structure and category filters return every matching student");
  eq(preview.rows.length, 25, "preview pagination only returns the requested page");
  eq(preview.summary.paidStudents, 30, "summary counts all filtered records, not just the visible page");
  const multiStructure = await directory.buildStudentFeeDirectory({ schoolId: "school-1" }, { ...filters, feeStructureIds: ["structure-paid", "structure-free"] });
  eq(multiStructure.total, 31, "multiple selected structures are combined while unassigned students remain excluded");
  const freeOnly = await directory.buildStudentFeeDirectory({ schoolId: "school-1" }, { ...filters, feeStructureIds: [], feeCategory: "FREE" });
  eq(freeOnly.total, 1, "free-only filtering includes zero-fee assignments across structures");
  const unassignedOnly = await directory.buildStudentFeeDirectory({ schoolId: "school-1" }, { ...filters, feeStructureIds: [], feeCategory: "UNASSIGNED" });
  eq(unassignedOnly.total, 1, "unassigned filtering includes students without a resolvable structure");
  const searched = await directory.buildStudentFeeDirectory({ schoolId: "school-1" }, { ...filters, search: "Learner 02" });
  eq(searched.total, 1, "server-side name search narrows the filtered directory");
  const excel = await directory.exportStudentFeeDirectory({ schoolId: "school-1" }, filters, "xlsx");
  const XLSX = require("xlsx"), workbook = XLSX.read(excel.data, { type: "buffer" }), sheet = workbook.Sheets[workbook.SheetNames[0]], values = XLSX.utils.sheet_to_json(sheet, { header: 1 });
  eq(values.filter((row) => row[1] && String(row[1]).startsWith("STU-")).length, 30, "Excel export includes all matching records beyond the preview page");
  const pdf = await directory.exportStudentFeeDirectory({ schoolId: "school-1" }, filters, "pdf");
  assert.equal(pdf.data.subarray(0, 5).toString(), "%PDF-", "PDF export is a generated PDF document"); assertions++;
  assert.ok(pdf.data.length > 3000, "PDF export includes the directory content"); assertions++;
  console.log(`PASS: ${assertions} student fee directory calculation, filter, pagination, export, and spreadsheet-safety assertions.`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
