const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
const { defaultDocumentStyle } = require("../src/lib/document-templates.ts");
const { examAdmitCardsPdf } = require("../src/server/services/examAdmitCardPdf.service.ts");

async function run() {
  const savedStyle = { ...defaultDocumentStyle("exam-admit-card"), admitCardTemplate: "CLASSIC_ACADEMIC", admitCardLayout: "ONE_PER_PAGE", family: "classic", font: "serif", color: "#123456", showQrCode: true, examInstructions: "Bring this card to the examination." };
  const card = { referenceNumber: "FICTIONAL-001", verificationToken: "a".repeat(64), snapshot: { school: { name: "Fictional Academy", address: "Test Campus" }, student: { name: "Fictional Student", fatherName: "Fictional Guardian", className: "Grade 8", sectionName: "A", rollNumber: "1", admissionNumber: "TEST-001" }, exam: { name: "Fictional Final Term" }, session: "2026-2027", timetable: [{ date: "2026-12-01", day: "Tuesday", subject: "Mathematics", startTime: "09:00", endTime: "12:00", duration: "3 hours", room: "A1" }], template: savedStyle, instructions: savedStyle.examInstructions } };
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "acadivo-exam-render-"));
  try {
    fs.writeFileSync(path.join(folder, "single.pdf"), await examAdmitCardsPdf([card]));
    fs.writeFileSync(path.join(folder, "bulk.pdf"), await examAdmitCardsPdf([card, { ...card, referenceNumber: "FICTIONAL-002" }]));
    for (const name of ["single", "bulk"]) execFileSync("pdftoppm", ["-f", "1", "-l", "1", "-scale-to", "1200", "-png", "-singlefile", path.join(folder, `${name}.pdf`), path.join(folder, name)], { stdio: "pipe" });
    const digest = (name) => crypto.createHash("sha256").update(fs.readFileSync(path.join(folder, `${name}.png`))).digest("hex");
    assert.equal(digest("single"), digest("bulk"), "individual and first bulk card render to identical page pixels with the saved style");
    console.log("PASS: individual and bulk admit-card PDFs render the same saved style to identical first-page pixels.");
  } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}
run().catch((error) => { console.error(error); process.exitCode = 1; });
