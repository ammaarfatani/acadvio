import * as XLSX from "xlsx";
import { Student } from "../models/student.model";
import { FeeStructure } from "../models/fee.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { ClassCategory } from "../models/classCategory.model";
import { Branch } from "../models/branch.model";
import { AuthenticatedUser } from "../middlewares/auth.middleware";
import { branchContext } from "../utils/branchScope";
import { SchoolService } from "./school.service";
import { FeeCalculationService } from "./feeCalculation.service";
import { studentFeeAssignment } from "../../lib/student-fee-assignment";
import { normalizeCardImage } from "./identityCardRender.service";
import { registerReportFonts } from "./reportFonts";

const PDFDocument = require("pdfkit");
const MAX_MATCHING_ROWS = 50000;
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
export const safeStudentDirectorySpreadsheetCell = (value: unknown) => {
  if (typeof value !== "string") return value ?? "";
  return /^[=+@\-\t\r]/.test(value) ? `'${value}` : value;
};
const karachiMonth = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit" }).format(date);
const clean = (value: any) => String(value ?? "").trim();

export type StudentFeeDirectoryFilters = {
  feeStructureIds: string[];
  feeCategory: "ALL" | "FREE" | "PAID" | "UNASSIGNED";
  classCategoryId: string;
  classId: string;
  sectionId: string;
  status: "ALL" | "ACTIVE" | "INACTIVE";
  search: string;
  page: number;
  pageSize: 25 | 50 | 100;
  sortBy: "studentName" | "studentId" | "admissionNumber" | "guardianName" | "className" | "sectionName" | "categoryName" | "feeStructureTitle" | "originalFee" | "concessionAmount" | "effectiveMonthlyFee" | "feeStatus" | "studentStatus";
  sortOrder: "asc" | "desc";
};

export function calculateEffectiveStudentFee(student: any, structure: any, assignment: any, schoolPolicy: any, month: string, dueDate: Date) {
  if (!structure) return { originalFee: null, concessionAmount: 0, effectiveMonthlyFee: null, feeStatus: "UNASSIGNED" as const };
  const calculation = FeeCalculationService.calculateStudentChallan({
    student: { ...student, feeStructureId: structure._id, feeStructureTitle: structure.title, concessionType: assignment?.concessionType, concessionValue: assignment?.concessionValue, concessionReason: assignment?.concessionReason },
    structure,
    schoolPolicy,
    month,
    dueDate,
    previousBalance: 0,
    isFirstChallanForStudent: false,
  });
  const originalFee = roundMoney(calculation.originalTotalPKR);
  const effectiveMonthlyFee = roundMoney(calculation.netMonthlyFeePKR);
  return { originalFee, effectiveMonthlyFee, concessionAmount: roundMoney(Math.max(0, originalFee - effectiveMonthlyFee)), feeStatus: effectiveMonthlyFee === 0 ? "FREE" as const : "PAID" as const };
}

export async function studentFeeDirectoryOptions(actor: AuthenticatedUser) {
  const [structures, categories, classes, sections, school] = await Promise.all([
    FeeStructure.find({ schoolId: actor.schoolId }).sort({ title: 1 }).select("_id title totalMonthlyFee className").lean(),
    ClassCategory.find({ schoolId: actor.schoolId, status: "ACTIVE" }).sort({ displayOrder: 1, name: 1 }).select("_id name").lean(),
    ClassModel.find({ schoolId: actor.schoolId }).sort({ name: 1 }).select("_id name classCategoryId").lean(),
    SectionModel.find({ schoolId: actor.schoolId }).sort({ name: 1 }).select("_id name classId").lean(),
    SchoolService.getSchoolProfile(actor.schoolId!),
  ]);
  return {
    structures: structures.map((row: any) => ({ id: String(row._id), title: row.title, className: row.className || "All classes", monthlyFee: Number(row.totalMonthlyFee || 0) })),
    categories: categories.map((row: any) => ({ id: String(row._id), name: row.name })),
    classes: classes.map((row: any) => ({ id: String(row._id), name: row.name, categoryId: String(row.classCategoryId || "") })),
    sections: sections.map((row: any) => ({ id: String(row._id), name: row.name, classId: String(row.classId) })),
    branchName: branchContext.getStore()?.branchId ? (await Branch.findOne({ _id: branchContext.getStore()!.branchId, organizationId: actor.schoolId }).select("name").lean() as any)?.name || "" : "",
    schoolName: school.name,
    currency: school.currency || "PKR",
  };
}

