const fs = require("node:fs");
const ts = require("typescript");
const assert = require("node:assert/strict");
const XLSX = require("xlsx");

process.env.JWT_ACCESS_SECRET = "local-import-audit-access-secret-32-chars";
process.env.JWT_REFRESH_SECRET = "local-import-audit-refresh-secret-32-chars";
require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

const { UNIVERSAL_ENTITIES, PLAN_ENTITIES, PLAN_TIER_DETAILS } = require("../src/lib/universal-import-config.ts");
const { validateImportValue } = require("../src/lib/universal-import-validation.ts");
const { UniversalTemplateService } = require("../src/server/services/universalTemplate.service.ts");
const { UniversalImportService } = require("../src/server/services/universalImport.service.ts");

assert.deepEqual(validateImportValue({ key: "amount", label: "Amount", type: "number" }, "12.50"), []);
assert.match(validateImportValue({ key: "amount", label: "Amount", type: "number" }, "twelve")[0], /valid number/);
assert.deepEqual(validateImportValue({ key: "email", label: "Email", type: "email" }, "a@school.edu"), []);
assert.match(validateImportValue({ key: "email", label: "Email", type: "email" }, "bad")[0], /valid email/);
assert.deepEqual(validateImportValue({ key: "date", label: "Date", type: "date" }, "2026-02-28"), []);
assert.match(validateImportValue({ key: "date", label: "Date", type: "date" }, "2026-02-30")[0], /real date/);
assert.deepEqual(validateImportValue({ key: "status", label: "Status", dropdownOptions: ["ACTIVE", "INACTIVE"] }, "active"), []);
assert.match(validateImportValue({ key: "status", label: "Status", dropdownOptions: ["ACTIVE", "INACTIVE"] }, "PAUSED")[0], /must be one of/);

for (const tier of ["BASIC", "PROFESSIONAL", "ENTERPRISE"]) {
  const blank = XLSX.read(UniversalTemplateService.generatePlanBlankTemplate(tier));
  const exampleBuffer = UniversalTemplateService.generatePlanExampleWorkbook(tier, 2);
  const example = XLSX.read(exampleBuffer);
  assert.equal(blank.SheetNames.length, PLAN_TIER_DETAILS[tier].sheetCount);
  assert(blank.SheetNames.includes("Instructions") && blank.SheetNames.includes("Index"));
  for (const workbook of [blank, example]) {
    for (const entityKey of PLAN_ENTITIES[tier]) {
      const definition = UNIVERSAL_ENTITIES[entityKey];
      const sheet = workbook.Sheets[definition.sheetName];
      if (!sheet) continue;
      const headers = XLSX.utils.sheet_to_json(sheet, { header: 1 })[0].map(value => String(value).replace(/\s*\*+$/, ""));
      assert.deepEqual(headers, definition.columns.map(column => column.label), `${tier}/${definition.sheetName} header drift`);
    }
  }
  const parsed = UniversalImportService.parseUploadedWorkbook("master", `${tier}.xlsx`, exampleBuffer.toString("base64"));
  const invalid = parsed.rows.filter(row => row.status === "INVALID");
  assert.equal(invalid.length, 0, `${tier} example has parser errors: ${JSON.stringify(invalid.slice(0, 4))}`);
  console.log(`PASS ${tier} generated headers and parser rows (${parsed.rows.length})`);
}

for (const [tier, filename] of [
  ["BASIC", "Acadivo-Basic-Example-Data.xlsx"],
  ["PROFESSIONAL", "Acadivo-Professional-Example-Data.xlsx"],
  ["ENTERPRISE", "Acadivo-Enterprise-Example-Data.xlsx"],
]) {
  const data = fs.readFileSync(require("node:path").join(__dirname, "../public/templates", filename));
  const parsed = UniversalImportService.parseUploadedWorkbook("master", filename, data.toString("base64"));
  assert.equal(parsed.rows.filter(row => row.status === "INVALID").length, 0, `${filename} has parser errors`);
  console.log(`PASS downloadable ${tier} sample workbook (${parsed.rows.length} parser-valid rows)`);
}

const feeWorkbook = XLSX.read(UniversalTemplateService.generatePlanExampleWorkbook("PROFESSIONAL", 2));
const feeSheet = feeWorkbook.Sheets[UNIVERSAL_ENTITIES.feeStructures.sheetName];
const feeAoa = XLSX.utils.sheet_to_json(feeSheet, { header: 1, defval: "" });
const feeHeaders = feeAoa[0].map(value => String(value).replace(/\s*\*+$/, ""));
const feeSample = Object.fromEntries(feeHeaders.map((header, index) => [header, feeAoa[2][index]]));
assert.equal(feeSample["Class Applicability"], "SPECIFIC");
const components = JSON.parse(feeSample["Custom Fee Components (JSON)"]);
assert(components.some(component => component.billingFrequency === "MONTHLY"));
assert(components.some(component => component.billingFrequency === "ANNUALLY"));

const badWorkbook = XLSX.utils.book_new();
XLSX.utils.book_append_sheet(badWorkbook, XLSX.utils.aoa_to_sheet([["Unknown Column"], ["test"]]), "FeeStructures");
const badBuffer = XLSX.write(badWorkbook, { type: "buffer", bookType: "xlsx" });
assert.throws(
  () => UniversalImportService.parseUploadedWorkbook("feeStructures", "bad.xlsx", badBuffer.toString("base64")),
  error => /unsupported column/i.test(error.message),
);
console.log("PASS fee schedule fixture and explicit unsupported-column rejection");
