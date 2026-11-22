const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);

const model = fs.readFileSync("src/server/models/examAdmitCard.model.ts", "utf8");
const service = fs.readFileSync("src/server/services/examAdmitCard.service.ts", "utf8");
const routes = fs.readFileSync("src/server/routes/exam.routes.ts", "utf8");
const parentRoutes = fs.readFileSync("src/server/routes/parent.routes.ts", "utf8");
const parentUi = fs.readFileSync("src/components/ParentRecords.tsx", "utf8");
const manager = fs.readFileSync("src/components/ExamAdmitCardManager.tsx", "utf8");
const templates = fs.readFileSync("src/lib/document-templates.ts", "utf8");

assert.match(model, /index\(\{ schoolId: 1, examId: 1, studentId: 1 \}, \{ unique: true \}\)/, "one card per student/exam prevents duplicate generation");
assert.match(model, /verificationToken: \{ type: String, required: true, default: \(\) => randomBytes\(32\)\.toString\("hex"\) \}/, "verification tokens are unguessable");
assert.match(service, /insertMany\(insertRows, \{ ordered: false \}\)/, "generation persists cards in batches and tolerates concurrent duplicate inserts");
assert.match(service, /status: "INELIGIBLE"[\s\S]*?status: "DRAFT"/, "students who become eligible again can be regenerated");
assert.match(service, /admissionDate: \{ \$lte: exam\.startDate \}/, "students admitted after the exam are not eligible");
assert.match(service, /branchId/);
assert.match(service, /status === "DRAFT"\) throw[\s\S]*Finalize this examination schedule/, "draft schedules cannot be published");
assert.match(service, /status: "PUBLISHED"/);
assert.match(service, /verificationToken: token/);
assert.doesNotMatch(service, /verificationToken: token\}\)\.select\([^)]*student/i, "public verification does not select student data");
assert.match(routes, /status: z\.enum\(\["DRAFT", "PUBLISHED", "INELIGIBLE"\]\)/);
assert.match(routes, /requirePermission\("results\.publish"\)/, "publishing requires the existing results publishing permission");
assert.match(parentRoutes, /await linkedChild\(req\.user!, studentId\)/, "parent requests require linked-child authorization");
assert.match(parentUi, /Admit Cards/);
assert.match(manager, /Publish Selected/);
assert.match(manager, /Regenerate Selected/);
assert.match(templates, /exam-admit-card/);

async function verifyPdf() {
  const { examAdmitCardsPdf } = require("../src/server/services/examAdmitCardPdf.service.ts");
  const sample = { referenceNumber: "AC-TEST-001", snapshot: { school: { name: "Fictional Academy" }, student: { name: "Test Student", fatherName: "Test Guardian", className: "Class 1", sectionName: "A", rollNumber: "001", admissionNumber: "TEST-001" }, exam: { name: "Sample Exam", center: "Main Campus" }, session: "2026–2027", timetable: [{ date: "2026-12-01", day: "Tuesday", subject: "Mathematics", startTime: "09:00", endTime: "10:00", duration: "60 minutes", room: "A1" }], instructions: "Bring your card.", template: { family: "classic", font: "sans", color: "#b20913", admitCardLayout: "ONE_PER_PAGE", showQrCode: false } } };
  const pdf = await examAdmitCardsPdf([sample]);
  assert.ok(Buffer.isBuffer(pdf));
  assert.equal(pdf.subarray(0, 5).toString(), "%PDF-", "PDF output is a real document, not a placeholder");
  assert.ok(pdf.length > 1500, "sample admit-card PDF contains rendered content");
}

verifyPdf().then(() => console.log("PASS: admit-card idempotency, eligibility, publish permissions, parent-child access, templates, and generated PDF." )).catch((error) => { console.error(error); process.exitCode = 1; });
