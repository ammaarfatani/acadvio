import { SchoolService } from "./school.service";
import { normalizeCardImage } from "./identityCardRender.service";
import { FeeCalculationService } from "./feeCalculation.service";
import { challanGeometry, challanTemplateSchema, defaultChallanTemplate, getFreeChallanLabel, packChallanCopies, ChallanTemplate, normalizeStoredChallanTemplate } from "../../lib/challan-template";
const PDFDocument = require("pdfkit");
export interface ChallanPrintOptions { template?: ChallanTemplate; /** Explicit fixture profile for isolated renderer tests; never accepted from routes. */ schoolProfile?: any; }
export interface ChallanPdfFailure { challanId: string; challanNumber: string; field: string; message: string; suggestedTemplate: ChallanTemplate; }
export interface ChallanPdfReport { pdf: Buffer; renderedChallanIds: string[]; failures: ChallanPdfFailure[]; copyLabels: string[]; copiesPerPage: number; }
const money = (n: any) => Number(n || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (d: any) => d && !isNaN(new Date(d).getTime()) ? new Date(d).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" }) : "-";

type AdaptiveCell = { text: string; width: number; bold?: boolean; align?: "left" | "right" | "center"; size?: number; indent?: number; rightInset?: number };
function textWithBreakableTokens(doc: any, value: string, width: number, font: string, size: number) {
  doc.font(font).fontSize(size);
  return value.split(/(\s+)/u).map((token) => {
    if (!token || /^\s+$/u.test(token) || doc.widthOfString(token) <= width) return token;
    const chunks: string[] = [];
    let chunk = "";
    for (const character of Array.from(token)) {
      if (chunk && doc.widthOfString(chunk + character) > width) { chunks.push(chunk); chunk = character; }
      else chunk += character;
    }
    if (chunk) chunks.push(chunk);
    return chunks.join("\n");
  }).join("");
}
function measureAdaptiveCell(doc: any, cell: AdaptiveCell, width: number) {
  const font = cell.bold ? "Helvetica-Bold" : "Helvetica";
  let size = cell.size || 7;
  const minSize = 5.25;
  let text = "";
  let height = 0;
  while (size >= minSize) {
    text = textWithBreakableTokens(doc, cell.text, Math.max(2, width - 6), font, size);
    doc.font(font).fontSize(size);
    height = doc.heightOfString(text, { width: Math.max(2, width - 6), lineGap: 0, paragraphGap: 0 });
    if (height <= 24 || size === minSize) break;
    size = Math.max(minSize, size - 0.25);
  }
  return { ...cell, font, size, text, height };
}

class ChallanContentOverflow extends Error {
  readonly statusCode = 422;
  constructor(readonly challanNumber: string, readonly field: string, readonly suggestedCopiesPerPage: number) {
    super(`Challan ${challanNumber} has more content than fits this A4 layout at a readable font size (${field}). Preview it with one challan copy per page or reduce optional fields.`);
    this.name = "ChallanContentOverflow";
  }
}

export class ChallanPdfService {
  static generateStudentChallanPdf(schoolId: string, challan: any, options: ChallanPrintOptions = {}): Promise<Buffer> {
    return this.generateClassChallanBatchPdf(schoolId, [challan], options);
  }
  static async generateClassChallanBatchPdf(schoolId: string, challans: any[], options: ChallanPrintOptions = {}): Promise<Buffer> {
    const report = await this.generateClassChallanBatchPdfReport(schoolId, challans, options);
    if (!report.renderedChallanIds.length && report.failures.length) {
      const first = report.failures[0];
      throw new ChallanContentOverflow(first.challanNumber, first.field, first.suggestedTemplate.copiesPerPage);
    }
    return report.pdf;
  }
  static async generateClassChallanBatchPdfReport(schoolId: string, challans: any[], options: ChallanPrintOptions = {}): Promise<ChallanPdfReport> {
    if (!challans.length) throw { statusCode: 400, message: "Select saved challans to print." };
    // The current school profile owns active branding and template settings. A challan
    // snapshot remains the source for its financial values, never for print layout.
    const profile = options.schoolProfile || await SchoolService.getSchoolProfile(schoolId);
    const doc = new PDFDocument({ autoFirstPage: false, bufferPages: true, info: { Title: "School fee challans" } });
    const chunks: Buffer[] = [];
    const done = new Promise<Buffer>((resolve, reject) => {
      doc.on("data", (b: Buffer) => chunks.push(b)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject);
    });
    const images = new Map<string, Buffer | undefined>();
    const groups = new Map<string, { template: ChallanTemplate; challans: any[] }>();
    const failures: ChallanPdfFailure[] = [];
    try {
      for (const c of challans) {
        const school = profile;
        const savedTemplate = profile.documentSettings?.challanTemplate;
        const parsedTemplate = options.template
          ? challanTemplateSchema.safeParse(options.template)
          : { success: true as const, data: normalizeStoredChallanTemplate(savedTemplate || defaultChallanTemplate()) };
        if (!parsedTemplate.success) throw { statusCode: 409, message: `Saved challan template for ${c.challanNumber || "this challan"} is invalid. Review School Admin document template settings before printing.` };
        const style = parsedTemplate.data;
        const key = JSON.stringify(style);
        if (!groups.has(key)) groups.set(key, { template: style, challans: [] });
        groups.get(key)!.challans.push(c);
        let logo: Buffer | undefined;
        if (school.logoUrl && style.logoPosition !== "hidden") {
          if (!images.has(school.logoUrl)) {
            let bytes: Buffer | undefined;
            try { const url = await normalizeCardImage(school.logoUrl); if (url?.includes("base64,")) bytes = Buffer.from(url.split(",")[1], "base64"); } catch {}
            images.set(school.logoUrl, bytes);
          }
          logo = images.get(school.logoUrl);
          if (logo && (style.monochrome || style.design === "minimal")) logo = await require("sharp")(logo).grayscale().png().toBuffer();
        }
        const branding = school.documentSettings?.branding || {};
        for (const imageUrl of [school.signature || branding.signature, school.stamp || branding.stamp].filter(Boolean)) {
          if (!images.has(imageUrl)) {
            let bytes: Buffer | undefined;
            try { const url = await normalizeCardImage(imageUrl); if (url?.includes("base64,")) bytes = Buffer.from(url.split(",")[1], "base64"); } catch {}
            images.set(imageUrl, bytes);
          }
        }
      }
      for (const group of groups.values()) {
        const parsed = group.template, layout = challanGeometry(parsed);
        const cellWidth = layout.cellWidth;
        const cellHeight = layout.cellHeight;
        const renderable: any[] = [];
        for (const challan of group.challans) {
          const school = profile;
          const branding = school.documentSettings?.branding || {};
          const logo = images.get(school.logoUrl), signature = images.get(school.signature || branding.signature), stamp = images.get(school.stamp || branding.stamp);
          const probe = new PDFDocument({ autoFirstPage: false });
          let failure: any = null;
          try {
            probe.addPage({ size: [layout.width, layout.height], margin: 0 });
            for (const copyLabel of parsed.copyLabels) this.panel(probe, school, challan, parsed, copyLabel, layout.margin + layout.offsetX, layout.margin, cellWidth, cellHeight, logo, signature, stamp);
          } catch (error) { failure = error; }
          finally { probe.end(); }
          if (failure) {
            const suggestedTemplate = normalizeStoredChallanTemplate({ ...parsed, copiesPerPage: 1, rows: 1, columns: 1, dimensionMode: "AUTO" });
            failures.push({ challanId: String(challan._id || ""), challanNumber: String(challan.challanNumber || "unknown"), field: failure.field || "document layout", message: failure.message || "This record could not fit the selected layout.", suggestedTemplate });
          } else renderable.push(challan);
        }
        group.challans = renderable;
        const pages = packChallanCopies(group.challans, parsed);
        for (const cells of pages) {
          doc.addPage({ size: [layout.width, layout.height], margin: 0 });
          if (parsed.separatorLines) this.separators(doc, layout, parsed.rows, parsed.columns, cellWidth, cellHeight);
          for (let i = 0; i < cells.length; i++) {
            const row = Math.floor(i / parsed.columns), column = i % parsed.columns;
            const x = layout.margin + column * (layout.panelWidth + layout.gap) + layout.offsetX, y = layout.margin + row * (cellHeight + layout.gap);
            const item = cells[i];
            const school = profile;
            const branding = school.documentSettings?.branding || {};
            const signature = school.signature || branding.signature, stamp = school.stamp || branding.stamp;
            this.panel(doc, school, item.challan, parsed, item.label, x, y, cellWidth, cellHeight, images.get(school.logoUrl), images.get(signature), images.get(stamp));
          }
        }
      }
      if (failures.length) {
        doc.addPage({ size: [595.28, 841.89], margin: 48 });
        doc.font("Helvetica-Bold").fontSize(14).fillColor("#111111").text("Some challans need a larger A4 cell", { align: "left" });
        doc.moveDown(0.6).font("Helvetica").fontSize(9).text("Successful challans are included in this file. The following records were skipped without changing their saved settings. Retry them with the suggested one-copy-per-page layout:");
        doc.moveDown(0.6);
        for (const failure of failures) doc.fontSize(9).text(`${failure.challanNumber} · ${failure.field} · Suggested: one copy per A4 page`, { paragraphGap: 4 });
      }
      doc.end();
      const pdf = await done;
      const activeTemplate = [...groups.values()][0]?.template || normalizeStoredChallanTemplate(profile.documentSettings?.challanTemplate || defaultChallanTemplate());
      return { pdf, renderedChallanIds: [...groups.values()].flatMap(group => group.challans.map(challan => String(challan._id || ""))), failures, copyLabels: activeTemplate.copyLabels, copiesPerPage: activeTemplate.copiesPerPage };
    } catch (error) { doc.end(); await done; throw error; }
  }
  private static separators(doc: any, geometry: any, rows: number, columns: number, cellWidth: number, cellHeight: number) {
    doc.save().strokeColor("#777777").lineWidth(0.45).dash(3, { space: 3 });
    for (let column = 1; column < columns; column++) { const x = geometry.margin + column * geometry.panelWidth + (column - 0.5) * geometry.gap; doc.moveTo(x, geometry.margin).lineTo(x, geometry.height - geometry.margin).stroke(); }
    for (let row = 1; row < rows; row++) { const y = geometry.margin + row * geometry.panelHeight + (row - 0.5) * geometry.gap; doc.moveTo(geometry.margin, y).lineTo(geometry.width - geometry.margin, y).stroke(); }
    doc.restore();
  }
  private static panel(doc: any, school: any, c: any, s: ChallanTemplate, label: string, x: number, y: number, w: number, h: number, logo?: Buffer, signature?: Buffer, stamp?: Buffer): number {
    const f = s.fontSize, pad = 4, ix = x + pad, iw = w - pad * 2;
    const visibility = s.fieldVisibility;
    const b = c.feeBreakdown || {};
    const freeLabel = getFreeChallanLabel(c);
    const trulyFree = Boolean(freeLabel);
    const ink = "#111111";
    const accent = s.monochrome || s.design === "minimal" || s.design === "traditional" ? ink : s.design === "classic" ? ink : s.color;
    const baseRowH = f + s.spacing + 3;
    const rowH = baseRowH;
    let signatureCellWidth = 0;
    let showSignature = false, showStamp = false;
    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const monthTag = (() => {
      const value = String(c.month || "");
      const iso = /^(\d{4})-(\d{2})/.exec(value);
      if (iso) return months[Number(iso[2]) - 1] || "";
      return value.slice(0, 3).toUpperCase();
    })();
    doc.save();
    if (s.design === "modern" && !s.monochrome) doc.rect(x, y, w, 2.5).fill(s.color);
    if (s.design === "traditional") doc.lineWidth(Math.max(0.8, s.borderWidth)).strokeColor(ink).rect(x + 1, y + 1, w - 2, h - 2).stroke();
    const contentTop = y + pad;
    const labelW = Math.min(92, iw * 0.28);
    const rows: Array<{ cells: AdaptiveCell[]; options: { fill?: string; border?: boolean; minHeight?: number; field?: string }; measured: ReturnType<typeof measureAdaptiveCell>[]; baseHeight: number }> = [];
    const addRow = (cells: AdaptiveCell[], opts: { fill?: string; border?: boolean; minHeight?: number; field?: string } = {}) => {
      const measured = cells.map((cell) => measureAdaptiveCell(doc, cell, Math.max(2, cell.width - (cell.indent || 0) - (cell.rightInset || 0))));
      const baseHeight = Math.max(opts.minHeight || rowH, ...measured.map((cell) => cell.height + 4));
      rows.push({ cells, options: opts, measured, baseHeight });
      return rows.length - 1;
    };
    const showLogo = visibility.schoolLogo && logo && s.logoPosition !== "hidden";
    const logoW = showLogo ? Math.min(s.logoSize * 72 / 25.4, h * 0.18) : 0;
    if (showLogo && s.logoPosition === "left") { try { doc.image(logo, ix, contentTop + 2, { fit: [logoW, logoW] }); } catch {} }
    const nameOffset = showLogo && s.logoPosition === "left" ? logoW + 5 : 0;
    addRow([{ text: String(school.name || "School").toUpperCase(), width: iw, bold: true, align: "center", size: f + 1, indent: nameOffset, rightInset: showLogo && s.logoPosition === "right" ? logoW + 5 : 0 }], { minHeight: Math.max(rowH, logoW + 4), field: "school name" });
    if (showLogo && s.logoPosition === "right") { try { doc.image(logo, ix + iw - logoW, y + pad + 1, { fit: [logoW, logoW] }); } catch {} }
    addRow([{ text: s.design === "traditional" ? "SCHOOL FEE CHALLAN" : "FEE CHALLAN VOUCHER", width: iw - labelW, bold: true }, { text: label, width: labelW, bold: true, align: "center" }]);
    const schoolDetails = [school.branchName, visibility.schoolAddress && school.address, visibility.schoolContact && school.phone].filter(Boolean).join("  |  ");
    if (schoolDetails) addRow([{ text: schoolDetails, width: iw, size: f - 0.5 }], { field: "school address and contact" });
    const classLabel = [s.showCategory && c.classCategoryName, c.className, c.sectionName ? `(${c.sectionName})` : ""].filter(Boolean).join(" ");
    const metaCell = (name: string, value: any, width: number): AdaptiveCell[] => [{ text: `${name}:`, width: width * 0.43, bold: true }, { text: String(value || "-"), width: width * 0.57 }];
    addRow(metaCell("Student", c.studentName, iw), { field: "student name" });
    addRow([...metaCell("Student ID", c.admissionNumber || c.studentId, iw / 2), ...metaCell("Class / section", classLabel, iw / 2)], { field: "student identifier or class" });
    addRow(metaCell("Challan number", c.challanNumber, iw), { field: "challan number" });
    addRow([...metaCell("Fee period", String(c.month || "-"), iw / 2), ...metaCell("Due date", date(c.dueDate), iw / 2)], { field: "fee period and due date" });
    if (visibility.guardianName) addRow(metaCell("Parent / guardian", c.fatherName, iw), { field: "father or guardian name" });
    const remainingMeta: AdaptiveCell[] = [];
    if (visibility.rollNumber && visibility.issueDate) remainingMeta.push(...metaCell("Roll number", c.rollNumber, iw / 2), ...metaCell("Issue date", date(c.createdAt), iw / 2));
    else if (visibility.rollNumber) remainingMeta.push(...metaCell("Roll number", c.rollNumber, iw));
    else if (visibility.issueDate) remainingMeta.push(...metaCell("Issue date", date(c.createdAt), iw));
    if (remainingMeta.length) addRow(remainingMeta, { field: "roll number and issue date" });
    if (s.showStructure && c.feeStructureTitle) {
      addRow([{ text: `Fee structure: ${c.feeStructureTitle}${c.academicSession ? "   Session: " + c.academicSession : ""}`, width: iw }], { field: "fee structure and session" });
    } else if (c.academicSession) {
      addRow([{ text: `Session: ${c.academicSession}    Status: ${c.status || "PENDING"}`, width: iw }], { field: "academic session" });
    }
    if (trulyFree) addRow([{ text: freeLabel || "No Payment Required", width: iw, bold: true, align: "center" }], { field: "fee status" });
    const headFill = s.design === "minimal" || s.design === "traditional" || s.monochrome ? "#ffffff" : s.design === "modern" ? "#f4f7f8" : "#f2f2f2";
    addRow([{ text: "Particulars", width: iw * 0.65, bold: true }, { text: "Amount (PKR)", width: iw * 0.35, bold: true, align: "right" }], { fill: headFill });
    const entries: Array<[string, number, boolean]> = [
      ["TUITION FEE", Number(b.tuitionFee), true],
      ["ADMISSION FEE", Number(b.admissionFee), false],
      ["EXAMINATION FEE", Number(b.examFee), false],
      ["TRANSPORT FEE", Number(b.transportFee), false],
      ["COMPUTER FEE", Number(b.computerFee), false],
      ["LIBRARY FEE", Number(b.libraryFee), false],
      ["OTHER CHARGES", Number(b.otherCharges), false],
    ].filter(([, n]) => Number(n) > 0) as any;
    if (trulyFree) entries.unshift(["TUITION FEE", Number(b.tuitionFee || 0), true]);
    if (trulyFree) {
      const present = new Set(entries.map((entry) => entry[0]));
      for (const [label, key] of [["ADMISSION FEE", "admissionFee"], ["EXAMINATION FEE", "examFee"], ["TRANSPORT FEE", "transportFee"], ["COMPUTER FEE", "computerFee"], ["LIBRARY FEE", "libraryFee"], ["OTHER CHARGES", "otherCharges"]] as const) {
        if (!present.has(label)) entries.push([label, Number(b[key] || 0), false]);
      }
    }
    for (const item of b.customCharges || []) entries.push([String(item.label), Number(item.amount), false]);
    if (Number(b.discount || c.concessionAmount) > 0) entries.push(["CONCESSION / DISCOUNT", -Number(b.discount || c.concessionAmount), false]);
    if (visibility.scholarship && Number(b.scholarship) > 0) entries.push(["SCHOLARSHIP", -Number(b.scholarship), false]);
    if (visibility.previousDues && !c.previousBalanceInformational && Number(c.previousBalance || b.arrears) > 0) entries.push(["PREVIOUS DUES", Number(c.previousBalance || b.arrears), false]);
    if (Number(b.lateFeeFine) > 0) entries.push(["RECORDED LATE FINE", Number(b.lateFeeFine), false]);
    const drawEntry = (title: string, value: number, withMonth: boolean, width: number) => withMonth && monthTag
      ? [{ text: title, width: width * 0.55, bold: true }, { text: monthTag, width: width * 0.1, bold: true, align: "center" as const }, { text: money(value), width: width * 0.35, bold: true, align: "right" as const }]
      : [{ text: title, width: width * 0.65 }, { text: money(value), width: width * 0.35, bold: true, align: "right" as const }];
    const columns = 1;
    const colW = iw / columns;
    for (let i = 0; i < entries.length; i += columns) {
      const columnEntries: AdaptiveCell[][] = [];
      for (let j = 0; j < columns; j++) {
        const item = entries[i + j];
        if (!item) continue;
        columnEntries.push(drawEntry(item[0], item[1], item[2], colW));
      }
      addRow(columnEntries.flat(), { field: "fee particulars" });
    }
    const total = (title: string, value: number) => {
      addRow([{ text: title, width: iw * 0.65, bold: true }, { text: money(value), width: iw * 0.35, bold: true, align: "right" }], { field: title.toLowerCase() });
    };
    total(Number(c.paidAmountPKR) > 0 ? "TOTAL CHARGES" : "Total Payable", Number(c.totalAmountPKR));
    if (trulyFree) total("Status: No Payment Required", 0);
    if (c.previousBalanceInformational && c.previousBalance > 0) total("Prior invoices (pay separately)", c.previousBalance);
    if (c.appliedEarlyDiscountPKR) total("Early discount applied", -c.appliedEarlyDiscountPKR);
    if (c.paidAmountPKR) total("Payments recorded", c.paidAmountPKR);
    if (Number(c.paidAmountPKR) > 0 || c.status === "PARTIAL") {
      const payable = FeeCalculationService.evaluateCurrentPayable(c);
      total("Remaining balance", payable.payableAmount);
    }
    if (c.earlyPaymentDiscount > 0 && !c.paidAmountPKR && c.earlyPaymentDeadline) {
      addRow([{ text: `Pay till ${date(c.earlyPaymentDeadline)} (-Rs. ${money(c.earlyPaymentDiscount)} Discount)`, width: iw * 0.68, bold: true }, { text: `Rs. ${money(c.amountPayableWithEarlyDiscount)}`, width: iw * 0.32, bold: true, align: "right" }], { field: "early payment discount" });
    }
    const policy = c.lateFeeFinePolicy || {};
    const policyText = trulyFree ? "" : c.lateFinePolicyModel === "RECURRING"
      ? `Late fine: ${policy.dailyRate || 0}${policy.type === "PERCENTAGE" ? "% of unpaid balance" : " PKR"} per day after ${policy.graceDays || 0} grace day(s). Cap PKR ${money(policy.maxFineCap)}.`
      : c.lateFinePolicyModel === "STAGES"
        ? `Late fine by date: ${(c.lateFineStages || []).map((st: any) => `${st.label} PKR ${money(st.fineAmount)} (payable ${money(st.payableAmount)})`).join("; ")}`
        : c.lateFinePolicyModel === "ONE_TIME"
          ? `After ${date(c.lateFineStages?.[0]?.deadlineDate || c.dueDate)} late fine PKR ${money(c.lateFineStages?.[0]?.fineAmount ?? policy.amount ?? Math.max(0, Number(c.amountPayableAfterDueDate || 0) - Number(c.totalAmountPKR || 0)))}. Payable PKR ${money(c.amountPayableAfterDueDate || Number(c.totalAmountPKR) + Number(c.lateFineStages?.[0]?.fineAmount || 0))}.`
          : "";
    if (policyText) addRow([{ text: policyText, width: iw, size: f - 0.5 }], { field: "late fee policy" });
    const rawBank = school.bankDetails || c.documentSnapshot?.bank;
    const bank = visibility.bankDetails ? rawBank : null;
    const paymentInstructions = visibility.paymentInstructions ? bank?.instructions : null;
    if (bank?.enabled && (bank.bankName || bank.accountNumber || paymentInstructions)) {
      addRow([{ text: [bank.bankName, bank.accountTitle, bank.accountNumber && `A/C ${bank.accountNumber}`, bank.iban && `IBAN ${bank.iban}`, paymentInstructions].filter(Boolean).join("  |  "), width: iw, size: f - 0.5 }], { field: "bank information and payment instructions" });
    }
    if (s.showSignatures || s.showStamp || visibility.signatures || visibility.stamp) {
      showSignature = s.showSignatures || visibility.signatures; showStamp = s.showStamp || visibility.stamp;
      signatureCellWidth = iw / (showSignature && showStamp ? 2 : 1);
      const signatureHeight = Math.max(38, rowH);
      const signCells: AdaptiveCell[] = [];
      if (showSignature) signCells.push({ text: "", width: signatureCellWidth, size: f - 1 });
      if (showStamp) signCells.push({ text: "", width: signatureCellWidth, size: f - 1 });
      addRow(signCells, { minHeight: signatureHeight, field: "signature and stamp" });
    }
    const availableHeight = h - pad * 2;
    const baseTotal = rows.reduce((sum, row) => sum + row.baseHeight, 0);
    if (baseTotal > availableHeight) {
      let used = 0, field = "document details";
      for (const row of rows) { used += row.baseHeight; if (used > availableHeight) { field = row.options.field || field; break; } }
      throw new ChallanContentOverflow(String(c.challanNumber || "preview"), field, 1);
    }
    const freeHeight = Math.max(0, availableHeight - baseTotal);
    const betweenCount = Math.max(0, rows.length - 1);
    const rowFlex = rows.length ? Math.min(6, freeHeight / rows.length) : 0;
    const rowGap = betweenCount ? Math.min(16, Math.max(0, freeHeight - rowFlex * rows.length) / betweenCount) : 0;
    const rowHeights = rows.map((row) => row.baseHeight + rowFlex);
    let cy = contentTop;
    let signatureRow = -1;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex], height = rowHeights[rowIndex], opts = row.options;
      if (opts.fill) doc.save().fillColor(opts.fill).rect(ix, cy, iw, height).fill().restore();
      if (opts.border !== false) doc.lineWidth(s.borderWidth).strokeColor(accent).rect(ix, cy, iw, height).stroke();
      let offset = 0;
      row.measured.forEach((cell, index) => {
        if (index > 0) doc.strokeColor(accent).moveTo(ix + offset, cy).lineTo(ix + offset, cy + height).stroke();
        const textX = ix + offset + 3 + (cell.indent || 0);
        const textY = cy + Math.max(2, (height - cell.height) / 2);
        doc.font(cell.font).fontSize(cell.size).fillColor(ink).text(cell.text, textX, textY, {
          width: Math.max(2, cell.width - (cell.indent || 0) - (cell.rightInset || 0) - 6), height: Math.max(cell.height, height - 3),
          align: cell.align || "left", lineGap: 0, paragraphGap: 0,
        });
        offset += cell.width;
      });
      if ((opts.field || "") === "signature and stamp") signatureRow = rowIndex;
      cy += height + (rowIndex < betweenCount ? rowGap : 0);
    }
    if (signatureRow >= 0) {
      let signY = contentTop;
      for (let i = 0; i < signatureRow; i++) signY += rowHeights[i] + rowGap;
      const signatureHeight = rowHeights[signatureRow];
      const imageHeight = Math.max(8, signatureHeight - f - 15);
      if (showSignature && signature) { try { doc.image(signature, ix + 4, signY + 2, { fit: [signatureCellWidth * 0.65, imageHeight] }); } catch {} }
      if (showStamp && stamp) { try { doc.image(stamp, ix + (showSignature ? signatureCellWidth : 0) + 4, signY + 2, { fit: [signatureCellWidth * 0.55, imageHeight] }); } catch {} }
      doc.font("Helvetica").fontSize(Math.max(5, f - 1)).fillColor(ink);
      if (showSignature) doc.text("Authorized signature", ix + 3, signY + signatureHeight - 11, { width: signatureCellWidth - 6, height: 8, lineBreak: false });
      if (showStamp) doc.text("School stamp", ix + (showSignature ? signatureCellWidth : 0) + 3, signY + signatureHeight - 11, { width: signatureCellWidth - 6, height: 8, lineBreak: false });
    }
    const contentHeight = cy - contentTop;
    doc.lineWidth(s.borderWidth).strokeColor(accent).rect(x, y, w, h).stroke();
    doc.restore();
    return contentHeight;
  }
}
