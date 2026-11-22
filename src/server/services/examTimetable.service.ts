import {School} from "../models/school.model";
import mongoose from "mongoose";
import {ExamSchedule,ExamTimetable} from "../models/exam.model";
import {SectionModel} from "../models/classSection.model";
import {Subject} from "../models/subject.model";
import {User} from "../models/user.model";
import {notifyPublishedAdmitCardsScheduleChanged} from "./examAdmitCard.service";
import {TeachingAssignment} from "../models/teacherProfile.model";
import {TeacherNotification} from "../models/teacherNotification.model";
export async function saveExamTimetable(schoolId:string,input:any){
 const exam=await ExamSchedule.findOne({_id:input.examId,schoolId});
 if(!exam)throw {statusCode:404,message:"Exam not found."};
 const [section,subject,supervisor]=await Promise.all([SectionModel.findOne({_id:input.sectionId,classId:input.classId,schoolId}),Subject.findOne({_id:input.subjectId,classId:input.classId,schoolId}),input.supervisorId?User.findOne({_id:input.supervisorId,schoolId,userType:"TEACHER",status:"ACTIVE"}):Promise.resolve(true)]);
 if(!section||!subject||!supervisor||!exam.classes.includes(input.classId)||(exam.sections?.length&&!exam.sections.map(String).includes(String(input.sectionId))))throw {statusCode:400,message:"Choose an included class and section, its subject, and a teacher from this school."};
 const first=exam.startDate.toISOString().slice(0,10),last=exam.endDate.toISOString().slice(0,10);
 if(input.date<first||input.date>last)throw {statusCode:400,message:"Exam lesson must fall within the examination period."};
 const prior:any=await ExamTimetable.findOne({schoolId,examId:input.examId,sectionId:input.sectionId,subjectId:input.subjectId}).lean();
 const session=await mongoose.startSession();let result:any;try{await session.withTransaction(async()=>{
  await School.updateOne({_id:schoolId},{$inc:{academicRevision:1}},{session});
  const overlap:any={schoolId,date:input.date,startTime:{$lt:input.endTime},endTime:{$gt:input.startTime},$or:[{sectionId:input.sectionId},...(input.supervisorId?[{supervisorId:input.supervisorId}]:[]),...(input.room?[{room:input.room}]:[])],$nor:[{examId:input.examId,sectionId:input.sectionId,subjectId:input.subjectId}]};
  if(await ExamTimetable.exists(overlap).session(session))throw {statusCode:409,message:"This time conflicts with the class, supervisor or room schedule."};
  result=await ExamTimetable.findOneAndUpdate({schoolId,examId:input.examId,sectionId:input.sectionId,subjectId:input.subjectId},{$set:{...input,schoolId}},{new:true,upsert:true,runValidators:true,session});
  });if(!prior||["date","startTime","endTime","room","supervisorId"].some(key=>String(prior[key]||"")!==String(result[key]||""))){await notifyPublishedAdmitCardsScheduleChanged(schoolId,result);if(exam.status!=="DRAFT"){const assignments:any[]=await TeachingAssignment.find({schoolId,academicSessionId:exam.academicSessionId,classId:input.classId,sectionId:input.sectionId,subjectId:input.subjectId,status:"ACTIVE"}).select("teacherUserId").lean();for(const assignment of assignments){const dedupeKey=`exam-paper-updated:${result._id}:${result.updatedAt?.getTime()}`;await TeacherNotification.updateOne({schoolId,teacherUserId:assignment.teacherUserId,dedupeKey},{$setOnInsert:{schoolId,teacherUserId:assignment.teacherUserId,dedupeKey,title:`${exam.title} paper updated`,message:"A paper in your examination schedule changed. Review its date and time.",href:"/teacher/examinations",isRead:false}},{upsert:true});}}}return result;}finally{await session.endSession();}
}
export async function examTimetable(schoolId:string,examId?:string){return ExamTimetable.find({schoolId,...(examId?{examId}:{})}).populate({path:"examId",select:"title status",match:{schoolId}}).populate({path:"classId",select:"name",match:{schoolId}}).populate({path:"sectionId",select:"name",match:{schoolId}}).populate({path:"subjectId",select:"name",match:{schoolId}}).populate({path:"supervisorId",select:"name",match:{schoolId}}).sort({date:1,startTime:1}).lean();}

