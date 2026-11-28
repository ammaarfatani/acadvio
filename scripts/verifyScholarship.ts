import "dotenv/config";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { Student } from "../src/server/models/student.model";
import { FeeStructure, FeeChallan } from "../src/server/models/fee.model";
import { FeeCalculationService } from "../src/server/services/feeCalculation.service";
import * as XLSX from "xlsx";
import { workbookExport, pdfExport } from "../src/server/services/reportExport.service";
import { buildStudentFeeDirectory } from "../src/server/services/studentFeeDirectory.service";
import { calculateEffectiveStudentFee } from "../src/server/services/studentFeeDirectory.service";
async function main() {
 const dbName = `acadivo_scholar_test_${Date.now()}`;
 await mongoose.connect(process.env.MONGODB_URI!, {dbName,serverSelectionTimeoutMS:15000});
 try {
 const schoolId=new mongoose.Types.ObjectId(), otherSchoolId=new mongoose.Types.ObjectId(), classId=new mongoose.Types.ObjectId();
 const structure:any=await FeeStructure.create({schoolId,classId,className:"Verification",title:"Verification tuition",tuitionFee:5000,totalMonthlyFee:5000});
 let checks=0;
 for(const percentage of [0,30,40,50,100,37.5]) {
  const student:any=await Student.create({schoolId,name:`Verification ${percentage}`,dob:new Date("2015-01-01"),gender:"Other",classId,className:"Verification",rollNumber:String(percentage),address:"Isolated verification record",parentInfo:{fatherName:"Verification",fatherPhone:"Not provided"},emergencyContact:{name:"Verification",phone:"Not provided",relation:"Guardian"},feeStructureId:structure._id,scholarship:{percentage,eligibleComponents:["tuitionFee"],effectiveDate:new Date("2026-01-01")}});
  const saved:any=await Student.findById(student._id).lean();
  const calculation=FeeCalculationService.calculateStudentChallan({student:saved,structure:structure.toObject(),month:"2026-11",dueDate:new Date("2026-11-10")});
  const expected=5000*(1-percentage/100);
  assert.equal(calculation.netMonthlyFeePKR,expected);
  const directory=calculateEffectiveStudentFee(saved,structure.toObject(),saved,{},"2026-11",new Date("2026-11-10"));assert.equal(directory.effectiveMonthlyFee,expected);
  const challan:any=await FeeChallan.create({...calculation,schoolId,challanNumber:`VERIFY-${percentage}`,totalAmountPKR:expected,paidAmountPKR:0,remainingAmountPKR:expected,status:expected===0?"ZERO_BALANCE":"PENDING"});
  await Student.updateOne({_id:student._id,schoolId},{$set:{"scholarship.percentage":0}});
  const historical:any=await FeeChallan.findById(challan._id).lean();assert.equal(historical.totalAmountPKR,expected);assert.equal(historical.feeBreakdown.scholarship,5000-expected);
  assert.equal(await Student.countDocuments({_id:student._id,schoolId:otherSchoolId}),0);
  checks++;
 }
 await mongoose.connection.db!.collection("schools").insertOne({_id:schoolId,name:"Isolated Scholarship Verification",currency:"PKR",plan:"PROFESSIONAL"});
 await mongoose.connection.db!.collection("classmodels").insertOne({_id:classId,schoolId,name:"Verification"});
 const actor:any={schoolId:String(schoolId),permissions:["fees.view"]};
 const filters:any={feeStructureIds:[],feeCategory:"ALL",classCategoryId:"",classId:"",sectionId:"",status:"ALL",search:"",page:1,pageSize:100,sortBy:"studentName",sortOrder:"asc"};
 const directory=await buildStudentFeeDirectory(actor,filters,true);assert.equal(directory.total,6);assert.equal(directory.summary.totalEffectiveMonthlyFees,30000);
 const report:any={report:"scholarships",title:"Isolated verification",columns:["studentName","effectiveMonthlyFee"],rows:directory.rows,total:directory.total,groups:[]};
 const xlsx=workbookExport([report],"Isolated verification"); const book=XLSX.read(xlsx,{type:"buffer"}); const cells=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1}) as any[][];assert.equal(cells.filter(row=>row[1]===5000).length,6);
 const pdf=await pdfExport([report],"Isolated verification","Verification",{school:{name:"Verification"}});assert.ok(pdf.length>100);assert.equal(pdf.subarray(0,4).toString(),"%PDF");
 console.log(JSON.stringify({result:"PASS",database:dbName,cases:checks,verified:["student persistence","challan persistence","directory consistency","historical challan preservation","tenant query isolation"]}));
 } finally {await mongoose.disconnect();}
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e.message);process.exit(1);});

