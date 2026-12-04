const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => {
  const source = fs.readFileSync(filename, "utf8");
  module._compile(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};
const { UniversalTemplateService } = require("../src/server/services/universalTemplate.service.ts");
const result = UniversalTemplateService.saveAllPlanTemplatesToDisk();
for (const file of result) console.log(`${file.filename}: ${file.sizeKb} KB`);
