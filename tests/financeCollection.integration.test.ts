import assert from "node:assert/strict";
import test from "node:test";

const enabled=process.env.RUN_FINANCE_COLLECTION_DB_TESTS==="1";
test("isolated transaction-backed fee collection persists ledger and reprintable receipts",{skip:!enabled},async()=>{
  const uri=process.env.MONGODB_URI||"";
  assert.equal(uri,"mongodb://127.0.0.1:27018/acadivo_finance_tx_test?replicaSet=rsFinanceTest","Payment integration test requires its named isolated replica-set database.");
  process.env.JWT_ACCESS_SECRET||="local-finance-test-access-secret-only-0001";
  process.env.JWT_REFRESH_SECRET||="local-finance-test-refresh-secret-only-0002";
  const mongoose=(await import("mongoose")).default;
  await mongoose.connect(uri,{serverSelectionTimeoutMS:5000});
  const db=mongoose.connection.db!; let safeToDrop=false;
  try{
    const existing=await db.listCollections().toArray();
    const nonEmpty=await Promise.all(existing.map(async c=>({name:c.name,count:await db.collection(c.name).countDocuments({})})));
    assert.deepEqual(nonEmpty.filter(c=>c.count>0),[],"Refusing to run against a non-empty payment test database."); safeToDrop=true;
    const [{School},{FeeChallan,FeePayment},{FinanceService}]=await Promise.all([import("../src/server/models/school.model"),import("../src/server/models/fee.model"),import("../src/server/services/finance.service")]);
    const school=await School.create({name:"Synthetic Payment School",code:"synthetic-payment",email:"payments@example.invalid",phone:"+923000000002",address:"Fixture only",studentCountRange:"1-100",teacherCount:1,plan:"PROFESSIONAL",registrationType:"paid",status:"ACTIVE"});
    const schoolId=String(school._id), challan=await FeeChallan.create({schoolId,challanNumber:"SYNTHETIC-PAY-001",studentId:new mongoose.Types.ObjectId(),studentName:"Synthetic Student",fatherName:"Synthetic Guardian",rollNumber:"1",admissionNumber:"SYN-001",classId:new mongoose.Types.ObjectId(),className:"Synthetic Class",sectionName:"A",academicSession:"2026-27",month:"2026-11",dueDate:new Date("2027-01-20T00:00:00Z"),feeBreakdown:{tuitionFee:100},totalAmountPKR:100,paidAmountPKR:0,remainingAmountPKR:100,status:"PENDING",lateFinePolicyModel:"DISABLED",lateFeeFinePolicy:{model:"DISABLED",type:"FIXED",amount:0},documentSnapshot:{school:{name:school.name},student:{name:"Synthetic Student"}}});
    const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi"}).format(new Date());
    const first=await FinanceService.collectPayment(schoolId,String(challan._id),{amountPKR:40,paymentMethod:"Cash",requestId:"00000000-0000-4000-8000-000000000001",paymentDate:today},"Synthetic Collector");
    assert.equal(first.remainingAmountPKR,60); assert.equal(first.status,"PARTIAL");
    const duplicate=await FinanceService.collectPayment(schoolId,String(challan._id),{amountPKR:40,paymentMethod:"Cash",requestId:"00000000-0000-4000-8000-000000000001",paymentDate:today},"Synthetic Collector");
    assert.equal(duplicate.remainingAmountPKR,60); assert.equal(await FeePayment.countDocuments({schoolId,challanId:challan._id}),1);
    await assert.rejects(()=>FinanceService.collectPayment(schoolId,String(challan._id),{amountPKR:61,paymentMethod:"Cash",requestId:"00000000-0000-4000-8000-000000000002",paymentDate:today},"Synthetic Collector"),(e:any)=>e?.statusCode===400);
    assert.equal((await FeeChallan.findById(challan._id))?.remainingAmountPKR,60); assert.equal(await FeePayment.countDocuments({schoolId,challanId:challan._id}),1);
    const paid=await FinanceService.collectPayment(schoolId,String(challan._id),{amountPKR:60,paymentMethod:"Bank Transfer",requestId:"00000000-0000-4000-8000-000000000003",transactionReference:"SYN-TRANSFER",paymentDate:today},"Synthetic Collector");
    assert.equal(paid.remainingAmountPKR,0); assert.equal(paid.status,"PAID");
    const ledger=await FeePayment.find({schoolId,challanId:challan._id}).sort({amountPKR:1}).lean();
    assert.deepEqual(ledger.map(x=>x.amountPKR),[40,60]); assert.equal(ledger.reduce((n,x)=>n+x.amountPKR,0),100); assert.ok(ledger.every(x=>x.receiptNumber&&x.documentSnapshot?.receiptSettings));
    const receipt=await FinanceService.getReceiptForChallan(schoolId,String(challan._id)); assert.ok(receipt.receiptNumber); assert.equal(receipt.amountPKR,60); assert.ok(receipt.documentSnapshot.receiptSettings);
    const reprint=await FinanceService.getReceiptById(schoolId,String(ledger[0]._id)); assert.equal(reprint.amountPKR,40); assert.ok(reprint.receiptNumber);
    const {Student}=await import("../src/server/models/student.model");
    const syntheticStudent=await Student.create({schoolId,studentId:"SYN-COLL-001",admissionNumber:"SYN-COLL-001",name:"Synthetic Multi Student",dob:new Date("2015-01-01"),gender:"Other",classId:new mongoose.Types.ObjectId(),className:"Synthetic Class",rollNumber:"2",admissionDate:new Date(),academicSessionId:new mongoose.Types.ObjectId(),academicSessionName:"2026-27",address:"Fixture",parentInfo:{fatherName:"Synthetic Parent",fatherPhone:"03000000000"},emergencyContact:{name:"Synthetic Contact",phone:"03000000001",relation:"Parent"},status:"ACTIVE"});
    const overdueDate=new Date(Date.now()-30*86400000);
    const multiChallans=await FeeChallan.create(["SYNTHETIC-MULTI-001","SYNTHETIC-MULTI-002"].map((number,index)=>({schoolId,challanNumber:number,studentId:syntheticStudent._id,studentName:syntheticStudent.name,fatherName:"Synthetic Parent",rollNumber:"2",admissionNumber:syntheticStudent.admissionNumber,classId:syntheticStudent.classId,className:"Synthetic Class",sectionName:"A",academicSession:"2026-27",month:index?"2026-12":"2026-11",dueDate:overdueDate,feeBreakdown:{tuitionFee:100,lateFeeFine:index?20:0},totalAmountPKR:index?120:100,paidAmountPKR:0,remainingAmountPKR:index?120:100,status:"PENDING",lateFeeFinePolicy:{model:"DISABLED",type:"FIXED",amount:0}}))) as any[];
    const multiInput={requestId:"00000000-0000-4000-8000-000000000004",studentId:String(syntheticStudent._id),paymentDate:today,paymentMethod:"Cash" as const,allocations:[{challanId:String(multiChallans[0]._id),amountPKR:40},{challanId:String(multiChallans[1]._id),amountPKR:60,discountPKR:20,discountReason:"Synthetic approved concession",adjustedLateFinePKR:10,fineAdjustmentReason:"Synthetic authorized adjustment"}]};
    const consolidated=await FinanceService.collectMultiplePayments(schoolId,multiInput,"Synthetic Collector","synthetic-user",true);
    assert.equal(consolidated.amountPKR,100); assert.equal(consolidated.allocations.length,2); assert.equal(await FeePayment.countDocuments({schoolId,collectionTransactionId:consolidated.collectionTransactionId}),2);assert.equal((await FeeChallan.findById(multiChallans[1]._id))?.remainingAmountPKR,30);assert.equal((await FeeChallan.findById(multiChallans[1]._id))?.lateFineAdjustments?.[0]?.waivedPKR,10);assert.equal((await FeeChallan.findById(multiChallans[1]._id))?.approvedDiscountPKR,20);
    const replay=await FinanceService.collectMultiplePayments(schoolId,multiInput,"Synthetic Collector","synthetic-user"); assert.equal(replay.idempotentReplay,true); assert.equal(await FeePayment.countDocuments({schoolId,collectionTransactionId:consolidated.collectionTransactionId}),2);
    const consolidatedReceipt=await FinanceService.getReceiptById(schoolId,String((await FeePayment.findOne({schoolId,collectionTransactionId:consolidated.collectionTransactionId}))!._id)); assert.equal(consolidatedReceipt.amountPKR,100); assert.equal(consolidatedReceipt.receiptNumber,consolidated.receiptNumber); assert.equal((consolidatedReceipt.documentSnapshot as any).collection.allocations.length,2);
  }finally{if(safeToDrop)await db.dropDatabase();await mongoose.disconnect();}
});
