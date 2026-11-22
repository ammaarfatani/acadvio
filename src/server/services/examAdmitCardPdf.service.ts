import { normalizeCardImage } from "./identityCardRender.service";
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

function imageBuffer(data: string) { return data.startsWith("data:image/") ? Buffer.from(data.split(",")[1], "base64") : null; }

export async function examAdmitCardsPdf(cards: any[]) {
  if (!cards.length) throw new Error("No admit cards selected.");
  const doc = new PDFDocument({ autoFirstPage: false, size: "A4", margin: 36, bufferPages: true, info: { Title: "Examination Admit Cards", Author: cards[0].snapshot?.school?.name || "School" } });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => { doc.on("data", (chunk: Buffer) => chunks.push(chunk)); doc.on("end", () => resolve(Buffer.concat(chunks))); doc.on("error", reject); });
  const pageWidth = 523;
  const render = async (card: any, top: number, height: number, compact: boolean) => {
    const data = card.snapshot || {}, style = data.template || {}, school = data.school || {}, student = data.student || {}, exam = data.exam || {};
    const accent = /^#[0-9a-f]{6}$/i.test(style.color || "") ? style.color : "#b20913";
    const font = style.font === "serif" ? "Times-Roman" : "Helvetica";
    const strong = style.font === "serif" ? "Times-Bold" : "Helvetica-Bold";
    const left = 36, right = left + pageWidth;
    doc.save().lineWidth(style.family === "institutional" ? 2 : 1).strokeColor(accent).roundedRect(left, top, pageWidth, height, style.family === "classic" ? 2 : 8).stroke().restore();
    const logo = imageBuffer(await normalizeCardImage(school.logoUrl));
    if (logo) { try { doc.image(logo, left + 14, top + 12, { fit: [48, 48] }); } catch { /* Ignore invalid optional branding. */ } }
    const showQr = style.showQrCode === true && Boolean(card.verificationToken);
    const titleX = logo ? left + 72 : left + 16, titleWidth = right - titleX - (showQr ? 78 : 14);
    if (showQr) {
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_APP_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/$/, "");
      try { const qr = await QRCode.toBuffer(`${appUrl}/verify/admit-card/${card.verificationToken}`, { width: 128, margin: 1 }); doc.image(qr, right - 64, top + 10, { fit: [48, 48] }); } catch { /* QR is optional branding. */ }
    }
    doc.font(strong).fontSize(compact ? 13 : 16).fillColor(accent).text(school.name || "School", titleX, top + 15, { width: titleWidth, align: "center" });
    doc.font(font).fontSize(compact ? 7 : 8).fillColor("#444").text([school.address, school.phone, school.email].filter(Boolean).join(" · "), titleX, top + 36, { width: titleWidth, align: "center", lineBreak: false, ellipsis: true });
    doc.font(strong).fontSize(compact ? 11 : 14).fillColor("#111").text("EXAMINATION ADMIT CARD", left + 12, top + 64, { width: pageWidth - 24, align: "center" });
    doc.font(font).fontSize(compact ? 8 : 9).fillColor("#444").text(`${exam.name || "Examination"}${data.session ? ` · ${data.session}` : ""}`, left + 12, top + 83, { width: pageWidth - 24, align: "center" });
    let y = top + (compact ? 103 : 112);
    const photo = style.showPhoto === false ? "" : await normalizeCardImage(student.photoUrl);
    const photoBuf = imageBuffer(photo);
    const detailsWidth = photoBuf ? pageWidth - 102 : pageWidth - 28;
    const detailX = left + 14;
    const details = [
      ["Student", student.name || "—"], ["Father / Guardian", student.fatherName || student.guardianName || "—"],
      ["Class / Section", `${student.className || "—"}${student.sectionName ? ` · ${student.sectionName}` : ""}`],
      ["Roll / Admission No.", `${student.examRollNumber || student.rollNumber || "—"} · ${student.admissionNumber || "—"}`],
      ["Card Reference", card.referenceNumber || data.referenceNumber || "—"],
    ];
    const rowH = compact ? 15 : 18;
    for (const [label, value] of details) {
      doc.font(strong).fontSize(compact ? 7 : 8).fillColor("#555").text(label, detailX, y, { width: 105 });
      doc.font(font).fontSize(compact ? 8 : 9).fillColor("#111").text(value, detailX + 108, y, { width: detailsWidth - 108, lineBreak: false, ellipsis: true });
      y += rowH;
    }
    if (photoBuf) { try { doc.image(photoBuf, right - 78, top + 105, { fit: [62, 72] }); } catch { /* Missing or invalid image is optional. */ } }
    y += compact ? 4 : 8;
    doc.font(strong).fontSize(compact ? 8 : 10).fillColor(accent).text("EXAMINATION TIMETABLE", left + 14, y);
    y += compact ? 14 : 18;
    const cols = [left + 14, left + 97, left + 237, left + 335, left + 429];
    const headers = ["Date / Day", "Subject", "Time", "Duration", "Room"];
    doc.rect(left + 12, y - 2, pageWidth - 24, compact ? 16 : 19).fill(accent);
    headers.forEach((h, i) => doc.font(strong).fontSize(compact ? 6 : 7).fillColor("#fff").text(h, cols[i] + 2, y + 2, { width: i === 0 ? 80 : i === 1 ? 135 : 90, lineBreak: false, ellipsis: true }));
    y += compact ? 17 : 20;
    const rows = data.timetable || [];
    const maxRows = compact ? Math.min(rows.length, 10) : Math.min(rows.length, height > 500 ? 18 : 9);
    for (let i = 0; i < maxRows; i++) {
      const p = rows[i], h = compact ? 14 : 17;
      if (i % 2 === 0) doc.rect(left + 12, y - 2, pageWidth - 24, h).fill("#f7f7f7");
      const values = [`${p.date || ""}${p.day ? ` · ${p.day}` : ""}`, p.subject || "—", `${p.startTime || ""}–${p.endTime || ""}`, p.duration || "—", p.room || "—"];
      values.forEach((v, j) => doc.font(font).fontSize(compact ? 6 : 7).fillColor("#222").text(v, cols[j] + 2, y + 1, { width: j === 0 ? 80 : j === 1 ? 135 : 90, lineBreak: false, ellipsis: true }));
      y += h;
    }
    if (!rows.length) { doc.font(font).fontSize(8).fillColor("#555").text("Examination papers have not been scheduled yet.", left + 15, y + 3); y += 18; }
    if (rows.length > maxRows) { doc.font(font).fontSize(7).fillColor("#777").text(`Showing ${maxRows} of ${rows.length} scheduled papers. Contact the school for the full timetable.`, left + 15, y + 1); y += 14; }
    const examsText = [exam.center ? `Examination center: ${exam.center}` : "", data.instructions || style.examInstructions || "Bring this admit card to every examination paper."].filter(Boolean).join(" · ");
    doc.font(font).fontSize(compact ? 7 : 8).fillColor("#444").text(examsText, left + 14, Math.min(y + 8, top + height - 48), { width: pageWidth - 28 });
    const signature = imageBuffer(await normalizeCardImage(school.signature));
    const controllerSignature = imageBuffer(await normalizeCardImage(school.controllerSignature));
    const stamp = imageBuffer(await normalizeCardImage(school.stamp));
    const signY = top + height - 38;
    if (signature && style.showSignatures !== false) { try { doc.image(signature, left + 30, signY - 26, { fit: [85, 27] }); } catch { /* Optional signature. */ } }
    if (controllerSignature && style.showSignatures !== false) { try { doc.image(controllerSignature, right - 140, signY - 26, { fit: [85, 27] }); } catch { /* Optional controller signature. */ } }
    if (stamp && style.showSignatures !== false) { try { doc.image(stamp, right - 88, signY - 28, { fit: [44, 44] }); } catch { /* Optional stamp. */ } }
    doc.moveTo(left + 18, signY).lineTo(left + 150, signY).strokeColor("#777").stroke();
    doc.moveTo(right - 145, signY).lineTo(right - 18, signY).strokeColor("#777").stroke();
    doc.font(font).fontSize(7).fillColor("#555").text("Principal", left + 18, signY + 4, { width: 132, align: "center" });
    doc.font(font).fontSize(7).fillColor("#555").text("Controller of Examinations", right - 145, signY + 4, { width: 127, align: "center" });
  };
  try {
    const layout = cards[0].snapshot?.template?.admitCardLayout || "ONE_PER_PAGE";
    const twoUpLayout = layout === "TWO_PER_PAGE" && cards.every((card) => (card.snapshot?.timetable?.length || 0) <= 9);
    for (let i = 0; i < cards.length; i++) {
      const twoUp = twoUpLayout;
      const compact = layout === "COMPACT" || twoUp;
      const isFirst = !twoUp || i % 2 === 0;
      if (isFirst) doc.addPage({ size: "A4", margin: 36 });
      const top = twoUp ? 20 + (i % 2) * 405 : 34;
      const height = twoUp ? 385 : 754;
      await render(cards[i], top, height, compact);
    }
    doc.end();
  } catch (error) { doc.destroy(); throw error; }
  return finished;
}
