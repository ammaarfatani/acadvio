import { z } from "zod";

export const challanTemplateSchema = z.object({
  design: z.enum(["classic", "modern", "minimal", "traditional"]),
  color: z.string().regex(/^#[a-f0-9]{6}$/i),
  monochrome: z.boolean(),
  fontSize: z.number().min(7).max(9),
  borderWidth: z.number().min(0.4).max(1.5),
  spacing: z.number().min(2).max(5),
  paper: z.enum(["A4", "A5", "Letter", "Custom"]),
  width: z.number().min(148).max(420),
  height: z.number().min(210).max(420),
  orientation: z.enum(["portrait", "landscape"]),
  arrangement: z.enum(["stacked", "columns"]),
  margin: z.number().min(5).max(15),
  copyLabels: z.array(z.string().trim().min(1).max(30)).min(1).max(5),
  copiesPerPage: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).default(3),
  rows: z.number().int().min(1).max(6).default(3),
  columns: z.number().int().min(1).max(6).default(1),
  dimensionMode: z.enum(["AUTO", "CUSTOM"]).default("AUTO"),
  challanWidthMm: z.number().min(45).max(210).default(200),
  challanHeightMm: z.number().min(55).max(297).default(92),
  pageMarginMm: z.number().min(0).max(20).default(5),
  copySpacingMm: z.number().min(0).max(15).default(2),
  separatorLines: z.boolean().default(true),
  fieldVisibility: z.object({
    schoolLogo: z.boolean().default(true), schoolAddress: z.boolean().default(true), schoolContact: z.boolean().default(true),
    guardianName: z.boolean().default(true), rollNumber: z.boolean().default(true), issueDate: z.boolean().default(true),
    previousDues: z.boolean().default(true), scholarship: z.boolean().default(true), bankDetails: z.boolean().default(true),
    paymentInstructions: z.boolean().default(true), signatures: z.boolean().default(false), stamp: z.boolean().default(false),
  }).default({ schoolLogo: true, schoolAddress: true, schoolContact: true, guardianName: true, rollNumber: true, issueDate: true, previousDues: true, scholarship: true, bankDetails: true, paymentInstructions: true, signatures: false, stamp: false }),
  logoSize: z.number().min(10).max(18),
  logoPosition: z.enum(["left", "right", "hidden"]),
  showStructure: z.boolean(),
  showCategory: z.boolean(),
  showSignatures: z.boolean(),
  showStamp: z.boolean(),
}).strict().superRefine((v, ctx) => {
  if (v.rows * v.columns !== v.copiesPerPage)
    ctx.addIssue({ code: "custom", path: ["rows"], message: "Rows × columns must equal the number of challan cells per A4 page." });
  const { panelWidth, panelHeight, width, height, margin, gap, cellWidth, cellHeight } = challanGeometry(v);
  if ((v.dimensionMode === "CUSTOM" ? cellWidth : panelWidth) * v.columns + margin * 2 + gap * (v.columns - 1) > width + 0.1 || cellHeight * v.rows + margin * 2 + gap * (v.rows - 1) > height + 0.1)
    ctx.addIssue({ code: "custom", path: ["dimensionMode"], message: "Selected challan dimensions do not fit the configured page grid." });
  if (cellWidth < 120 || cellHeight < 150)
    ctx.addIssue({ code: "custom", path: ["copiesPerPage"], message: "That grid makes challans too small to remain readable." });
  if (v.orientation !== "portrait" || v.paper !== "A4")
    ctx.addIssue({ code: "custom", path: ["orientation"], message: "Fee challans use A4 portrait paper." });
  if (v.dimensionMode === "CUSTOM" && v.challanHeightMm <= v.challanWidthMm)
    ctx.addIssue({ code: "custom", path: ["challanHeightMm"], message: "A challan must be taller than it is wide." });
});
export type ChallanTemplate = z.infer<typeof challanTemplateSchema>;
export type ChallanPrintPanel = { challan: any; label: string };
export function packChallanCopies(challans: any[], template: ChallanTemplate): ChallanPrintPanel[][] {
  const pages: ChallanPrintPanel[][] = []; let page: ChallanPrintPanel[] = [];
  const capacity = template.copiesPerPage;
  for (const challan of challans) {
    let copies = template.copyLabels.map((label) => ({ challan, label }));
    while (copies.length) {
      if (page.length && capacity - page.length < copies.length && copies.length <= capacity) {
        pages.push(page); page = [];
      }
      const count = Math.min(capacity - page.length, copies.length);
      page.push(...copies.splice(0, count));
      if (page.length === capacity) { pages.push(page); page = []; }
    }
  }
  if (page.length) pages.push(page);
  return pages;
}
export const receiptSettingsSchema = z.object({
  copyLabels: z.array(z.string().trim().min(1).max(30)).min(1).max(3).default(["PAYER COPY", "SCHOOL COPY"]),
  pageSize: z.enum(["A4", "A5", "Letter"]).default("A4"),
  orientation: z.enum(["portrait", "landscape"]).default("portrait"),
  copiesPerPage: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(6)]).default(2),
  rows: z.number().int().min(1).max(6).default(2), columns: z.number().int().min(1).max(6).default(1),
  footer: z.string().trim().max(300).default("Thank you for your payment."),
  showGuardian: z.boolean().default(true), showClass: z.boolean().default(true), showPaymentMethod: z.boolean().default(true),
  showCollector: z.boolean().default(true), showSignatures: z.boolean().default(false),
}).strict().superRefine((v, ctx) => {
  if (v.rows * v.columns !== v.copiesPerPage) ctx.addIssue({ code: "custom", path: ["rows"], message: "Rows × columns must equal receipt copies per page." });
});
export type ReceiptSettings = z.infer<typeof receiptSettingsSchema>;
export const defaultReceiptSettings = (): ReceiptSettings => receiptSettingsSchema.parse({});
export function getFreeChallanLabel(challan: any): string | null {
  const breakdown = challan?.feeBreakdown || {};
  const total = Number(challan?.totalAmountPKR ?? 0);
  const balance = Number(challan?.currentPayablePKR ?? challan?.remainingAmountPKR ?? 0);
  const prior = Number(challan?.previousBalance ?? 0);
  const paid = Number(challan?.paidAmountPKR ?? 0);
  const recordedFine = Number(breakdown.lateFeeFine ?? 0);
  if (![total, balance, prior, paid, recordedFine].every(Number.isFinite)) return null;
  if (total !== 0 || balance !== 0 || prior !== 0 || paid !== 0 || recordedFine !== 0) return null;
  const grossCharges = ["tuitionFee", "admissionFee", "examFee", "transportFee", "computerFee", "libraryFee", "otherCharges"].reduce((sum, key) => sum + Number(breakdown[key] || 0), 0)
    + (Array.isArray(breakdown.customCharges) ? breakdown.customCharges.reduce((sum: number, item: any) => sum + Number(item?.amount || 0), 0) : 0);
  if (/free/i.test(String(challan?.feeStructureTitle || "")) || grossCharges === 0) return "FREE EDUCATION - NO FEE PAYABLE";
  if (/waiv/i.test(String(challan?.feeStructureTitle || "")) || Number(breakdown.discount || 0) > 0 || Number(breakdown.scholarship || 0) > 0 || Number(challan?.concessionAmount || 0) > 0) return "FEE WAIVED - NO PAYMENT REQUIRED";
  return "NO FEE PAYABLE - PKR 0.00";
}
export const defaultChallanTemplate = (): ChallanTemplate => ({
  design: "classic", color: "#243746", monochrome: false, fontSize: 7,
  borderWidth: 0.6, spacing: 2, paper: "A4", width: 210, height: 297,
  orientation: "portrait", arrangement: "columns", margin: 5,
  copyLabels: ["SCHOOL COPY", "BANK COPY", "STUDENT COPY"], copiesPerPage: 3, rows: 3, columns: 1,
  dimensionMode: "AUTO", challanWidthMm: 200, challanHeightMm: 92, pageMarginMm: 5, copySpacingMm: 2, separatorLines: true,
  fieldVisibility: { schoolLogo: true, schoolAddress: true, schoolContact: true, guardianName: true, rollNumber: true, issueDate: true, previousDues: true, scholarship: true, bankDetails: true, paymentInstructions: true, signatures: false, stamp: false },
  logoSize: 10, logoPosition: "left", showStructure: true, showCategory: true,
  showSignatures: false, showStamp: false,
});
/** Converts previously saved layouts that exceeded the new A4 portrait limits. */
export function normalizeStoredChallanTemplate(value: unknown): ChallanTemplate {
  const legacy: any = { ...defaultChallanTemplate(), ...(value && typeof value === "object" ? value : {}) };
  const count = Number(legacy.copiesPerPage);
  if (count === 6 || ![1, 2, 3, 4].includes(count)) legacy.copiesPerPage = 4;
  const copies = legacy.copiesPerPage;
  if (Number(legacy.rows) * Number(legacy.columns) !== copies) {
    const fallbackGrid: Record<number, [number, number]> = { 1: [1, 1], 2: [2, 1], 3: [3, 1], 4: [2, 2] };
    [legacy.rows, legacy.columns] = fallbackGrid[copies];
  }
  legacy.paper = "A4";
  legacy.orientation = "portrait";
  if (legacy.dimensionMode === "CUSTOM" && Number(legacy.challanHeightMm) <= Number(legacy.challanWidthMm)) legacy.dimensionMode = "AUTO";
  const parsed = challanTemplateSchema.safeParse(legacy);
  return parsed.success ? parsed.data : defaultChallanTemplate();
}
export function challanGeometry(v: Omit<ChallanTemplate, never>) {
  const sizes = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Custom: [v.width, v.height] };
  const dims = sizes[v.paper];
  const width = (v.orientation === "portrait" ? Math.min(...dims) : Math.max(...dims)) * 72 / 25.4;
  const height = (v.orientation === "portrait" ? Math.max(...dims) : Math.min(...dims)) * 72 / 25.4;
  const margin = (v.pageMarginMm ?? v.margin) * 72 / 25.4, gap = (v.copySpacingMm ?? 2) * 72 / 25.4;
  const rows = v.rows ?? 3, columns = v.columns ?? 1;
  const panelWidth = (width - 2 * margin - (columns - 1) * gap) / columns;
  const panelHeight = (height - 2 * margin - (rows - 1) * gap) / rows;
  const cellWidth = v.dimensionMode === "CUSTOM" ? v.challanWidthMm * 72 / 25.4 : panelWidth;
  const cellHeight = v.dimensionMode === "CUSTOM" ? v.challanHeightMm * 72 / 25.4 : panelHeight;
  return { width, height, margin, gap, rows, columns, panelWidth, panelHeight, cellWidth, cellHeight, offsetX: (panelWidth - cellWidth) / 2 };
}
