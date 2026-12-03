import assert from "node:assert/strict";
import test from "node:test";
import { challanGeometry, challanTemplateSchema, defaultChallanTemplate, normalizeStoredChallanTemplate, packChallanCopies } from "../src/lib/challan-template";
import { ChallanPdfService } from "../src/server/services/challanPdf.service";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const school = { name: "Synthetic Layout School", address: "Fixture only", phone: "0000" };
const row = (n:number) => ({challanNumber:`SYN-${n}`,studentName:`Student ${n}`,fatherName:"Synthetic Guardian",admissionNumber:`ID-${n}`,rollNumber:String(n),className:"Class 1",sectionName:"A",academicSession:"Synthetic",month:"2026-11",createdAt:"2026-11-01",dueDate:"2026-11-20",feeStructureTitle:"Synthetic Basic",totalAmountPKR:1000,paidAmountPKR:0,remainingAmountPKR:1000,status:"PENDING",feeBreakdown:{tuitionFee:1000},documentSnapshot:{school}});
const realisticLongRow = () => ({
  ...row(77), challanNumber:"CH-BB5B65199FBC5D3377011C64",
  studentName:"Ammar Fatani with an intentionally long synthetic student name for challan rendering",
  fatherName:"Muhammad Abdul Rahman Fatani with a long guardian name used for layout regression testing",
  admissionNumber:"STUDENT-IDENTIFIER-2026-EXTREMELY-LONG-000077", rollNumber:"ROLL-2026-CLASS-5-SECTION-A-000077",
  previousBalance:2875, previousBalanceInformational:false, concessionAmount:350, appliedEarlyDiscountPKR:150,
  feeStructureTitle:"Comprehensive annual tuition, examination, transport and technology services fee plan",
  totalAmountPKR:11500, remainingAmountPKR:11500, status:"PENDING",
  feeBreakdown:{tuitionFee:6500,admissionFee:500,examFee:900,transportFee:1200,computerFee:400,libraryFee:250,otherCharges:300,scholarship:650,discount:350,arrears:2875,customCharges:[
    {label:"Laboratory consumables and science practical materials",amount:350},
    {label:"Student activity, annual day and co-curricular participation",amount:250},
  ]},
  documentSnapshot:{school:{
    name:"The Very Long Synthetic School Name for Adaptive Document Rendering and Challan Printing",
    address:"Building 21, Main Boulevard, Sector F-11, Islamabad, Pakistan, with a long additional campus location description for line wrapping.",
    phone:"+92-300-1234567",logoUrl:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",
    bankDetails:{enabled:true,bankName:"Synthetic National Bank",accountTitle:"The Very Long Synthetic School Account Title",accountNumber:"PK00-SYNTHETIC-ACCOUNT-123456789",instructions:"Please mention the student's full admission number and fee month in the bank transfer reference, then share the verified payment slip with the accounts department."},
    documentSettings:{branding:{signature:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC",stamp:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC"}},
  }},
});
const layout = (values:Record<string,unknown>) => challanTemplateSchema.parse({...defaultChallanTemplate(),...values});
const pageCount = (pdf:Buffer) => (pdf.toString("latin1").match(/\/Type\s*\/Page\b/g)||[]).length;
const render = (schoolId:string, records:any[], options:any={}) => {
  const profile = records[0]?.documentSnapshot?.school || school;
  return ChallanPdfService.generateClassChallanBatchPdfReport(schoolId, records, {
    ...options,
    schoolProfile: options.schoolProfile || { ...profile, documentSettings: { ...(profile.documentSettings || {}), challanTemplate: options.template || defaultChallanTemplate() } },
  });
};
const renderBuffer = async (schoolId:string, records:any[], options:any={}) => (await render(schoolId, records, options)).pdf;