function currentClassFilter(categoryId: string, classId: string, sectionId: string, schoolId: string) {
  return (async () => {
    let classIds: string[] | undefined;
    if (categoryId) {
      const category: any = await ClassCategory.findOne({ _id: categoryId, schoolId }).select("_id").lean();
      if (!category) throw { statusCode: 400, message: "Choose a valid class category." };
      const matchingClasses: any[] = await ClassModel.find({ schoolId, classCategoryId: category._id }).select("_id").lean();
      classIds = matchingClasses.map((row) => String(row._id));
    }
    if (classId) {
      const cls: any = await ClassModel.findOne({ _id: classId, schoolId }).select("_id classCategoryId").lean();
      if (!cls || (categoryId && String(cls.classCategoryId || "") !== categoryId)) throw { statusCode: 400, message: "Choose a class within the selected category." };
      classIds = [String(cls._id)];
    }
    let sectionConstraint: any = {};
    if (sectionId) {
      const section: any = await SectionModel.findOne({ _id: sectionId, schoolId }).select("_id classId").lean();
      if (!section || (classIds && !classIds.includes(String(section.classId)))) throw { statusCode: 400, message: "Choose a section within the selected class." };
      sectionConstraint = { sectionId: section._id };
      classIds = [String(section.classId)];
    }
    return { classIds, sectionConstraint };
  })();
}

const readableSort: Record<StudentFeeDirectoryFilters["sortBy"], (row: any) => any> = {
  studentName: (row) => row.studentName, studentId: (row) => row.studentId, admissionNumber: (row) => row.admissionNumber,
  guardianName: (row) => row.guardianName, className: (row) => row.className, sectionName: (row) => row.sectionName,
  categoryName: (row) => row.categoryName, feeStructureTitle: (row) => row.feeStructureTitle,
  originalFee: (row) => row.originalFee, concessionAmount: (row) => row.concessionAmount,
  effectiveMonthlyFee: (row) => row.effectiveMonthlyFee ?? -1, feeStatus: (row) => row.feeStatus, studentStatus: (row) => row.studentStatus,
};

