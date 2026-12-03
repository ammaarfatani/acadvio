import assert from "node:assert/strict";
import test from "node:test";

const enabled = process.env.RUN_FINANCE_EXPENSE_DB_TESTS === "1";

test("isolated expense workflow: create, edit, filter, export and audit void", { skip: !enabled }, async () => {
  const uri = process.env.MONGODB_URI || "";
  assert.ok(["mongodb://127.0.0.1:27017/acadivo_expense_audit_tmp", "mongodb://127.0.0.1:27018/acadivo_expense_audit_tmp?replicaSet=rsFinanceTest"].includes(uri), "This test only uses its explicitly named isolated local database.");
  process.env.JWT_ACCESS_SECRET ||= "local-expense-audit-access-secret-only-0001";
  process.env.JWT_REFRESH_SECRET ||= "local-expense-audit-refresh-secret-only-0002";
  const mongoose = (await import("mongoose")).default;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  const database = mongoose.connection.db!;
  let safeToDrop = false;
  try {
    const collections = await database.listCollections().toArray();
    const nonEmpty = await Promise.all(collections.map(async (collection) => ({ name: collection.name, count: await database.collection(collection.name).countDocuments({}) })));
    assert.deepEqual(nonEmpty.filter((collection) => collection.count > 0), [], "Refusing to touch a test database containing records.");
    safeToDrop = true;
    const [{ School }, { FinanceService }, reports, attachments] = await Promise.all([
      import("../src/server/models/school.model"),
      import("../src/server/services/finance.service"),
      import("../src/server/services/expenseReport.service"),
      import("../src/server/services/expenseAttachment.service"),
    ]);
    const school = await School.create({ name: "Synthetic Expense Audit School", code: "synthetic-expense-audit", email: "expense-audit@example.invalid", phone: "+923000000001", address: "Synthetic fixture", studentCountRange: "1-100", teacherCount: 1, plan: "PROFESSIONAL", registrationType: "paid", status: "ACTIVE" });
    const schoolId = String(school._id);
    const expense = await FinanceService.createExpense(schoolId, { title: "Generator fuel", category: "Transport", amountPKR: 1250.5, expenseDate: new Date("2026-11-30T07:00:00Z"), paymentMethod: "Cash", vendorName: "Synthetic Vendor", receiptRef: "TEST-001", description: "Fixture only" }, "Synthetic Auditor");
    assert.equal(expense.vendorName, "Synthetic Vendor");
    const updated = await FinanceService.updateExpense(schoolId, String(expense._id), { amountPKR: 1350, description: "Corrected fixture" }, "Synthetic Auditor");
    assert.equal(updated.amountPKR, 1350);
    const filtered = await FinanceService.getExpenses(schoolId, "Transport");
    assert.equal(filtered.length, 1);
    const xlsx = await reports.expenseReport(schoolId, { from: "2026-11-30", to: "2026-11-30", category: "Transport" }, "xlsx");
    assert.equal(xlsx.buffer.subarray(0, 2).toString(), "PK");
    const pdf = await reports.expenseReport(schoolId, { from: "2026-11-30", to: "2026-11-30", category: "Transport" }, "pdf");
    assert.equal(pdf.buffer.subarray(0, 4).toString(), "%PDF");
    const file = (name:string, body:string) => ({filename:name,mime:"application/pdf",data:`data:application/pdf;base64,${Buffer.from(body).toString("base64")}`});
    const uploaded = await attachments.saveExpenseAttachment(schoolId,String(expense._id),file("receipt.pdf","%PDF-1.7\nsynthetic receipt"),"Synthetic Auditor");
    assert.equal(uploaded.filename,"receipt.pdf");
    await assert.rejects(()=>attachments.readExpenseAttachment("000000000000000000000001",String(expense._id)),(error:any)=>{assert.equal(error?.statusCode,404);return true;});
    assert.equal((await attachments.readExpenseAttachment(schoolId,String(expense._id))).data.toString("ascii"),"%PDF-1.7\nsynthetic receipt");
    await attachments.saveExpenseAttachment(schoolId,String(expense._id),file("replacement.pdf","%PDF-1.7\nreplacement"),"Synthetic Auditor");
    assert.equal((await attachments.readExpenseAttachment(schoolId,String(expense._id))).filename,"replacement.pdf");
    await attachments.removeExpenseAttachment(schoolId,String(expense._id),"Synthetic Auditor");
    await assert.rejects(()=>attachments.readExpenseAttachment(schoolId,String(expense._id)),(error:any)=>{assert.equal(error?.statusCode,404);return true;});
    await FinanceService.voidExpense(schoolId, String(expense._id), "Synthetic test cleanup", "Synthetic Auditor");
    assert.equal((await FinanceService.getExpenses(schoolId)).find((item: any) => String(item._id) === String(expense._id))?.isVoided, true);
    await assert.rejects(() => FinanceService.updateExpense(schoolId, String(expense._id), { amountPKR: 1 }, "Synthetic Auditor"), (error: any) => error?.statusCode === 409 && /Voided expenses are immutable/.test(error?.message));
  } finally {
    if (safeToDrop) await database.dropDatabase();
    await mongoose.disconnect();
  }
});