test("challan copy packing keeps each student's selected copies together",()=>{
  const twoCopies=layout({copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:4,rows:2,columns:2});
  assert.equal(packChallanCopies([row(1),row(2)],twoCopies).length,1);
  assert.deepEqual(packChallanCopies([row(1),row(2)],twoCopies)[0].map(x=>x.challan.challanNumber),["SYN-1","SYN-1","SYN-2","SYN-2"]);
  assert.equal(packChallanCopies(Array.from({length:10},(_,i)=>row(i+1)),twoCopies).length,5);
  const nineStudents=packChallanCopies(Array.from({length:9},(_,i)=>row(i+1)),twoCopies);
  assert.equal(nineStudents.length,5);
  assert.equal(nineStudents.at(-1)?.length,2,"the final page contains only the two required copies");
  const threeCopies=layout({copyLabels:["SCHOOL COPY","BANK COPY","STUDENT COPY"],copiesPerPage:3,rows:3,columns:1});
  assert.equal(packChallanCopies([row(1),row(2)],threeCopies).length,2);
  assert.deepEqual(packChallanCopies([row(1),row(2)],threeCopies).map(page=>[...new Set(page.map(copy=>copy.challan.challanNumber))]),[["SYN-1"],["SYN-2"]]);
  const oneCopy=layout({copyLabels:["STUDENT COPY"],copiesPerPage:4,rows:2,columns:2});
  assert.equal(packChallanCopies([row(1),row(2),row(3),row(4)],oneCopy).length,1);
  const splitAcrossPages=layout({copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:1,rows:1,columns:1});
  assert.deepEqual(packChallanCopies([row(1)],splitAcrossPages).map(page=>page.map(copy=>copy.label)),[["SCHOOL COPY"],["STUDENT COPY"]]);
});

test("legacy saved layouts normalize to the supported portrait A4 limits",()=>{
  const saved={...defaultChallanTemplate(),copiesPerPage:6,rows:3,columns:2,orientation:"landscape",paper:"Letter",dimensionMode:"CUSTOM",challanWidthMm:200,challanHeightMm:92,copyLabels:["SCHOOL COPY","BANK COPY","STUDENT COPY","PARENT COPY","OFFICE COPY"]};
  const normalized=normalizeStoredChallanTemplate(saved);
  assert.equal(normalized.copiesPerPage,4);
  assert.deepEqual([normalized.rows,normalized.columns],[2,2]);
  assert.equal(normalized.orientation,"portrait");
  assert.equal(normalized.paper,"A4");
  assert.equal(normalized.dimensionMode,"AUTO");
  assert.equal(normalized.copyLabels.length,5);
});

test("A4 grid geometry fills all printable cells and 2x2 challans remain portrait",()=>{
  const template=layout({copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:4,rows:2,columns:2,pageMarginMm:5,copySpacingMm:2});
  const geometry=challanGeometry(template);
  assert.equal(geometry.cellWidth,geometry.panelWidth);
  assert.equal(geometry.cellHeight,geometry.panelHeight);
  assert.ok(geometry.cellHeight>geometry.cellWidth);
  assert.ok(Math.abs(geometry.cellWidth*2+geometry.gap+geometry.margin*2-geometry.width)<0.1);
  assert.ok(Math.abs(geometry.cellHeight*2+geometry.gap+geometry.margin*2-geometry.height)<0.1);
  for (const [rows,columns] of [[1,1],[1,2],[1,3],[2,1]] as const) {
    const grid=layout({rows,columns,copiesPerPage:rows*columns});
    const cells=challanGeometry(grid);
    assert.equal(cells.panelWidth,(cells.width-2*cells.margin-(columns-1)*cells.gap)/columns);
    assert.equal(cells.panelHeight,(cells.height-2*cells.margin-(rows-1)*cells.gap)/rows);
  }
});

test("printing an older invoice resolves the currently active school template",async()=>{
  const active=layout({design:"traditional",copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:4,rows:2,columns:2});
  const oldSnapshot={...row(1),documentSnapshot:{school,challanTemplate:defaultChallanTemplate()}};
  const report=await render("synthetic-school",[oldSnapshot],{schoolProfile:{...school,documentSettings:{challanTemplate:active}}});
  assert.deepEqual(report.copyLabels,active.copyLabels);
  assert.equal(report.copiesPerPage,4);
  assert.equal(pageCount(report.pdf),1);
});

