import mongoose from "mongoose";
import { Expense } from "../models/fee.model";
import { AuditLog } from "../models/auditLog.model";

const MAX_BYTES = 5 * 1024 * 1024;
const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db!, { bucketName: "expenseAttachments" });

function decode(input: { filename: string; mime: string; data: string }) {
  if (!input.filename.trim() || input.filename.length > 180) throw { statusCode: 400, message: "Use a file name up to 180 characters." };
  const match = /^data:(application\/pdf|image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(input.data || "");
  if (!match || match[1] !== input.mime) throw { statusCode: 400, message: "Upload a valid PDF, JPG, PNG or WebP receipt." };
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > MAX_BYTES || bytes.toString("base64") !== match[2]) throw { statusCode: 400, message: "Attachment must be valid and no larger than 5 MB." };
  const valid = input.mime === "application/pdf" ? bytes.subarray(0, 5).toString("ascii") === "%PDF-"
    : input.mime === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : input.mime === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
        : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!valid) throw { statusCode: 400, message: "Attachment file contents do not match the selected type." };
  return bytes;
}

async function store(schoolId: string, expenseId: string, filename: string, mime: string, bytes: Buffer, uploadedBy: string) {
  const id = new mongoose.Types.ObjectId();
  const upload = bucket().openUploadStreamWithId(id, filename, { metadata: { schoolId, expenseId, mime, uploadedBy } });
  await new Promise<void>((resolve, reject) => { upload.on("close", resolve); upload.on("error", reject); upload.end(bytes); });
  const persisted = await mongoose.connection.db!.collection("expenseAttachments.files").findOne({ _id: id, "metadata.schoolId": schoolId, "metadata.expenseId": expenseId });
  if (!persisted || Number(persisted.length) !== bytes.length) throw { statusCode: 500, message: "Receipt storage could not be verified. No attachment was linked to the expense." };
  return { storageId: String(id), filename, mime, size: bytes.length, uploadedAt: new Date(), uploadedBy };
}

export async function saveExpenseAttachment(schoolId: string, expenseId: string, input: { filename: string; mime: string; data: string }, actor: string) {
  const expense = await Expense.findOne({ _id: expenseId, schoolId });
  if (!expense) throw { statusCode: 404, message: "Expense not found." };
  if (expense.isVoided) throw { statusCode: 409, message: "Voided expenses cannot be changed." };
  const bytes = decode(input);
  // Detach the previous nested value before assigning: Mongoose may mutate a
  // nested path object in place, which could otherwise make the new GridFS id
  // look like the previous id and delete the just-uploaded file.
  const previous = expense.attachment ? { ...((expense.attachment as any).toObject?.() || expense.attachment) } : undefined;
  const next = await store(schoolId, expenseId, input.filename.trim(), input.mime, bytes, actor);
  try {
    expense.attachment = next;
    await expense.save();
    await AuditLog.create({ schoolId, action: previous ? "EXPENSE_ATTACHMENT_REPLACED" : "EXPENSE_ATTACHMENT_ADDED", performedByName: actor, details: `${previous ? "Replaced" : "Added"} receipt attachment for expense ${expense.title} (${expense._id}); ${input.filename.trim()} (${input.mime}, ${bytes.length} bytes).` });
  } catch (error) {
    expense.attachment = previous as any;
    await expense.save().catch(() => undefined);
    await bucket().delete(new mongoose.Types.ObjectId(next.storageId)).catch(() => undefined);
    throw error;
  }
  if (previous?.storageId) await bucket().delete(new mongoose.Types.ObjectId(previous.storageId)).catch(() => undefined);
  return expense.attachment;
}

export async function readExpenseAttachment(schoolId: string, expenseId: string) {
  const expense: any = await Expense.findOne({ _id: expenseId, schoolId }).select("attachment").lean();
  if (!expense?.attachment) throw { statusCode: 404, message: "Expense attachment metadata not found." };
  const id = new mongoose.Types.ObjectId(expense.attachment.storageId);
  const file = await mongoose.connection.db!.collection("expenseAttachments.files").findOne({ _id: id, "metadata.schoolId": schoolId, "metadata.expenseId": expenseId });
  if (!file) throw { statusCode: 404, message: "Stored expense attachment not found." };
  const chunks: Buffer[] = [];
  for await (const chunk of bucket().openDownloadStream(id)) chunks.push(Buffer.from(chunk));
  return { ...expense.attachment, data: Buffer.concat(chunks) };
}

export async function removeExpenseAttachment(schoolId: string, expenseId: string, actor: string) {
  const expense = await Expense.findOne({ _id: expenseId, schoolId });
  if (!expense) throw { statusCode: 404, message: "Expense not found." };
  if (expense.isVoided) throw { statusCode: 409, message: "Voided expenses cannot be changed." };
  const old = expense.attachment;
  if (!old?.storageId) throw { statusCode: 404, message: "Expense attachment not found." };
  expense.attachment = undefined;
  await expense.save();
  try { await AuditLog.create({ schoolId, action: "EXPENSE_ATTACHMENT_REMOVED", performedByName: actor, details: `Removed attachment ${old.filename} from expense ${expense.title} (${expense._id}).` }); }
  catch(error) { expense.attachment=old as any; await expense.save().catch(()=>undefined); throw error; }
  await bucket().delete(new mongoose.Types.ObjectId(old.storageId)).catch(() => undefined);
  return { removed: true };
}
