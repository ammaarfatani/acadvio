import * as XLSX from "xlsx";
import { Expense } from "../models/fee.model";
import { SchoolService } from "./school.service";

const PDFDocument = require("pdfkit");
export type ExpenseReportFilters = { from: string; to: string; category?: string };

function dateBoundary(value: string, end = false) {
  const date = new Date(`${value}T00:00:00+05:00`);
  if (end) date.setUTCDate(date.getUTCDate() + 1);
  return date;
}

export async function expenseReport(schoolId: string, filters: ExpenseReportFilters, format: "pdf" | "xlsx") {
  const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
  if (!validDate(filters.from) || !validDate(filters.to) || filters.from > filters.to)
    throw { statusCode: 400, message: "Choose a valid expense date range." };
  const query: any = { schoolId, isVoided: { $ne: true }, category: { $ne: "Salary" }, expenseDate: { $gte: dateBoundary(filters.from), $lt: dateBoundary(filters.to, true) } };
  if (filters.category && filters.category !== "ALL") query.category = filters.category;
  const [school, expenses] = await Promise.all([
    SchoolService.getSchoolProfile(schoolId),
    Expense.find(query).sort({ expenseDate: 1, _id: 1 }).lean(),
  ]);
  const rows = expenses.map((item: any) => ({
    ExpenseID: String(item._id), Title: item.title, Category: item.category,
    Date: item.expenseDate, AmountPKR: Number(item.amountPKR || 0),
    PaymentMethod: item.paymentMethod, Vendor: item.vendorName || "",
    Reference: item.receiptRef || "", Notes: item.description || "",
  }));
  const categories = new Map<string, number>();
  for (const row of rows) categories.set(row.Category, (categories.get(row.Category) || 0) + row.AmountPKR);
  const total = rows.reduce((sum, row) => sum + row.AmountPKR, 0);
  const categoryLabel = filters.category && filters.category !== "ALL" ? filters.category : "All categories";
  const title = `${school.name} Expense Report`;
  const filename = `Acadivo_Expense_Report_${filters.from}_${filters.to}`;
  if (format === "xlsx") {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      [school.name], [title], [`Period: ${filters.from} to ${filters.to}`], [`Category: ${categoryLabel}`], [],
      ["Expense ID", "Title", "Category", "Date", "Amount (PKR)", "Payment Method", "Vendor", "Reference", "Notes"],
      ...rows.map(row => [row.ExpenseID, row.Title, row.Category, row.Date, row.AmountPKR, row.PaymentMethod, row.Vendor, row.Reference, row.Notes]),
      [], ["Category totals"], ["Category", "Amount (PKR)"],
      ...[...categories].sort(([a], [b]) => a.localeCompare(b)), ["Grand total", total],
    ], { cellDates: true });
    sheet["!cols"] = [18, 28, 20, 14, 16, 20, 24, 20, 44].map(wch => ({ wch }));
    XLSX.utils.book_append_sheet(book, sheet, "Expenses");
    return { buffer: XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer, filename: `${filename}.xlsx`, contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  }
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 36, bufferPages: true, info: { Title: title, Author: school.name } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const money = (value: number) => `PKR ${value.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  doc.font("Helvetica-Bold").fontSize(16).text(school.name, { align: "center" });
  doc.fontSize(12).text(title, { align: "center" });
  doc.font("Helvetica").fontSize(9).text(`${filters.from} to ${filters.to} · ${categoryLabel}`, { align: "center" });
  doc.moveDown();
  const cols = [34, 175, 90, 70, 85, 95, 125, 100];
  const labels = ["#", "Title", "Category", "Date", "Amount", "Payment", "Vendor", "Reference"];
  const row = (values: string[], bold = false) => {
    if (doc.y > 520) doc.addPage();
    let x = 36; const y = doc.y;
    doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(8);
    values.forEach((value, index) => { doc.text(value, x + 3, y + 3, { width: cols[index] - 6, height: 26, ellipsis: true }); x += cols[index]; });
    doc.moveTo(36, y + 26).lineTo(806, y + 26).strokeColor("#dddddd").stroke();
    doc.y = y + 26;
  };
  row(labels, true);
  rows.forEach((item, index) => row([String(index + 1), item.Title, item.Category, new Date(item.Date).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" }), money(item.AmountPKR), item.PaymentMethod, item.Vendor, item.Reference]));
  doc.moveDown(); doc.font("Helvetica-Bold").fontSize(10).text("Category totals");
  for (const [categoryName, value] of [...categories].sort(([a], [b]) => a.localeCompare(b))) doc.font("Helvetica").fontSize(9).text(`${categoryName}: ${money(value)}`);
  doc.moveDown(0.5); doc.font("Helvetica-Bold").fontSize(11).text(`Grand total: ${money(total)}`);
  doc.end();
  return { buffer: await done, filename: `${filename}.pdf`, contentType: "application/pdf" };
}