export async function saveExamTimetableBatch(schoolId:string,input:{examId:string;classId:string;sectionIds:string[];papers:Array<{subjectId:string;date:string;startTime:string;endTime:string;room?:string;supervisorId?:string}>;replaceExisting?:boolean}){
 const exam:any=await ExamSchedule.findOne({_id:input.examId,schoolId}).lean();
 if(!exam)throw {statusCode:404,message:"Examination not found."};
 if(exam.status!=="DRAFT")throw {statusCode:409,message:"Only draft examination timetables can be bulk edited."};
 if(!exam.classes.map(String).includes(input.classId))throw {statusCode:400,message:"Class is not included in this examination."};
 const sections:any[]=await SectionModel.find({_id:{$in:input.sectionIds},classId:input.classId,schoolId}).select("_id").lean();
 if(sections.length!==input.sectionIds.length||exam.sections?.length&&input.sectionIds.some(id=>!exam.sections.map(String).includes(id)))throw {statusCode:400,message:"A selected section is outside this examination."};
 const subjects:any[]=await Subject.find({_id:{$in:input.papers.map(p=>p.subjectId)},classId:input.classId,schoolId}).select("_id").lean();
 if(subjects.length!==input.papers.length||new Set(input.papers.map(p=>p.subjectId)).size!==input.papers.length)throw {statusCode:400,message:"Choose each valid class subject once."};
 const first=exam.startDate.toISOString().slice(0,10),last=exam.endDate.toISOString().slice(0,10);
 for(const paper of input.papers)if(paper.date<first||paper.date>last||paper.endTime<=paper.startTime)throw {statusCode:400,message:"Each paper needs a date within the examination period and an end time after its start time."};
 const supervisors=[...new Set(input.papers.map(p=>p.supervisorId).filter(Boolean))];
 if(supervisors.length&&await User.countDocuments({_id:{$in:supervisors},schoolId,userType:"TEACHER",status:"ACTIVE"})!==supervisors.length)throw {statusCode:400,message:"Choose active supervisors from this school."};
 const session=await mongoose.startSession();
 try{
  await session.withTransaction(async()=>{
   for(const sectionId of input.sectionIds)for(const paper of input.papers){
    const key={schoolId,examId:input.examId,sectionId,subjectId:paper.subjectId};
    const existing=await ExamTimetable.findOne(key).session(session);
    if(existing&&!input.replaceExisting)throw {statusCode:409,message:"One or more papers already exist. Confirm replacement to update them."};
    const overlap={schoolId,date:paper.date,startTime:{$lt:paper.endTime},endTime:{$gt:paper.startTime},$or:[{sectionId},...(paper.supervisorId?[{supervisorId:paper.supervisorId}]:[]),...(paper.room?[{room:paper.room}]:[])],...(existing?{_id:{$ne:existing._id}}:{})};
    if(await ExamTimetable.exists(overlap).session(session))throw {statusCode:409,message:`Time, room or supervisor conflict for section ${sectionId}.`};
    await ExamTimetable.updateOne(key,{$set:{...key,classId:input.classId,...paper}},{upsert:true,runValidators:true,session});
   }
   await School.updateOne({_id:schoolId},{$inc:{academicRevision:1}},{session});
  });
 }finally{await session.endSession();}
 return {saved:input.sectionIds.length*input.papers.length};
}

export async function examTimetableReadiness(schoolId:string,examId:string){
 const exam:any=await ExamSchedule.findOne({_id:examId,schoolId}).lean();
 if(!exam)throw {statusCode:404,message:"Examination not found."};
 const classes=exam.classes.map(String);
 const [sections,subjects,papers]=await Promise.all([
  SectionModel.find({schoolId,classId:{$in:classes},...(exam.sections?.length?{_id:{$in:exam.sections}}:{})}).select("_id classId name").lean(),
  Subject.find({schoolId,classId:{$in:classes}}).select("_id classId name").lean(),
  ExamTimetable.find({schoolId,examId}).select("sectionId subjectId date startTime endTime room supervisorId").lean(),
 ]);
 const keys=new Set((papers as any[]).map(p=>`${p.sectionId}:${p.subjectId}`));
 const missing=(sections as any[]).flatMap(section=>(subjects as any[]).filter(subject=>String(subject.classId)===String(section.classId)&&!keys.has(`${section._id}:${subject._id}`)).map(subject=>({classId:String(section.classId),sectionId:String(section._id),section:section.name,subjectId:String(subject._id),subject:subject.name})));
 return {ready:missing.length===0&&sections.length>0&&subjects.length>0,expected:(sections as any[]).reduce((count,section)=>count+(subjects as any[]).filter(subject=>String(subject.classId)===String(section.classId)).length,0),scheduled:papers.length,missing};
}