export async function buildStudentFeeDirectory(actor: AuthenticatedUser, filters: StudentFeeDirectoryFilters, includeAll = false) {
  if (!actor.schoolId) throw { statusCode: 403, message: "School access is required." };
  const schoolId = actor.schoolId;
  const { classIds, sectionConstraint } = await currentClassFilter(filters.classCategoryId, filters.classId, filters.sectionId, schoolId);
  const query: any = { schoolId };
  if (classIds) query.classId = { $in: classIds };
  Object.assign(query, sectionConstraint);
  if (filters.status === "ACTIVE") query.status = "ACTIVE";
  if (filters.status === "INACTIVE") query.status = { $ne: "ACTIVE" };
  if (filters.search) {
    const escaped = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "i");
    query.$or = [{ name: pattern }, { studentId: pattern }, { rollNumber: pattern }, { admissionNumber: pattern }];
  }
  const [structureDocs, classes, categories, school] = await Promise.all([
    FeeStructure.find({ schoolId }).select("_id title tuitionFee examFee transportFee libraryFee computerFee customCharges otherCharges defaultDiscount classScope classId className sectionId academicSession earlyPaymentDiscount lateFeeFinePolicy lateFeeFineRate dueDateDay").lean(),
    ClassModel.find({ schoolId }).select("_id name classCategoryId classCategoryName").lean(),
    ClassCategory.find({ schoolId }).select("_id name").lean(),
    SchoolService.getSchoolProfile(schoolId),
  ]);
  const structuresById = new Map<string, any>(structureDocs.map((item: any) => [String(item._id), item]));
  const classesById = new Map<string, any>((classes as any[]).map((item) => [String(item._id), item]));
  const categoriesById = new Map<string, string>((categories as any[]).map((item) => [String(item._id), item.name]));
  const selectedStructureIds = new Set(filters.feeStructureIds);
  for (const structureId of selectedStructureIds) {
    if (!structuresById.has(structureId)) throw { statusCode: 400, message: "A selected fee structure is no longer available. Refresh the filters." };
  }
  const now = new Date();
  const month = karachiMonth(now);
  const dueDate = new Date(`${month}-01T00:00:00+05:00`);
  dueDate.setDate(Math.min(28, Number((school as any).feePolicy?.dueDateDay || 10)));
  const rows: any[] = [];
  const cursor = Student.find(query).select("studentId admissionNumber name parentInfo classId className sectionId sectionName rollNumber feeStructureId feeStructureTitle concessionType concessionValue concessionReason feeStructureHistory status academicSessionName").sort({ _id: 1 }).lean().cursor({ batchSize: 500 });
  for await (const student of cursor as any) {
    const assignment: any = studentFeeAssignment(student, month, now);
    const assignedId = assignment?.feeStructureId ? String(assignment.feeStructureId) : "";
    if (selectedStructureIds.size && !selectedStructureIds.has(assignedId)) continue;
    const structure = assignedId ? structuresById.get(assignedId) : undefined;
    const cls = classesById.get(String(student.classId));
    const categoryId = cls?.classCategoryId ? String(cls.classCategoryId) : "";
    const categoryName = categoriesById.get(categoryId) || cls?.classCategoryName || student.classCategoryName || "Uncategorized";
    let { originalFee, concessionAmount, effectiveMonthlyFee, feeStatus } = calculateEffectiveStudentFee(student, structure, assignment, (school as any).feePolicy, month, dueDate);
    let feeStructureTitle = clean(assignment?.feeStructureTitle || student.feeStructureTitle) || (assignedId ? "Unavailable structure" : "Unassigned");
    if (structure) {
      feeStructureTitle = structure.title;
    }
    if (filters.feeCategory !== "ALL" && filters.feeCategory !== feeStatus) continue;
    const studentStatus = student.status === "ACTIVE" ? "ACTIVE" : "INACTIVE";
    rows.push({
      studentName: clean(student.name), studentId: clean(student.studentId), rollNumber: clean(student.rollNumber),
      admissionNumber: clean(student.admissionNumber), guardianName: clean(student.parentInfo?.fatherName || student.parentInfo?.guardianName),
      className: clean(cls?.name || student.className) || "—", sectionName: clean(student.sectionName) || "—", categoryName,
      feeStructureTitle, originalFee, concessionAmount, effectiveMonthlyFee, feeStatus, studentStatus,
    });
    if (rows.length > MAX_MATCHING_ROWS) throw { statusCode: 413, message: `More than ${MAX_MATCHING_ROWS.toLocaleString()} students match. Add a class, status, or search filter to export this directory safely.` };
  }
  const getter = readableSort[filters.sortBy];
  rows.sort((a, b) => {
    const left = getter(a), right = getter(b);
    const compare = typeof left === "number" && typeof right === "number" ? left - right : String(left ?? "").localeCompare(String(right ?? ""), undefined, { numeric: true, sensitivity: "base" });
    return (filters.sortOrder === "desc" ? -compare : compare) || a.admissionNumber.localeCompare(b.admissionNumber, undefined, { numeric: true });
  });
  const total = rows.length;
  const summary = {
    totalStudents: total,
    freeStudents: rows.filter((row) => row.feeStatus === "FREE").length,
    paidStudents: rows.filter((row) => row.feeStatus === "PAID").length,
    unassignedStudents: rows.filter((row) => row.feeStatus === "UNASSIGNED").length,
    totalEffectiveMonthlyFees: roundMoney(rows.reduce((sum, row) => sum + (row.effectiveMonthlyFee || 0), 0)),
  };
  const start = (filters.page - 1) * filters.pageSize;
  const profile = await SchoolService.getSchoolProfile(schoolId);
  const branchContextValue = branchContext.getStore();
  const branch = branchContextValue?.branchId ? await Branch.findOne({ _id: branchContextValue.branchId, organizationId: schoolId }).select("name").lean() as any : null;
  const selectedStructureNames = filters.feeStructureIds.map((structureId) => structuresById.get(structureId)?.title).filter(Boolean);
  const selectedCategoryName = filters.classCategoryId ? categoriesById.get(filters.classCategoryId) : "";
  const selectedClassName = filters.classId ? classesById.get(filters.classId)?.name : "";
  const selectedSection: any = filters.sectionId ? await SectionModel.findOne({ _id: filters.sectionId, schoolId }).select("name").lean() : null;
  const filterLabels = [
    selectedStructureNames.length ? `Fee structures: ${selectedStructureNames.join(", ")}` : "Fee structures: all",
    `Fee category: ${filters.feeCategory}`,
    `Class category: ${selectedCategoryName || "all"}`,
    `Class: ${selectedClassName || "all"}`,
    `Section: ${clean(selectedSection?.name) || "all"}`,
    `Student status: ${filters.status}`,
    filters.search ? `Search: ${filters.search}` : "Search: none",
  ].join(" · ");
  return {
    rows: includeAll ? rows : rows.slice(start, start + filters.pageSize), total, page: filters.page, pageSize: filters.pageSize,
    totalPages: Math.max(1, Math.ceil(total / filters.pageSize)), summary, month,
    metadata: { schoolName: (profile as any).name, branchName: branch?.name || "", currency: (profile as any).currency || "PKR", generatedAt: new Date().toISOString(), filters, filterLabels },
  };
}

