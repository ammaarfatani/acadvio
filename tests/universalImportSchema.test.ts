import assert from "node:assert/strict";
import test from "node:test";
import * as XLSX from "xlsx";
import { UNIVERSAL_ENTITIES, PLAN_ENTITIES, PLAN_TIER_DETAILS } from "../src/lib/universal-import-config";
import { validateImportValue } from "../src/lib/universal-import-validation";
import { UniversalTemplateService } from "../src/server/services/universalTemplate.service";

test("import metadata rejects invalid typed values and accepts valid values", () => {
  assert.deepEqual(validateImportValue({ key: "amount", label: "Amount", type: "number" }, "12.50"), []);
  assert.match(validateImportValue({ key: "amount", label: "Amount", type: "number" }, "twelve")[0], /valid number/);
  assert.deepEqual(validateImportValue({ key: "email", label: "Email", type: "email" }, "a@school.edu"), []);
  assert.match(validateImportValue({ key: "email", label: "Email", type: "email" }, "bad")[0], /valid email/);
  assert.deepEqual(validateImportValue({ key: "date", label: "Date", type: "date" }, "2026-02-28"), []);
  assert.match(validateImportValue({ key: "date", label: "Date", type: "date" }, "2026-02-30")[0], /real date/);
  assert.deepEqual(validateImportValue({ key: "status", label: "Status", dropdownOptions: ["ACTIVE", "INACTIVE"] }, "active"), []);
  assert.match(validateImportValue({ key: "status", label: "Status", dropdownOptions: ["ACTIVE", "INACTIVE"] }, "PAUSED")[0], /must be one of/);
});

test("plan blank and example workbooks use current plan-scoped import metadata", () => {
  for (const tier of ["BASIC", "PROFESSIONAL", "ENTERPRISE"] as const) {
    const blank = XLSX.read(UniversalTemplateService.generatePlanBlankTemplate(tier));
    const example = XLSX.read(UniversalTemplateService.generatePlanExampleWorkbook(tier, 2));
    assert.equal(blank.SheetNames.length, PLAN_TIER_DETAILS[tier].sheetCount);
    assert(blank.SheetNames.includes("Instructions") && blank.SheetNames.includes("Index"));

    for (const workbook of [blank, example]) {
      for (const entityKey of PLAN_ENTITIES[tier]) {
        const definition = UNIVERSAL_ENTITIES[entityKey];
        const sheet = workbook.Sheets[definition.sheetName];
        if (!sheet) continue;
        const headers = (XLSX.utils.sheet_to_json(sheet, { header: 1 })[0] as string[]).map(value => String(value).replace(/\s*\*+$/, ""));
        assert.deepEqual(headers, definition.columns.map(column => column.label), `${tier}/${definition.sheetName} header drift`);
      }
    }
  }
});

test("fee structure examples demonstrate current scheduled custom fee components", () => {
  const workbook = XLSX.read(UniversalTemplateService.generatePlanExampleWorkbook("PROFESSIONAL", 2));
  const sheet = workbook.Sheets[UNIVERSAL_ENTITIES.feeStructures.sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "" }) as unknown[][];
  const headers = (rows[0] as string[]).map(value => String(value).replace(/\s*\*+$/, ""));
  const sample = Object.fromEntries(headers.map((header, index) => [header, rows[2][index]]));
  assert.equal(sample["Class Applicability"], "SPECIFIC");
  const components = JSON.parse(String(sample["Custom Fee Components (JSON)"]));
  assert(components.some((component: any) => component.billingFrequency === "ANNUALLY"));
  assert(components.some((component: any) => component.billingFrequency === "MONTHLY"));
});
