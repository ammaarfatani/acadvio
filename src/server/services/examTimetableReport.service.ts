import { ExamSchedule, ExamTimetable } from "../models/exam.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { Subject } from "../models/subject.model";
import { SchoolService } from "./school.service";
const PDFDocument = require("pdfkit");

export type TimetableFilters = { examId: string; classId?: string; sectionId?: string; subjectId?: string; date?: string };
export async function examTimetableReport(schoolId: string, filters: TimetableFilters) {
  const exam: any = await ExamSchedule.findOne({ _id: filters.examId, schoolId }).lean();
  if (!exam) throw { statusCode: 404, message: "Examination not found." };
  const query = { schoolId, examId: filters.examId, ...(filters.classId ? { classId: filters.classId } : {}), ...(filters.sectionId ? { sectionId: filters.sectionId } : {}), ...(filters.subjectId ? { subjectId: filters.subjectId } : {}), ...(filters.date ? { date: filters.date } : {}) };
  const papers: any[] = await ExamTimetable.find(query).sort({ date: 1, startTime: 1, classId: 1, sectionId: 1 }).lean();
  const classIds = [...new Set(papers.map((paper) => String(paper.classId)))];
  const sectionIds = [...new Set(papers.map((paper) => String(paper.sectionId)))];
  const subjectIds = [...new Set(papers.map((paper) => String(paper.subjectId)))];
  const [classes, sections, subjects] = await Promise.all([
    ClassModel.find({ schoolId, _id: { $in: classIds } }).select("name").lean(),
    SectionModel.find({ schoolId, _id: { $in: sectionIds } }).select("name").lean(),
    Subject.find({ schoolId, _id: { $in: subjectIds } }).select("name").lean(),
  ]);
  const names = (items: any[]) => new Map(items.map((item) => [String(item._id), item.name]));
  const classNames = names(classes), sectionNames = names(sections), subjectNames = names(subjects);
  return { exam: { id: String(exam._id), title: exam.title, session: exam.academicSessionName || "", startDate: exam.startDate, endDate: exam.endDate, status: exam.status }, papers: papers.map((paper) => ({ id: String(paper._id), date: paper.date, startTime: paper.startTime, endTime: paper.endTime, classId: String(paper.classId), className: classNames.get(String(paper.classId)) || "Class", sectionId: String(paper.sectionId), sectionName: sectionNames.get(String(paper.sectionId)) || "Section", subjectId: String(paper.subjectId), subjectName: subjectNames.get(String(paper.subjectId)) || "Subject", room: paper.room || "" })) };
}

export async function examTimetableReportPdf(schoolId: string, filters: TimetableFilters) {
  const [report, school] = await Promise.all([examTimetableReport(schoolId, filters), SchoolService.getSchoolProfile(schoolId)]);
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true, info: { Title: `${report.exam.title} timetable` } });
  const chunks: Buffer[] = [];
  const output = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const headers = ["Date", "Class", "Section", "Subject", "Time", "Room"];
  const widths = [82, 112, 90, 185, 115, 126];
  const x = 36;
  const drawHeader = () => {
    doc.font("Helvetica-Bold").fontSize(17).fillColor("#9f1119").text(school.name || "School", x, 32, { width: 770, align: "center" });
    doc.fontSize(13).fillColor("#111111").text(`${report.exam.title} · Examination Timetable`, x, 61, { width: 770, align: "center" });
    doc.font("Helvetica").fontSize(8).fillColor("#555555").text(`${report.exam.session} · ${report.exam.status} · ${new Date(report.exam.startDate).toISOString().slice(0, 10)} to ${new Date(report.exam.endDate).toISOString().slice(0, 10)}`, x, 82, { width: 770, align: "center" });
    let offset = x; doc.rect(x, 105, 770, 23).fill("#9f1119");
    headers.forEach((header, index) => { doc.font("Helvetica-Bold").fontSize(9).fillColor("#ffffff").text(header, offset + 6, 112, { width: widths[index] - 12 }); offset += widths[index]; });
    return 128;
  };
  let y = drawHeader();
  for (const [index, paper] of report.papers.entries()) {
    if (y > 525) { doc.addPage(); y = drawHeader(); }
    if (index % 2 === 0) doc.rect(x, y, 770, 25).fill("#f4f4f5");
    const values = [paper.date, paper.className, paper.sectionName, paper.subjectName, `${paper.startTime}–${paper.endTime}`, paper.room || "—"];
    let offset = x; values.forEach((value, column) => { doc.font("Helvetica").fontSize(9).fillColor("#222222").text(value, offset + 6, y + 7, { width: widths[column] - 12, lineBreak: false, ellipsis: true }); offset += widths[column]; }); y += 25;
  }
  if (!report.papers.length) doc.font("Helvetica").fontSize(11).fillColor("#666666").text("No papers match the selected filters.", x + 12, y + 18);
  const pageCount = doc.bufferedPageRange().count;
  for (let page = 0; page < pageCount; page++) { doc.switchToPage(page); doc.font("Helvetica").fontSize(8).fillColor("#777777").text(`Page ${page + 1} of ${pageCount}`, 690, 565, { width: 115, align: "right" }); }
  doc.end(); return { file: await output, filename: `${report.exam.title.replace(/[^a-z0-9]+/gi, "-")}-timetable.pdf` };
}