export async function exportStudentFeeDirectory(actor: AuthenticatedUser, filters: StudentFeeDirectoryFilters, format: "xlsx" | "pdf") {
  const report = await buildStudentFeeDirectory(actor, { ...filters, page: 1, pageSize: 100 }, true);
  // Exports use every record matching the supplied filters, not the preview page.
  const allRows = report.rows;
  const columns = ["Student Name", "Student ID", "Roll Number", "Admission Number", "Father / Guardian", "Class", "Section", "Class Category", "Fee Structure", "Original Monthly Fee", "Concession / Override", "Effective Monthly Fee", "Fee Status", "Student Status"];
  if (format === "xlsx") {
    const workbook = XLSX.utils.book_new();
    const summary = [
      [safeStudentDirectorySpreadsheetCell(report.metadata.schoolName)], [safeStudentDirectorySpreadsheetCell(report.metadata.branchName ? `Branch: ${report.metadata.branchName}` : "All authorized branches")],
      ["Student Directory — Fee Structure Wise"], [safeStudentDirectorySpreadsheetCell(`Generated: ${new Date(report.metadata.generatedAt).toLocaleString("en-PK", { timeZone: "Asia/Karachi" })}`)],
      [safeStudentDirectorySpreadsheetCell(`Current recurring fee as of ${report.month}; temporary waivers and paid challans are excluded.`)],
      ["Total matching students", report.summary.totalStudents], ["Free students", report.summary.freeStudents], ["Paid students", report.summary.paidStudents],
      ["Unassigned students", report.summary.unassignedStudents], ["Total effective monthly fees", report.summary.totalEffectiveMonthlyFees], [],
      ["Applied filters", safeStudentDirectorySpreadsheetCell(report.metadata.filterLabels)], [], columns,
    ];
    const values = [...summary, ...allRows.map((row: any) => [row.studentName, row.studentId, row.rollNumber, row.admissionNumber, row.guardianName, row.className, row.sectionName, row.categoryName, row.feeStructureTitle, row.originalFee, row.concessionAmount, row.effectiveMonthlyFee, row.feeStatus, row.studentStatus].map(safeStudentDirectorySpreadsheetCell))];
    const sheet = XLSX.utils.aoa_to_sheet(values);
    sheet["!cols"] = [26, 18, 16, 19, 25, 18, 16, 20, 28, 20, 22, 22, 16, 17].map((wch) => ({ wch }));
    const tableHeaderRow = summary.length - 1;
    sheet["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: tableHeaderRow, c: 0 }, e: { r: Math.max(tableHeaderRow, values.length - 1), c: columns.length - 1 } }) };
    for (let r = tableHeaderRow + 1; r < values.length; r++) for (const c of [9, 10, 11]) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })]; if (cell && typeof cell.v === "number") cell.z = "#,##0.00";
    }
    XLSX.utils.book_append_sheet(workbook, sheet, "Student Fee Directory");
    return { data: XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer, filename: `Acadivo_Student_Fee_Directory_${report.month}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
  const school = await SchoolService.getSchoolProfile(actor.schoolId!);
  const logo = await normalizeCardImage((school as any).logoUrl);
  const doc = registerReportFonts(new PDFDocument({ size: "A4", layout: "landscape", margin: 26, bufferPages: true, info: { Title: "Student Directory — Fee Structure Wise", Author: (school as any).name } }));
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const widths = [86, 54, 38, 60, 76, 42, 40, 56, 68, 48, 52, 54, 48, 55];
  const margin = 26, tableWidth = widths.reduce((a, b) => a + b, 0);
  const headers = ["Student", "Student ID", "Roll", "Admission #", "Father / Guardian", "Class", "Section", "Category", "Fee Structure", "Original", "Concession", "Effective", "Fee Status", "Student Status"];
  let rowNo = 0;
  const drawHeader = (continued = false) => {
    if (logo) doc.image(Buffer.from(logo.split(",")[1], "base64"), margin, 22, { fit: [40, 34] });
    doc.fillColor("#b20913").font("Helvetica-Bold").fontSize(8).text("OFFICIAL SCHOOL REPORT", margin + (logo ? 50 : 0), 22);
    doc.fillColor("#202631").fontSize(15).text((school as any).name || "School", margin + (logo ? 50 : 0), 34, { width: 490, ellipsis: true });
    if (report.metadata.branchName) doc.fillColor("#52525b").font("Helvetica").fontSize(8).text(report.metadata.branchName, margin + 540, 28, { width: 200, align: "right" });
    doc.fillColor("#b20913").font("Helvetica-Bold").fontSize(12).text("Student Directory — Fee Structure Wise" + (continued ? " (continued)" : ""), margin, 66);
    doc.fillColor("#52525b").font("Helvetica").fontSize(7).text(`Current recurring fees · ${report.month} · Generated ${new Date(report.metadata.generatedAt).toLocaleString("en-PK", { timeZone: "Asia/Karachi" })} · ${report.metadata.filterLabels}`, margin, 83, { width: tableWidth, height: 20, ellipsis: true });
    doc.text(`Students ${report.summary.totalStudents} · Free ${report.summary.freeStudents} · Paid ${report.summary.paidStudents} · Unassigned ${report.summary.unassignedStudents} · Effective monthly total ${report.summary.totalEffectiveMonthlyFees.toLocaleString()} ${report.metadata.currency}`, margin, 96, { width: tableWidth });
    let x = margin, y = 116, h = 27;
    doc.rect(margin, y, tableWidth, h).fill("#f3f4f6");
    headers.forEach((heading, i) => { doc.fillColor("#202631").font("Helvetica-Bold").fontSize(6).text(heading, x + 3, y + 7, { width: widths[i] - 6, height: h - 6 }); x += widths[i]; });
    doc.y = y + h;
  };
  const paintRow = (values: any[]) => {
    const textValues = values.map((value, index) => [9, 10, 11].includes(index) && typeof value === "number" ? value.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value ?? "—"));
    const measuredHeights = textValues.map((text, index) => doc.heightOfString(text || "—", { width: widths[index] - 6, font: "Helvetica", fontSize: 6 }));
    const lineHeight = Math.max(20, ...measuredHeights.map((height) => height + 8));
    if (doc.y + lineHeight > doc.page.height - 32) { doc.addPage(); drawHeader(true); }
    const y = doc.y, fill = rowNo % 2 ? "#fafafa" : "#ffffff";
    doc.rect(margin, y, tableWidth, lineHeight).fill(fill);
    let x = margin;
    textValues.forEach((text, i) => {
      doc.fillColor("#27272a").font("Helvetica").fontSize(6).text(text || "—", x + 3, y + 4, { width: widths[i] - 6, height: lineHeight - 6 });
      x += widths[i];
    });
    doc.strokeColor("#e4e4e7").moveTo(margin, y + lineHeight).lineTo(margin + tableWidth, y + lineHeight).stroke();
    doc.y = y + lineHeight; rowNo++;
  };
  drawHeader();
  for (const row of allRows) paintRow([row.studentName, row.studentId, row.rollNumber, row.admissionNumber, row.guardianName, row.className, row.sectionName, row.categoryName, row.feeStructureTitle, row.originalFee, row.concessionAmount, row.effectiveMonthlyFee, row.feeStatus, row.studentStatus]);
  if (!allRows.length) doc.fillColor("#52525b").font("Helvetica").fontSize(10).text("No students match the selected filters.", margin, doc.y + 12);
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) { doc.switchToPage(i); doc.fillColor("#71717a").font("Helvetica").fontSize(7).text(`Page ${i + 1} / ${range.count}`, margin, doc.page.height - 22, { width: tableWidth, align: "right" }); }
  doc.end();
  return { data: await done, filename: `Acadivo_Student_Fee_Directory_${report.month}.pdf`, contentType: "application/pdf" };
}