test("reported challan identifier and realistic long fields wrap without blocking PDF rendering",async()=>{
  const reportedIdOnly={...row(77),challanNumber:"CH-BB5B65199FBC5D3377011C64"};
  const isolated=await render("synthetic-school",[reportedIdOnly],{template:layout({copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:4,rows:2,columns:2})});
  assert.equal(isolated.failures.length,0,"the reported challanNumber must wrap or fit without blocking the sheet");
  const record=realisticLongRow();
  for (const copiesPerPage of [1,2,3,4] as const) {
    const rows=copiesPerPage===1?1:copiesPerPage===2?2:copiesPerPage===3?3:2, columns=copiesPerPage===1||copiesPerPage===2||copiesPerPage===3?1:2;
    const template=layout({design:"traditional",copiesPerPage,rows,columns,copyLabels:["SCHOOL COPY","STUDENT COPY"],showSignatures:true,showStamp:true,fieldVisibility:{...defaultChallanTemplate().fieldVisibility,signatures:true,stamp:true}});
    const report=await render("synthetic-school",[record],{template});
    assert.equal(report.pdf.subarray(0,4).toString(),"%PDF");
    if (process.env.CHALLAN_AUDIT_PDF_DIR) { mkdirSync(process.env.CHALLAN_AUDIT_PDF_DIR,{recursive:true}); writeFileSync(join(process.env.CHALLAN_AUDIT_PDF_DIR,`long-active-${copiesPerPage}.pdf`),report.pdf); }
    if (report.failures.length) {
      assert.equal(report.failures.length,1);
      assert.equal(report.failures[0].challanNumber,"CH-BB5B65199FBC5D3377011C64");
      assert.equal(report.failures[0].suggestedTemplate.copiesPerPage,1);
      const retry=await render("synthetic-school",[record],{template:report.failures[0].suggestedTemplate});
      if (process.env.CHALLAN_AUDIT_PDF_DIR) writeFileSync(join(process.env.CHALLAN_AUDIT_PDF_DIR,`long-retry-${copiesPerPage}.pdf`),retry.pdf);
      assert.equal(retry.failures.length,0,JSON.stringify(retry.failures));
      assert.equal(retry.renderedChallanIds.length,1);
      assert.equal(pageCount(retry.pdf),2);
    } else {
      assert.equal(report.renderedChallanIds.length,1);
      assert.equal(pageCount(report.pdf),copiesPerPage===1?2:1);
    }
  }
});

test("one overfull challan is reported while valid records render and can be retried on a larger cell",async()=>{
  const template=layout({copiesPerPage:4,rows:2,columns:2,copyLabels:["SCHOOL COPY","STUDENT COPY"]});
  const valid={...row(1),_id:"VALID-1"};
  const oversized={...row(2),_id:"OVERSIZED-2",challanNumber:"SYNTHETIC-OVERSIZED",fatherName:"LongGuardianNameWithoutSpaces".repeat(105)};
  const report=await render("synthetic-school",[valid,oversized],{template});
  assert.deepEqual(report.renderedChallanIds,["VALID-1"]);
  assert.equal(report.failures.length,1);
  assert.equal(report.failures[0].challanId,"OVERSIZED-2");
  assert.equal(report.failures[0].field,"father or guardian name");
  const retry=await render("synthetic-school",[oversized],{template:report.failures[0].suggestedTemplate});
  assert.equal(retry.failures.length,0);
  assert.deepEqual(retry.renderedChallanIds,["OVERSIZED-2"]);
});

test("actual challan PDF renderer emits pages from the selected dynamic layouts",async()=>{
  const scenarios=[
    {template:layout({design:"traditional",copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:4,rows:2,columns:2}),records:[row(1),row(2)],expected:1},
    {template:layout({copyLabels:["SCHOOL COPY","BANK COPY","STUDENT COPY"],copiesPerPage:3,rows:3,columns:1,design:"traditional"}),records:[row(1),row(2)],expected:2},
    {template:layout({copyLabels:["STUDENT COPY"],copiesPerPage:3,rows:3,columns:1}),records:[row(1),row(2),row(3)],expected:1},
    {template:layout({copyLabels:["SCHOOL COPY","STUDENT COPY"],copiesPerPage:2,rows:2,columns:1}),records:[row(1),row(2)],expected:2},
    {template:layout({copyLabels:["STUDENT COPY"],copiesPerPage:1,rows:1,columns:1}),records:[row(1)],expected:1},
    {template:layout({copyLabels:["STUDENT COPY"],copiesPerPage:4,rows:2,columns:2}),records:[row(1),row(2),row(3),row(4)],expected:1},
  ];
  for(const [scenarioIndex,scenario] of scenarios.entries()){
    const pdf=await renderBuffer("synthetic-school",scenario.records,{template:scenario.template});
    assert.equal(pdf.subarray(0,4).toString(),"%PDF");
    assert.equal(pageCount(pdf),scenario.expected);
    if (process.env.CHALLAN_AUDIT_PDF_DIR) { mkdirSync(process.env.CHALLAN_AUDIT_PDF_DIR,{recursive:true}); writeFileSync(join(process.env.CHALLAN_AUDIT_PDF_DIR,`layout-${scenario.template.copiesPerPage}-${scenarioIndex+1}.pdf`),pdf); }
  }
});
