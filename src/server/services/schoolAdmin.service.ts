import { feeStructureEligible } from "../../lib/student-fee-assignment";
import { literalSearch } from "../utils/search.util";
import {validateStudentPhoto,storeStudentPhoto,deleteStudentPhoto} from "./studentPhoto.service";
import { FinanceService } from "./finance.service";
import {persistMarks} from "./marksPersistence.service";
import {linkPrimaryParent} from "./primaryParent.service";
import {teacherBatches,mergeTeacherBatches} from "./workforce.service";
import { hasFeature } from "../../lib/plan-features";
import mongoose from "mongoose";
import { School } from "../models/school.model";
import { Student } from "../models/student.model";
import { User } from "../models/user.model";
import { ClassModel, SectionModel } from "../models/classSection.model";
import { ClassCategory } from "../models/classCategory.model";
import { Subject, TimetableSlot } from "../models/subject.model";
import { StudentAttendance, TeacherAttendance } from "../models/attendance.model";
import { FeeStructure, FeeChallan, FeePayment, Expense } from "../models/fee.model";
import { AuditLog } from "../models/auditLog.model";
import { randomUUID } from "crypto";
import { ExamSchedule, MarksEntry, ProcessedResult } from "../models/exam.model";
import { Announcement } from "../models/announcement.model";
import { AcademicSession } from "../models/academicSession.model";
import { ClassTeacherAssignment } from "../models/classTeacherAssignment.model";
import { TeacherProfile, TeachingAssignment } from "../models/teacherProfile.model";
import { TeacherNotification } from "../models/teacherNotification.model";
import { LeaveRequest } from "../models/leaveRequest.model";
import {StaffEmployment} from "../models/workforce.model";
import { UserService } from "./user.service";
import { ClientSession, Types } from "mongoose";
import { UserType } from "../constants/roles.constant";
import { SubscriptionEntitlementService } from "./subscriptionEntitlement.service";

export class SchoolAdminService {
  // 1. DASHBOARD METRICS
  static async getDashboardMetrics(schoolId: string) {
    const school = await School.findById(schoolId);
    if (!school) throw { statusCode: 404, message: "School not found." };

    const totalStudents = await Student.countDocuments({ schoolId, status: "ACTIVE" });
    const inactiveStudents = await Student.countDocuments({ schoolId, status: { $in: ["INACTIVE", "LEFT", "TRANSFERRED"] } });
    const graduatedStudents = await Student.countDocuments({ schoolId, status: "GRADUATED" });
    const totalTeachers = await User.countDocuments({ schoolId, userType: UserType.TEACHER, status: "ACTIVE" });
    const totalStaff = await User.countDocuments({ schoolId, userType: { $in: [UserType.FINANCE, UserType.EXAM_STAFF, UserType.RECEPTIONIST] }, status: "ACTIVE" });
    const totalClasses = await ClassModel.countDocuments({ schoolId });
    const totalSubjects = await Subject.countDocuments({ schoolId });

    // Today's attendance is aggregated from actual registers across all classes.
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayAttendanceDocs = await StudentAttendance.find({ schoolId, date: today }).select("records");
    const attendanceRows = todayAttendanceDocs.flatMap((doc: any) => doc.records);
    const presentCount = attendanceRows.filter((row: any) => row.status === "PRESENT" || row.status === "LATE").length;
    const absentCount = attendanceRows.filter((row: any) => row.status === "ABSENT").length;
    const lateCount = attendanceRows.filter((row: any) => row.status === "LATE").length;
    const todayAttendancePercent = attendanceRows.length ? Math.round((presentCount / attendanceRows.length) * 1000) / 10 : 0;
    const [teacherAttendanceToday, studentDistributionRows] = await Promise.all([
      TeacherAttendance.findOne({ schoolId, date: today }).select("records"),
      Student.aggregate([{ $match: { schoolId: new Types.ObjectId(schoolId), status: "ACTIVE" } }, { $group: { _id: "$className", count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    ]);
    const teacherAttendanceRows = mergeTeacherBatches(teacherAttendanceToday?[teacherAttendanceToday]:[],await teacherBatches(schoolId,today.toISOString().slice(0,10),today.toISOString().slice(0,10))).flatMap((d:any)=>d.records);

    // Monthly Fee Collection & Pending Fees calculation
    const financeEnabled = hasFeature(school.status === "TRIAL" ? "FREE_TRIAL" : school.plan, "FINANCE");
    const challans = financeEnabled ? await FeeChallan.find({ schoolId, isVoided: { $ne: true } }) : [];
    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthlyPayments = financeEnabled ? await FeePayment.find({ schoolId, paidAt: { $gte: monthStart } }).select("amountPKR") : [];
    const monthlyCollectionPKR = monthlyPayments.reduce((sum: number, payment: any) => sum + Number(payment.amountPKR || 0), 0);
    const pendingFeesPKR = challans.reduce((sum: number, c: any) => sum + (c.remainingAmountPKR || 0), 0);

    const upcomingExams = hasFeature(school.status === "TRIAL" ? "FREE_TRIAL" : school.plan, "EXAMINATIONS") ? await ExamSchedule.countDocuments({ schoolId, status: { $ne: "COMPLETED" } }) : 0;
    const [totalSections, currentSession, timetableSlots] = await Promise.all([
      SectionModel.countDocuments({ schoolId }), AcademicSession.findOne({ schoolId, isCurrent: true }).select("name"), TimetableSlot.countDocuments({ schoolId }),
    ]);

    // Calculate trial days remaining
    let trialDaysRemaining = 0;
    if (school.status === "TRIAL" && school.trialEndsAt) {
      const diffMs = new Date(school.trialEndsAt).getTime() - new Date().getTime();
      trialDaysRemaining = Math.max(0, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
    }

    return {
      school,
      metrics: {
        totalStudents,
        inactiveStudents,
        graduatedStudents,
        totalTeachers,
        totalStaff,
        totalClasses,
        totalSections,
        totalSubjects,
        timetableSlots,
        currentSessionName: currentSession?.name || "",
        todayAttendancePercent,
        studentsPresentToday: presentCount,
        studentsAbsentToday: absentCount,
        studentsLateToday: lateCount,
        studentDistribution: studentDistributionRows.map((row: any) => ({ className: row._id, count: row.count })),
        teachersPresentToday: teacherAttendanceRows.filter((row: any) => row.status === "PRESENT" || row.status === "LATE").length,
        teachersAbsentToday: teacherAttendanceRows.filter((row: any) => row.status === "ABSENT").length,
        teachersWithAttendanceToday: teacherAttendanceRows.length,
        monthlyCollectionPKR,
        pendingFeesPKR,
        upcomingExams,
        trialDaysRemaining,
      },
    };
  }

  // 2. STUDENT MANAGEMENT
  static async getNextStudentRollNumber(schoolId: string, classId: string, sectionId?: string, sessionId?: string, reserve = false) {
    if (!sectionId) throw { statusCode: 400, message: "Select a section to generate a roll number." };
    const [linkedClass, section, session] = await Promise.all([
      ClassModel.findOne({ _id: classId, schoolId }).select("name numericLevel"),
      sectionId ? SectionModel.findOne({ _id: sectionId, schoolId, classId }).select("name") : Promise.resolve(null),
      sessionId ? AcademicSession.findOne({ _id: sessionId, schoolId }).select("_id") : AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id"),
    ]);
    if (!linkedClass) throw { statusCode: 400, message: "Select a class belonging to this school." };
    if (!session) throw { statusCode: 400, message: "Create or select an academic session for this school." };
    if (sectionId && !section) throw { statusCode: 400, message: "Select a section belonging to this class and school." };
    if (sessionId && !session) throw { statusCode: 400, message: "Select an academic session belonging to this school." };
    const classLabel = String(linkedClass.name.match(/\d+/)?.[0] || linkedClass.numericLevel || linkedClass.name).trim().replace(/\s+/g, "-");
    const sectionLabel = String(section?.name || "A").replace(/^section\s*/i, "").trim().replace(/\s+/g, "-");
    const rollPrefix = `${classLabel}-${sectionLabel}-`;
    const history = await Student.find({ schoolId, classId, sectionId: sectionId || null, academicSessionId: session?._id || null }).select("rollNumber").lean();
    const compatible = history.map((row:any)=>String(row.rollNumber||""));
    const numericRolls=compatible.filter((value:string)=>/^\d+$/.test(value));
    const prefixedRolls=compatible.map((value:string)=>value.startsWith(rollPrefix)?value.slice(rollPrefix.length):"").filter((value:string)=>/^\d+$/.test(value));
    // Continue a wholly numeric legacy scope (347 -> 348). Mixed formats remain
    // on Acadivo's class-section format because choosing between them is ambiguous.
    const numericMode=numericRolls.length>0&&prefixedRolls.length===0;
    const rollPadding=numericMode?Math.max(...numericRolls.map((value:string)=>value.length)):0;
    const next=(numericMode?Math.max(...numericRolls.map(Number)):prefixedRolls.reduce((max:number,value:string)=>Math.max(max,Number(value)),0))+1;
    const formatRoll=(value:number)=>numericMode?String(value).padStart(rollPadding,"0"):`${rollPrefix}${value}`;
    const counters=mongoose.connection.db!.collection("identitysequences");
    const sequenceKey=`${schoolId}:roll:${classId}:${sectionId||""}:${session?._id||""}`;
    if(!reserve){const counter=await counters.findOne({_id:sequenceKey as any});return formatRoll(Math.max(next,Number(counter?.value||0)+1));}
    try{await counters.updateOne({_id:sequenceKey as any},{$max:{value:next-1}},{upsert:true});}catch(error:any){if(error.code!==11000)throw error;}
    const counter=await counters.findOneAndUpdate({_id:sequenceKey as any},{$inc:{value:1}},{returnDocument:"after"});
    return formatRoll(counter!.value);
  }

  static async getStudents(schoolId: string, filterClassId?: string, search?: string, statusFilter?: string) {
    const query: any = { schoolId, status: { $ne: "ARCHIVED" } };
    if (filterClassId) query.classId = filterClassId;
    if (statusFilter && statusFilter !== "ALL") query.status = statusFilter;
    if (search) {
      search = literalSearch(search);
      query.$or = [
        { name: { $regex: search, $options: "i" } },
        { rollNumber: { $regex: search, $options: "i" } },
        { admissionNumber: { $regex: search, $options: "i" } },
      ];
    }
    return Student.find(query).sort({ className: 1, rollNumber: 1 });
  }

  static async createStudent(schoolId: string, data: any, dbSession?: ClientSession, sendAssignmentNotifications = true) {
    if((data.parentInfo?.guardianEmail||data.photoData)&&!dbSession){
      const session=await mongoose.startSession();let result:any;
      try{await session.withTransaction(async()=>{if(result?.photoStorageId)await deleteStudentPhoto(result.photoStorageId).catch(()=>{});result=await this.createStudent(schoolId,data,session,false);});
        if(sendAssignmentNotifications){const teachers=await TeachingAssignment.find({schoolId,classId:result.classId,sectionId:result.sectionId,academicSessionId:result.academicSessionId,status:"ACTIVE"}).distinct("teacherUserId");if(teachers.length)void TeacherNotification.insertMany(teachers.map(teacherUserId=>({schoolId,teacherUserId,title:"Student added to your class",message:`${result.name} was added to ${result.className} · ${result.sectionName}.`,href:"/teacher/students"}))).catch(()=>console.warn("[TEACHER-NOTIFICATION] Unable to create student assignment notifications."));}return result;
      }catch(error){if(result?.photoStorageId)await deleteStudentPhoto(result.photoStorageId).catch(()=>{});throw error;}finally{await session.endSession();}
    }

    if(data.photoUrl)throw {statusCode:400,message:"Use the Student Photo upload field instead of an image URL."};
    const photoBytes=await validateStudentPhoto(data.photoData);
    const linkedClass = await ClassModel.findOne({ _id: data.classId, schoolId }).select("_id name numericLevel classCategoryName").session(dbSession || null);
    if (!linkedClass) throw { statusCode: 400, message: "Select a class that belongs to your school." };
    data.className = linkedClass.name;
    if (linkedClass.classCategoryName) data.classCategoryName = linkedClass.classCategoryName;
    const section = data.sectionId ? await SectionModel.findOne({ _id: data.sectionId, schoolId, classId: linkedClass._id }).select("_id name").session(dbSession || null) : null;
    if (!section) throw { statusCode: 400, message: "Select a section belonging to this class and school." };
    if (section) { data.sectionName = section.name; }
    const academicSession = data.academicSessionId ? await AcademicSession.findOne({ _id: data.academicSessionId, schoolId }).select("_id name").session(dbSession || null) : await AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id name").session(dbSession || null);
    if (data.academicSessionId && !academicSession) throw { statusCode: 400, message: "Select an academic session belonging to this school." };
    if (!academicSession) throw { statusCode: 400, message: "Create or select an academic session for this school." };
    data.academicSessionId = academicSession._id; data.academicSessionName = academicSession.name;

    if (data.scholarship) {
      data.scholarship.effectiveDate = data.scholarship.effectiveDate || data.feeEffectiveDate || data.admissionDate || new Date();
      data.scholarshipHistory = [{ ...data.scholarship, previousPercentage: 0, modifiedAt: new Date() }];
    }
    // Student-wise Fee Structure & Concession assignment
    if (data.feeStructureId) {
      const fs = await FeeStructure.findOne({ _id: data.feeStructureId, schoolId }).session(dbSession || null);
      if (fs) {
        if (fs.academicSession && String(fs.academicSession) !== String(academicSession.name)) throw { statusCode: 400, message: "Select a fee structure configured for this academic session." };
        if (!feeStructureEligible(fs, { classId: linkedClass._id, sectionId: section._id, academicSessionName: academicSession.name })) throw { statusCode: 400, message: "Select an eligible fee structure for this section and session." };
        data.feeStructureId = fs._id;
        data.feeStructureTitle = fs.title;
      } else throw { statusCode: 400, message: "Selected fee structure is unavailable for this school." };
    }
    if (data.concessionType) data.concessionType = data.concessionType;
    if (data.concessionValue !== undefined) data.concessionValue = Number(data.concessionValue) || 0;
    if (data.concessionReason) data.concessionReason = data.concessionReason;

    if (data.concessionType === "PERCENTAGE" && data.concessionValue > 100) throw { statusCode: 400, message: "Percentage concession cannot exceed 100%." };
    if (data.feeStructureId) data.feeStructureHistory = [{ newFeeStructureId: data.feeStructureId, newFeeStructureTitle: data.feeStructureTitle, newConcessionType: data.concessionType || "FIXED", newConcessionValue: data.concessionValue || 0, concessionReason: data.concessionReason || "", effectiveDate: data.feeEffectiveDate || data.admissionDate || new Date(), academicSession: academicSession.name, reason: "Initial assignment" }];
    await SubscriptionEntitlementService.checkCapacityLimit(schoolId, "students");
    const {permanentIdentity}=await import("./permanentIdentity.service");
    const allocatedId=new mongoose.Types.ObjectId();
    const admissionNumber=await permanentIdentity(schoolId,"admission",allocatedId,data.admissionNumber||undefined);
    const studentId=await permanentIdentity(schoolId,"student",allocatedId,data.studentId||undefined);

    // Includes archived students to prevent a deleted/archived number from being reused.
    const rollNumber = await this.getNextStudentRollNumber(schoolId, String(linkedClass._id), section?._id?.toString(), academicSession._id.toString(), true);

    const studentData = {
      ...data,
      _id:allocatedId,
      schoolId,
      studentId,
      admissionNumber,
      rollNumber,
      status: "ACTIVE",
    };
    const student = dbSession ? (await Student.create([studentData], { session: dbSession }))[0] : await Student.create(studentData);
    if(data.parentInfo?.guardianEmail&&dbSession)student.$locals.primaryParent=await linkPrimaryParent(schoolId,student,data.parentAccount?.password,dbSession);
    if(photoBytes){const fileId=await storeStudentPhoto(student,photoBytes);try{student.photoStorageId=fileId;student.photoUrl=`/student-media/${student._id}/photo`;await student.save({session:dbSession||undefined});}catch(error){await deleteStudentPhoto(fileId).catch(()=>{});throw error;}}
    const assignedTeachers = sendAssignmentNotifications ? await TeachingAssignment.find({ schoolId, classId: linkedClass._id, sectionId: section?._id, academicSessionId: academicSession._id, status: "ACTIVE" }).distinct("teacherUserId") : [];
    if (assignedTeachers.length) void TeacherNotification.insertMany(assignedTeachers.map((teacherUserId: any) => ({ schoolId, teacherUserId, title: "Student added to your class", message: `${student.name} was added to ${linkedClass.name} · ${section.name}.`, href: "/teacher/students" }))).catch(() => console.warn("[TEACHER-NOTIFICATION] Unable to create student assignment notifications."));
    return student;
  }

  static async updateStudent(schoolId: string, studentId: string, data: any, actor?: any) {
    const existing = await Student.findOne({ _id: studentId, schoolId }).select("+photoStorageId");
    if (!existing) throw { statusCode: 404, message: "Student record not found." };
    if(data.photoUrl!==undefined&&data.photoUrl!==existing.photoUrl)throw {statusCode:400,message:"Use the Student Photo upload field instead of an image URL."};
    const photoBytes=await validateStudentPhoto(data.photoData);
    const effectiveClassId = data.classId || existing.classId.toString();
    if (data.classId) {
      const linkedClass = await ClassModel.findOne({ _id: effectiveClassId, schoolId }).select("name classCategoryName");
      if (!linkedClass) throw { statusCode: 400, message: "Select a class that belongs to your school." };
      data.className = linkedClass.name;
      data.classCategoryName = linkedClass.classCategoryName || null;
    }
    if (data.classId && String(data.classId) !== String(existing.classId) && !data.sectionId) throw { statusCode: 400, message: "Choose a section in the destination class." };
    if (data.sectionId !== undefined) {
      const section = data.sectionId ? await SectionModel.findOne({ _id: data.sectionId, schoolId, classId: effectiveClassId }).select("name") : null;
      if (data.sectionId && !section) throw { statusCode: 400, message: "Select a section belonging to this class and school." };
      data.sectionName = section?.name;
    }
    if (data.academicSessionId) {
      const session = await AcademicSession.findOne({ _id: data.academicSessionId, schoolId }).select("name");
      if (!session) throw { statusCode: 400, message: "Select an academic session belonging to this school." };
      data.academicSessionName = session.name;
    }
    const { schoolId: ignoredSchoolId, studentId: ignoredPermanentId, admissionNumber: ignoredAdmission, photoData, photoStorageId: ignoredStorageId, ...safeData } = data;
    void ignoredStorageId;

    delete safeData.scholarshipHistory;
    if (data.scholarship !== undefined) {
      if (!actor?.permissions?.includes("fees.update")) throw { statusCode: 403, message: "Scholarship changes require fees.update permission." };
      const policy = { ...data.scholarship, effectiveDate: data.scholarship.effectiveDate || data.feeEffectiveDate || new Date() };
      if (!Number.isFinite(Number(policy.percentage)) || policy.percentage < 0 || policy.percentage > 100 || !Number.isFinite(new Date(policy.effectiveDate).getTime())) throw { statusCode: 400, message: "Enter a valid scholarship percentage and effective date." };
      safeData.scholarship = policy;
      safeData.scholarshipHistory = [...(existing.scholarshipHistory?.length ? existing.scholarshipHistory : [{ ...(existing.scholarship || { percentage: 0, eligibleComponents: ["tuitionFee"] }), effectiveDate: existing.createdAt || new Date(0), modifiedAt: new Date() }]), { ...policy, previousPercentage: existing.scholarship?.percentage || 0, modifiedBy: actor.userId, modifiedAt: new Date() }];
    }
    delete safeData.feeStructureTitle;
    const feeChanged = ["feeStructureId", "concessionType", "concessionValue", "concessionReason"].some(key => data[key] !== undefined && String(data[key]) !== String((existing as any)[key] ?? ""));
    if (feeChanged) {
      if (!actor?.permissions?.includes("fees.update")) throw { statusCode: 403, message: "Fee assignment changes require fees.update permission." };
      const structure = await FeeStructure.findOne({ _id: data.feeStructureId || existing.feeStructureId, schoolId });
      if (!feeStructureEligible(structure, { classId: effectiveClassId, sectionId: data.sectionId || existing.sectionId, academicSessionName: data.academicSessionName || existing.academicSessionName })) throw { statusCode: 400, message: "Select a fee structure for this class, section and academic session." };
      const effectiveDate = new Date(data.feeEffectiveDate || new Date());
      if (isNaN(effectiveDate.getTime())) throw { statusCode: 400, message: "Enter a valid effective date." };
      const concessionType = data.concessionType || existing.concessionType || "FIXED";
      const concessionValue = Number(data.concessionValue ?? existing.concessionValue ?? 0);
      if (concessionValue < 0 || (concessionType === "PERCENTAGE" && concessionValue > 100)) throw { statusCode: 400, message: "Enter a valid concession (0-100 for percentage)." };
      safeData.feeStructureHistory = [...(existing.feeStructureHistory || []), { previousFeeStructureId: existing.feeStructureId, previousFeeStructureTitle: existing.feeStructureTitle, previousConcessionType: existing.concessionType, previousConcessionValue: existing.concessionValue, newFeeStructureId: structure!._id, newFeeStructureTitle: structure!.title, newConcessionType: concessionType, newConcessionValue: concessionValue, concessionReason: data.concessionReason || "", effectiveDate, academicSession: data.academicSessionName || existing.academicSessionName, reason: data.feeChangeReason || "Student profile fee assignment", changedByUserId: actor.userId, changedByName: actor.email }];
      for (const key of ["feeStructureId", "feeStructureTitle", "concessionType", "concessionValue", "concessionReason"]) delete safeData[key];
      if (effectiveDate <= new Date()) Object.assign(safeData, { feeStructureId: structure!._id, feeStructureTitle: structure!.title, concessionType, concessionValue, concessionReason: data.concessionReason || "" });
    }
    delete safeData.feeEffectiveDate;
    delete safeData.feeChangeReason;

    let newFileId:string|undefined;
    if(photoData!==undefined){if(photoBytes){newFileId=await storeStudentPhoto(existing,photoBytes);safeData.photoStorageId=newFileId;safeData.photoUrl=`/student-media/${existing._id}/photo`;}else{safeData.photoStorageId=null;safeData.photoUrl="";}}

    void ignoredSchoolId;
    let student:any;
    try{student=await Student.findOneAndUpdate({ _id: studentId, schoolId, updatedAt:existing.updatedAt }, { $set: safeData }, { new: true,runValidators:true });if(!student)throw {statusCode:409,message:"Student changed. Refresh before saving."};}catch(error){if(newFileId)await deleteStudentPhoto(newFileId).catch(()=>{});throw error;}
    if(photoData!==undefined&&existing.photoStorageId)await deleteStudentPhoto(existing.photoStorageId).catch(()=>console.warn("[STUDENT-PHOTO] Old image cleanup requires retry."));
    if (!student) throw { statusCode: 404, message: "Student record not found." };
    return student;
  }

  static async changeStudentFeeStructure(
    schoolId: string,
    studentId: string,
    data: {
      feeStructureId: string;
      concessionType?: "FIXED" | "PERCENTAGE";
      concessionValue?: number;
      concessionReason?: string;
      effectiveDate?: string;
      reason: string;
    },
    actorId?: string,
    actorName?: string,
  ) {
    return this.updateStudent(schoolId, studentId, {
      feeStructureId: data.feeStructureId,
      concessionType: data.concessionType || "FIXED",
      concessionValue: data.concessionValue || 0,
      concessionReason: data.concessionReason || "",
      feeEffectiveDate: data.effectiveDate,
      feeChangeReason: data.reason,
    }, { userId: actorId, email: actorName || "Administrator", permissions: ["fees.update"] });
  }

  static async getStudentFeeHistory(schoolId: string, studentId: string) {
    const student: any = await Student.findOne({ _id: studentId, schoolId })
      .select("name admissionNumber rollNumber className feeStructureId feeStructureTitle concessionType concessionValue concessionReason feeStructureHistory")
      .lean();
    if (!student) throw { statusCode: 404, message: "Student not found." };
    return {
      studentId: student._id,
      studentName: student.name,
      admissionNumber: student.admissionNumber,
      currentStructureId: student.feeStructureId,
      currentStructureTitle: student.feeStructureTitle,
      currentConcessionType: student.concessionType,
      currentConcessionValue: student.concessionValue,
      currentConcessionReason: student.concessionReason,
      history: (student as any).feeStructureHistory || [],
    };
  }

  // 3. CLASS CATEGORIES, CLASSES & SECTIONS
  static async getClassCategories(schoolId: string, options?: { search?: string; status?: string }) {
    const filter: any = { schoolId };
    if (options?.status && options.status !== "ALL") {
      filter.status = options.status;
    }
    if (options?.search && options.search.trim()) {
      filter.$or = [
        { name: { $regex: options.search.trim(), $options: "i" } },
        { description: { $regex: options.search.trim(), $options: "i" } },
      ];
    }
    const categories = await ClassCategory.find(filter).sort({ displayOrder: 1, name: 1 }).lean();

    const classCountAgg = await ClassModel.aggregate([
      { $match: { schoolId: new mongoose.Types.ObjectId(schoolId) } },
      { $group: { _id: "$classCategoryId", count: { $sum: 1 } } },
    ]);
    const countMap = new Map<string, number>();
    classCountAgg.forEach((item: any) => {
      if (item._id) countMap.set(String(item._id), item.count);
    });

    return categories.map((cat: any) => ({
      ...cat,
      classCount: countMap.get(String(cat._id)) || 0,
    }));
  }

  static async createClassCategory(schoolId: string, data: { name: string; description?: string; displayOrder?: number; status?: "ACTIVE" | "INACTIVE" }, actorId?: string) {
    const trimmedName = data.name.trim();
    const existing = await ClassCategory.findOne({
      schoolId,
      name: { $regex: new RegExp(`^${trimmedName.replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}$`, "i") },
    });
    if (existing) {
      throw { statusCode: 409, message: `Class category '${trimmedName}' already exists.` };
    }

    return ClassCategory.create({
      schoolId,
      name: trimmedName,
      description: data.description?.trim() || "",
      displayOrder: Number(data.displayOrder) || 0,
      status: data.status || "ACTIVE",
      createdBy: actorId,
    });
  }

  static async updateClassCategory(schoolId: string, categoryId: string, data: { name?: string; description?: string; displayOrder?: number; status?: "ACTIVE" | "INACTIVE" }) {
    const category = await ClassCategory.findOne({ _id: categoryId, schoolId });
    if (!category) throw { statusCode: 404, message: "Class category not found." };

    if (data.name && data.name.trim() && data.name.trim().toLowerCase() !== category.name.toLowerCase()) {
      const duplicate = await ClassCategory.findOne({
        schoolId,
        _id: { $ne: category._id },
        name: { $regex: new RegExp(`^${data.name.trim().replace(/[-/\\^$*+?.()|[\]{}]/g, "\\$&")}$`, "i") },
      });
      if (duplicate) {
        throw { statusCode: 409, message: `Another category with the name '${data.name.trim()}' already exists.` };
      }
      category.name = data.name.trim();
    }

    if (data.description !== undefined) category.description = data.description.trim();
    if (data.displayOrder !== undefined) category.displayOrder = Number(data.displayOrder) || 0;
    if (data.status !== undefined) category.status = data.status;

    await category.save();

    if (data.name && data.name.trim()) {
      await ClassModel.updateMany(
        { schoolId, classCategoryId: category._id },
        { $set: { classCategoryName: category.name } }
      );
      await Student.updateMany(
        { schoolId, classId: { $in: await ClassModel.find({ classCategoryId: category._id }).distinct("_id") } },
        { $set: { classCategoryName: category.name } }
      );
    }

    return category;
  }

  static async deleteClassCategory(schoolId: string, categoryId: string) {
    const category = await ClassCategory.findOne({ _id: categoryId, schoolId });
    if (!category) throw { statusCode: 404, message: "Class category not found." };

    const assignedCount = await ClassModel.countDocuments({ schoolId, classCategoryId: category._id });
    if (assignedCount > 0) {
      throw {
        statusCode: 400,
        message: `Cannot delete category '${category.name}' because ${assignedCount} class(es) are currently assigned to it. Reassign or remove those classes first.`,
      };
    }

    await ClassCategory.deleteOne({ _id: category._id, schoolId });
    return { success: true, message: `Class category '${category.name}' deleted successfully.` };
  }

  static async bulkAssignCategoryToClasses(schoolId: string, classIds: string[], categoryId: string) {
    const category = await ClassCategory.findOne({ _id: categoryId, schoolId });
    if (!category) throw { statusCode: 404, message: "Class category not found." };
    if (category.status !== "ACTIVE") throw { statusCode: 400, message: "Cannot assign an inactive category." };

    await ClassModel.updateMany(
      { schoolId, _id: { $in: classIds } },
      { $set: { classCategoryId: category._id, classCategoryName: category.name } }
    );

    await Student.updateMany(
      { schoolId, classId: { $in: classIds } },
      { $set: { classCategoryName: category.name } }
    );

    return {
      success: true,
      message: `Assigned category '${category.name}' to ${classIds.length} class(es).`,
      category,
    };
  }

  static async getClasses(schoolId: string) {
    return ClassModel.find({ schoolId })
      .populate("classCategoryId", "name description status displayOrder")
      .sort({ numericLevel: 1, name: 1 })
      .lean();
  }

  static async createClass(
    schoolId: string,
    data: {
      name: string;
      code: string;
      numericLevel?: number;
      classTeacherId?: string;
      classTeacherName?: string;
      classCategoryId?: string | null;
    }
  ) {
    if (data.classTeacherId) {
      const classTeacher = await User.findOne({ _id: data.classTeacherId, schoolId, userType: UserType.TEACHER }).select("name");
      if (!classTeacher) throw { statusCode: 400, message: "Select a teacher account from your school." };
      data.classTeacherName = classTeacher.name;
    }

    let categoryName: string | undefined;
    if (data.classCategoryId) {
      const cat = await ClassCategory.findOne({ _id: data.classCategoryId, schoolId });
      if (!cat) throw { statusCode: 400, message: "Selected class category does not belong to this school." };
      if (cat.status !== "ACTIVE") throw { statusCode: 400, message: "Cannot assign an inactive class category." };
      categoryName = cat.name;
    }

    return ClassModel.create({
      ...data,
      classCategoryName: categoryName,
      schoolId,
    });
  }

  static async updateClass(
    schoolId: string,
    classId: string,
    data: {
      name?: string;
      code?: string;
      numericLevel?: number;
      classTeacherId?: string | null;
      classTeacherName?: string | null;
      classCategoryId?: string | null;
    }
  ) {
    const existing = await ClassModel.findOne({ _id: classId, schoolId });
    if (!existing) throw { statusCode: 404, message: "Class not found." };

    if (data.classTeacherId) {
      const classTeacher = await User.findOne({ _id: data.classTeacherId, schoolId, userType: UserType.TEACHER }).select("name");
      if (!classTeacher) throw { statusCode: 400, message: "Select a teacher account from your school." };
      existing.classTeacherId = classTeacher._id;
      existing.classTeacherName = classTeacher.name;
    } else if (data.classTeacherId === null) {
      existing.classTeacherId = undefined;
      existing.classTeacherName = undefined;
    }

    if (data.classCategoryId !== undefined) {
      if (data.classCategoryId) {
        const cat = await ClassCategory.findOne({ _id: data.classCategoryId, schoolId });
        if (!cat) throw { statusCode: 400, message: "Selected class category does not belong to this school." };
        if (cat.status !== "ACTIVE" && String(existing.classCategoryId) !== String(cat._id)) {
          throw { statusCode: 400, message: "Cannot assign an inactive class category." };
        }
        existing.classCategoryId = cat._id;
        existing.classCategoryName = cat.name;
      } else {
        existing.classCategoryId = undefined;
        existing.classCategoryName = undefined;
      }
    }

    if (data.name) existing.name = data.name.trim();
    if (data.code) existing.code = data.code.trim();
    if (data.numericLevel !== undefined) existing.numericLevel = Number(data.numericLevel) || 1;

    await existing.save();

    if (data.name || data.classCategoryId !== undefined) {
      if (data.name) {
        await SectionModel.updateMany({ classId: existing._id, schoolId }, { $set: { className: existing.name } });
      }
      await Student.updateMany(
        { classId: existing._id, schoolId },
        { $set: { className: existing.name, classCategoryName: existing.classCategoryName } }
      );
    }

    return existing;
  }

  static async deleteClass(schoolId: string, classId: string) {
    const existing = await ClassModel.findOne({ _id: classId, schoolId });
    if (!existing) throw { statusCode: 404, message: "Class not found." };

    const studentCount = await Student.countDocuments({ schoolId, classId });
    if (studentCount > 0) {
      throw { statusCode: 400, message: `Cannot delete class '${existing.name}' because ${studentCount} student(s) are enrolled in it.` };
    }
    const sectionCount = await SectionModel.countDocuments({ schoolId, classId });
    if (sectionCount > 0) {
      throw { statusCode: 400, message: `Cannot delete class '${existing.name}' because ${sectionCount} section(s) exist under it. Remove sections first.` };
    }

    await ClassModel.deleteOne({ _id: classId, schoolId });
    return { success: true, message: `Class '${existing.name}' deleted successfully.` };
  }

  static async getSections(schoolId: string, classId?: string) {
    const query: any = { schoolId };
    if (classId) query.classId = classId;
    return SectionModel.find(query).sort({ name: 1 });
  }

  static async createSection(schoolId: string, data: { classId: string; className: string; name: string; roomNumber?: string; capacity?: number }) {
    const linkedClass = await ClassModel.findOne({ _id: data.classId, schoolId }).select("name");
    if (!linkedClass) throw { statusCode: 400, message: "Select a class that belongs to your school." };
    data.className = linkedClass.name;
    return SectionModel.create({ ...data, schoolId });
  }

  static async getClassTeacherAssignments(schoolId: string) {
    const session = await AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id name");
    if (!session) return { session: null, assignments: [] };
    const assignments = await ClassTeacherAssignment.find({ schoolId, academicSessionId: session._id }).populate("classId", "name").populate("sectionId", "name").populate("teacherUserId", "name email").lean();
    return { session, assignments };
  }

  static async setClassTeacherAssignment(schoolId: string, data: { classId: string; sectionId: string; teacherUserId: string }) {
    const session = await AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id");
    if (!session) throw { statusCode: 400, message: "Set a current academic session first." };
    const [linkedClass, section, teacher] = await Promise.all([
      ClassModel.findOne({ _id: data.classId, schoolId }).select("_id"),
      SectionModel.findOne({ _id: data.sectionId, classId: data.classId, schoolId }).select("_id"),
      User.findOne({ _id: data.teacherUserId, schoolId, userType: UserType.TEACHER }).select("name"),
    ]);
    if (!linkedClass || !section || !teacher) throw { statusCode: 400, message: "Class, section, and teacher must belong to this school." };
    return ClassTeacherAssignment.findOneAndUpdate(
      { schoolId, academicSessionId: session._id, sectionId: data.sectionId },
      { $set: { schoolId, academicSessionId: session._id, classId: data.classId, sectionId: data.sectionId, teacherUserId: data.teacherUserId, teacherName: teacher.name } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }

  // 4. SUBJECTS & TIMETABLE
  static async getSubjects(schoolId: string, classId?: string) {
    const query: any = { schoolId };
    if (classId) query.classId = classId;
    const subjects: any[] = await Subject.find(query).sort({ name: 1 }).lean();
    if (!subjects.length) return subjects;
    const assignments: any[] = await TeachingAssignment.find({ schoolId, subjectId: { $in: subjects.map(subject => subject._id) }, status: "ACTIVE" })
      .populate("academicSessionId", "name isCurrent")
      .populate("classId", "name")
      .populate("sectionId", "name roomNumber")
      .populate("teacherUserId", "name status")
      .sort({ assignedAt: -1 })
      .lean();
    const bySubject = new Map<string, any[]>();
    for (const assignment of assignments) {
      const key = String(assignment.subjectId);
      bySubject.set(key, [...(bySubject.get(key) || []), assignment]);
    }
    return subjects.map(subject => ({ ...subject, teachingAssignments: bySubject.get(String(subject._id)) || [] }));
  }

  static async getSchoolTeachers(schoolId: string) {
    const users = await User.find({ schoolId, userType: UserType.TEACHER }).select("name email employeeId userType status branchId").sort({ name: 1 }).lean();
    const ids = users.map((teacher: any) => teacher._id);
    const [profiles, assignments, classAssignments,employment] = await Promise.all([
      TeacherProfile.find({ schoolId, userId: { $in: ids } }).lean(),
      TeachingAssignment.find({ schoolId, teacherUserId: { $in: ids } }).populate("academicSessionId", "name isArchived").populate("classCategoryId", "name").populate("classId", "name classCategoryId").populate("sectionId", "name").populate("subjectId", "name code").sort({ assignedAt: -1 }).lean(),
      ClassTeacherAssignment.find({schoolId,teacherUserId:{$in:ids}}).populate("academicSessionId","name isArchived").populate("classId","name classCategoryId").populate("sectionId","name").lean(),
      StaffEmployment.find({schoolId,userId:{$in:ids}}).select("userId department phone employeeId joiningDate designation status").lean(),
    ]);
    const profilesByUser = new Map(profiles.map((item: any) => [String(item.userId), item]));
    const assignmentsByUser = new Map<string, any[]>();
    assignments.forEach((item: any) => { const key = String(item.teacherUserId); assignmentsByUser.set(key, [...(assignmentsByUser.get(key) || []), item]); });
    return users.map((teacher: any) => ({ ...teacher, profile: profilesByUser.get(String(teacher._id)) || null, employment:employment.find((e:any)=>String(e.userId)===String(teacher._id)), classAssignments: classAssignments.filter((a:any)=>String(a.teacherUserId)===String(teacher._id)), assignments: assignmentsByUser.get(String(teacher._id)) || [] }));
  }

  private static async validateTeachingAssignments(schoolId: string, assignments: any[], teacherUserId?: string) {
    const keys = new Set<string>();
    for (const assignment of assignments) {
      const key = [assignment.academicSessionId, assignment.classId, assignment.sectionId, assignment.subjectId].join(":");
      if (keys.has(key)) throw { statusCode: 400, message: "The same teaching assignment was added more than once." };
      keys.add(key);
      const [session, classRecord, section, subject] = await Promise.all([
        AcademicSession.findOne({ _id: assignment.academicSessionId, schoolId, isArchived: { $ne: true } }).select("_id"),
        ClassModel.findOne({ _id: assignment.classId, schoolId }).select("_id name classCategoryId"),
        SectionModel.findOne({ _id: assignment.sectionId, classId: assignment.classId, schoolId }).select("_id name"),
        Subject.findOne({ _id: assignment.subjectId, classId: assignment.classId, schoolId }).select("_id name"),
      ]);
      const categoryMatches = !assignment.classCategoryId || classRecord && String(classRecord.classCategoryId || "") === String(assignment.classCategoryId);
      if (!session || !classRecord || !categoryMatches || !section || !subject) throw { statusCode: 400, message: "Each assignment must use this school’s session and a valid category, class, section, and subject mapping." };
      const existing: any = await TeachingAssignment.findOne({ schoolId, academicSessionId: assignment.academicSessionId, classId: assignment.classId, sectionId: assignment.sectionId, subjectId: assignment.subjectId, status: "ACTIVE" }).populate("teacherUserId", "name").lean();
      if (existing && String(existing.teacherUserId?._id || existing.teacherUserId) !== String(teacherUserId || "")) {
        const currentTeacher = existing.teacherUserId?.name || "another teacher";
        throw { statusCode: 409, message: `${subject.name || "This subject"} is already assigned to ${currentTeacher} for Class ${classRecord.name} · ${section.name}. Keep the existing teacher or replace the assignment from Subjects.` };
      }
    }
  }

  static async setSubjectTeachingAssignment(schoolId: string, subjectId: string, input: { academicSessionId: string; sectionId: string; teacherId: string; replaceTeacher?: boolean }) {
    const subject: any = await Subject.findOne({ _id: subjectId, schoolId }).select("_id name classId").lean();
    if (!subject) throw { statusCode: 404, message: "Subject not found in this school." };
    const [session, classRecord, section, teacher] = await Promise.all([
      AcademicSession.findOne({ _id: input.academicSessionId, schoolId, isArchived: { $ne: true } }).select("_id"),
      ClassModel.findOne({ _id: subject.classId, schoolId }).select("_id name classCategoryId"),
      SectionModel.findOne({ _id: input.sectionId, classId: subject.classId, schoolId }).select("_id name"),
      User.findOne({ _id: input.teacherId, schoolId, userType: UserType.TEACHER, status: "ACTIVE" }).select("_id name"),
    ]);
    if (!session || !classRecord || !section || !teacher) throw { statusCode: 400, message: "Select an active school session, a section belonging to this subject’s class, and an active teacher from this school." };
    const filter = { schoolId, academicSessionId: session._id, classId: classRecord._id, sectionId: section._id, subjectId: subject._id, status: "ACTIVE" };
    const current: any = await TeachingAssignment.findOne(filter).populate("teacherUserId", "name").lean();
    if (current && String(current.teacherUserId?._id || current.teacherUserId) !== String(teacher._id) && !input.replaceTeacher) {
      throw { statusCode: 409, message: `${subject.name} is already assigned to ${current.teacherUserId?.name || "another teacher"} for Class ${classRecord.name} · ${section.name}. Confirm replacement to continue.` };
    }
    try {
      const assignment = await TeachingAssignment.findOneAndUpdate(
        filter,
        { $set: { teacherUserId: teacher._id, classCategoryId: classRecord.classCategoryId, assignedAt: new Date(), endedAt: undefined }, $setOnInsert: { schoolId, academicSessionId: session._id, classId: classRecord._id, sectionId: section._id, subjectId: subject._id, status: "ACTIVE" } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
      return assignment;
    } catch (error: any) {
      if (error?.code === 11000) throw { statusCode: 409, message: "This subject, class, section, and session already has an assigned teacher. Refresh the page and review the current assignment." };
      throw error;
    }
  }

  static async removeSubjectTeachingAssignment(schoolId: string, subjectId: string, input: { academicSessionId: string; sectionId: string }) {
    const subject: any = await Subject.findOne({ _id: subjectId, schoolId }).select("_id classId").lean();
    if (!subject) throw { statusCode: 404, message: "Subject not found in this school." };
    const section = await SectionModel.findOne({ _id: input.sectionId, classId: subject.classId, schoolId }).select("_id");
    const session = await AcademicSession.findOne({ _id: input.academicSessionId, schoolId }).select("_id");
    if (!section || !session) throw { statusCode: 400, message: "Select a valid section and academic session for this subject." };
    return TeachingAssignment.updateMany({ schoolId, subjectId: subject._id, classId: subject.classId, sectionId: section._id, academicSessionId: session._id, status: "ACTIVE" }, { $set: { status: "ENDED", endedAt: new Date() } });
  }

  private static async validateClassAssignments(schoolId:string, rows:any[], teacherId?:string) {
    const keys=new Set<string>();
    for(const row of rows){const key=row.academicSessionId+":"+row.sectionId;if(keys.has(key))throw {statusCode:400,message:"This class and section is already selected."};keys.add(key);
      const [session,section,assigned]=await Promise.all([AcademicSession.findOne({_id:row.academicSessionId,schoolId}),SectionModel.findOne({_id:row.sectionId,classId:row.classId,schoolId}),ClassTeacherAssignment.findOne({schoolId,academicSessionId:row.academicSessionId,sectionId:row.sectionId})]);
      if(!session||!section)throw {statusCode:400,message:"Select a session and class section belonging to this school."};
      if(assigned&&String(assigned.teacherUserId)!==teacherId)throw {statusCode:409,message:"This section already has a class teacher. Change it from Classes before assigning another teacher."};
    }
  }
  private static async saveClassAssignments(schoolId:string, teacherId:string, teacherName:string, rows:any[]) {
    const session=await mongoose.startSession();try{await session.withTransaction(async()=>{
      await ClassTeacherAssignment.deleteMany({schoolId,teacherUserId:teacherId},{session});
      if(rows.length)await ClassTeacherAssignment.insertMany(rows.map(row=>({...row,schoolId,teacherUserId:teacherId,teacherName})),{session});
    });}finally{await session.endSession();}
  }
  static async createSchoolTeacher(schoolId: string, data: any) {
    await this.validateTeachingAssignments(schoolId, data.assignments || []);
    await this.validateClassAssignments(schoolId,data.classAssignments||[]);
    const teacher = await UserService.createStaffUser(schoolId, { ...data, userType: UserType.TEACHER });
    try {
      if(data.classAssignments)await this.saveClassAssignments(schoolId,String(teacher.id),data.name,data.classAssignments);
      await TeacherProfile.create({ schoolId, userId: teacher.id, qualification: data.qualification, employeeId: teacher.employeeId, phone: data.phone, teachingAssignmentsManaged: true });
      if (data.assignments?.length) await TeachingAssignment.insertMany(data.assignments.map((item: any) => ({ ...item, schoolId, teacherUserId: teacher.id, status: "ACTIVE" })));
      if (data.assignments?.length) await TeacherNotification.insertMany(await Promise.all(data.assignments.map(async (item: any) => {
        const [classRecord, section, subject] = await Promise.all([ClassModel.findOne({ _id: item.classId, schoolId }).select("name"), SectionModel.findOne({ _id: item.sectionId, schoolId }).select("name"), Subject.findOne({ _id: item.subjectId, schoolId }).select("name")]);
        return { schoolId, teacherUserId: teacher.id, title: "New teaching assignment", message: `You have been assigned ${subject?.name || "a subject"} to ${classRecord?.name || "a class"}${section?.name ? ` · ${section.name}` : ""}.`, href: "/teacher/subjects" };
      })));
      return (await this.getSchoolTeachers(schoolId)).find((item: any) => String(item._id) === String(teacher.id));
    } catch (error) {
      await Promise.all([StaffEmployment.deleteOne({schoolId,userId:teacher.id}),TeacherNotification.deleteMany({schoolId,teacherUserId:teacher.id}),ClassTeacherAssignment.deleteMany({schoolId,teacherUserId:teacher.id}), TeachingAssignment.deleteMany({ schoolId, teacherUserId: teacher.id }), TeacherProfile.deleteOne({ schoolId, userId: teacher.id }), User.deleteOne({ _id: teacher.id, schoolId })]);
      throw error;
    }
  }

  static async updateSchoolTeacher(schoolId: string, teacherId: string, data: any) {
    const teacher = await User.findOne({ _id: teacherId, schoolId, userType: UserType.TEACHER });
    if (!teacher) throw { statusCode: 404, message: "Teacher not found in this school." };
    if(data.classAssignments)await this.validateClassAssignments(schoolId,data.classAssignments,teacherId);
    if (data.assignments) await this.validateTeachingAssignments(schoolId, data.assignments, teacherId);
    const editableSessionIds = data.assignments ? await AcademicSession.find({ schoolId, isArchived: { $ne: true } }).distinct("_id") : [];
    const oldAssignments = data.assignments ? await TeachingAssignment.find({ schoolId, teacherUserId: teacherId, academicSessionId: { $in: editableSessionIds }, status: "ACTIVE" }).lean() : [];
    if (data.name) teacher.name = data.name;
    if (data.status) teacher.status = data.status;
    await teacher.save();
    if (data.status && data.status !== "ACTIVE") await TeachingAssignment.updateMany({ schoolId, teacherUserId: teacherId, status: "ACTIVE" }, { $set: { status: "ENDED", endedAt: new Date() } });
    if(data.classAssignments)await this.saveClassAssignments(schoolId,teacherId,teacher.name,data.classAssignments);
    const { assignments, classAssignments, name, status, employeeId: ignoredEmployeeId, ...profileFields } = data;
    const profileData = { ...profileFields, ...(assignments !== undefined ? { teachingAssignmentsManaged: true } : {}) };
    if (Object.keys(profileData).length) await TeacherProfile.findOneAndUpdate({ schoolId, userId: teacherId }, { $set: profileData, $setOnInsert: { schoolId, userId: teacherId } }, { upsert: true, new: true });
    if (assignments) {
      await TeachingAssignment.updateMany({ schoolId, teacherUserId: teacherId, academicSessionId: { $in: editableSessionIds }, status: "ACTIVE" }, { $set: { status: "ENDED", endedAt: new Date() } });
      if (assignments.length) await TeachingAssignment.insertMany(assignments.map((item: any) => ({ ...item, schoolId, teacherUserId: teacherId, status: "ACTIVE" })));
      const oldKeys = new Set(oldAssignments.map((item: any) => [item.academicSessionId, item.classId, item.sectionId, item.subjectId].map(String).join(":")));
      const newKeys = new Set(assignments.map((item: any) => [item.academicSessionId, item.classId, item.sectionId, item.subjectId].map(String).join(":")));
      const addedAssignments = assignments.filter((item: any) => !oldKeys.has([item.academicSessionId, item.classId, item.sectionId, item.subjectId].map(String).join(":")));
      if (addedAssignments.length) await TeacherNotification.insertMany(await Promise.all(addedAssignments.map(async (item: any) => {
        const [classRecord, section, subject] = await Promise.all([ClassModel.findOne({ _id: item.classId, schoolId }).select("name"), SectionModel.findOne({ _id: item.sectionId, schoolId }).select("name"), Subject.findOne({ _id: item.subjectId, schoolId }).select("name")]);
        return { schoolId, teacherUserId: teacherId, title: "New teaching assignment", message: `You have been assigned ${subject?.name || "a subject"} to ${classRecord?.name || "a class"}${section?.name ? ` · ${section.name}` : ""}.`, href: "/teacher/subjects" };
      })));
      if (oldAssignments.some((item: any) => !newKeys.has([item.academicSessionId, item.classId, item.sectionId, item.subjectId].map(String).join(":")))) await TeacherNotification.create({ schoolId, teacherUserId: teacherId, title: "Teaching assignments updated", message: "One or more of your previous teaching assignments have ended.", href: "/teacher/subjects" });
    }
    return (await this.getSchoolTeachers(schoolId)).find((item: any) => String(item._id) === String(teacherId));
  }

  static async createSubject(schoolId: string, data: any) {
    const linkedClass = await ClassModel.findOne({ _id: data.classId, schoolId }).select("name code");
    if (!linkedClass) throw { statusCode: 400, message: "Select a class that belongs to your school." };
    data.className = linkedClass.name;
    if (data.teacherId) {
      const teacher = await User.findOne({ _id: data.teacherId, schoolId, userType: UserType.TEACHER, status: "ACTIVE" }).select("name");
      if (!teacher) throw { statusCode: 400, message: "Select a teacher account from your school." };
      data.teacherName = teacher.name;
    }
    data.code = data.code?.trim() || `${linkedClass.code}-${data.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
    const { teachingAssignment, ...subjectData } = data;
    const subject: any = await Subject.create({ ...subjectData, schoolId });
    if (teachingAssignment) {
      try {
        await this.setSubjectTeachingAssignment(schoolId, String(subject._id), teachingAssignment);
      } catch (error) {
        await Subject.deleteOne({ _id: subject._id, schoolId });
        throw error;
      }
    }
    return subject;
  }

  static async getAcademicSessions(schoolId: string) {
    return AcademicSession.find({ schoolId }).sort({ isCurrent: -1, startDate: -1 });
  }

  static async createAcademicSession(schoolId: string, data: any) {
    const session = await AcademicSession.create({ ...data, isCurrent: false, schoolId });
    if (data.isCurrent) {
      await AcademicSession.updateMany({ schoolId, _id: { $ne: session._id } }, { $set: { isCurrent: false } });
      session.isCurrent = true;
      await session.save();
    }
    return session;
  }

  static async setCurrentAcademicSession(schoolId: string, sessionId: string) {
    const session = await AcademicSession.findOne({ _id: sessionId, schoolId });
    if (!session) throw { statusCode: 404, message: "Academic session not found in this school." };
    await AcademicSession.updateMany({ schoolId }, { $set: { isCurrent: false } });
    session.isCurrent = true;
    await session.save();
    return session;
  }

  static async createTimetableSlot(schoolId: string, data: any) {
    const [linkedClass, subject, session] = await Promise.all([
      ClassModel.findOne({ _id: data.classId, schoolId }).select("name"),
      Subject.findOne({ _id: data.subjectId, schoolId, classId: data.classId }).select("name"),
      data.academicSessionId ? AcademicSession.findOne({ _id: data.academicSessionId, schoolId }).select("name") : AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id name"),
    ]);
    if (!linkedClass || !subject) throw { statusCode: 400, message: "Select a class and subject belonging to this school." };
    if (!session) throw { statusCode: 400, message: "Select or create an academic session for this school." };
    if (data.sectionId && !await SectionModel.exists({ _id: data.sectionId, schoolId, classId: data.classId })) throw { statusCode: 400, message: "Select a section belonging to this class and school." };
    if (data.teacherId && !await User.exists({ _id: data.teacherId, schoolId, userType: UserType.TEACHER })) throw { statusCode: 400, message: "Select a teacher belonging to this school." };
    const responsibleAssignment: any = data.sectionId ? await TeachingAssignment.findOne({ schoolId, academicSessionId: session._id, classId: data.classId, sectionId: data.sectionId, subjectId: data.subjectId, status: "ACTIVE" }).select("teacherUserId").lean() : null;
    if (data.teacherId && String(responsibleAssignment?.teacherUserId || "") !== String(data.teacherId)) throw { statusCode: 400, message: "The selected teacher must match the saved assignment for this subject, class, section, and session. Assign the teacher in Subjects first." };
    if (!data.teacherId && responsibleAssignment) data.teacherId = String(responsibleAssignment.teacherUserId);
    const sectionRoom = data.sectionId ? await SectionModel.findOne({ _id: data.sectionId, classId: data.classId, schoolId }).select("roomNumber") : null;
    const resolvedRoom = data.roomNumber || sectionRoom?.roomNumber;
    const sameDaySlots = await TimetableSlot.find({ schoolId, academicSessionId: session._id, dayOfWeek: data.dayOfWeek }).select("classId sectionId teacherId roomNumber startTime endTime").lean();
    const toMinutes = (time: string) => { const [hours, minutes] = time.split(":").map(Number); return hours * 60 + minutes; };
    const overlapping = sameDaySlots.filter((slot: any) => toMinutes(data.startTime) < toMinutes(slot.endTime) && toMinutes(data.endTime) > toMinutes(slot.startTime));
    const classConflict = overlapping.some((slot: any) => String(slot.classId) === String(data.classId) && (!data.sectionId || !slot.sectionId || String(slot.sectionId) === String(data.sectionId)));
    const teacherConflict = data.teacherId && overlapping.some((slot: any) => String(slot.teacherId || "") === String(data.teacherId));
    const roomConflict = resolvedRoom && overlapping.some((slot: any) => String(slot.roomNumber || "").trim().toLowerCase() === String(resolvedRoom).trim().toLowerCase());
    if (classConflict) throw { statusCode: 409, message: "This class or section already has a timetable entry during that time." };
    if (teacherConflict) throw { statusCode: 409, message: "This teacher is already assigned during that time." };
    if (roomConflict) throw { statusCode: 409, message: "This room is already booked during that time." };
    const teacher = data.teacherId ? await User.findOne({ _id: data.teacherId, schoolId }).select("name") : null;
    const slot = await TimetableSlot.create({ ...data, roomNumber: resolvedRoom, schoolId, academicSessionId: session._id, subjectName: subject.name, teacherName: teacher?.name });
    if (data.teacherId) {
      const section = data.sectionId ? await SectionModel.findOne({ _id: data.sectionId, schoolId }).select("name") : null;
      void TeacherNotification.create({ schoolId, teacherUserId: data.teacherId, title: "Timetable updated", message: `${subject.name} for ${linkedClass.name}${section?.name ? ` · ${section.name}` : ""} was scheduled on ${data.dayOfWeek} at ${data.startTime}.`, href: "/teacher/timetable" }).catch(() => console.warn("[TEACHER-NOTIFICATION] Unable to create timetable notification."));
    }
    return slot;
  }

  static async updateTimetableSlot(schoolId: string, slotId: string, data: any) {
    const existing: any = await TimetableSlot.findOne({ _id: slotId, schoolId }).select("_id teacherId academicSessionId classId sectionId subjectId").lean();
    if (!existing) throw { statusCode: 404, message: "Timetable lesson not found in this school." };
    const [linkedClass, subject, session] = await Promise.all([
      ClassModel.findOne({ _id: data.classId, schoolId }).select("name"),
      Subject.findOne({ _id: data.subjectId, schoolId, classId: data.classId }).select("name"),
      AcademicSession.findOne({ _id: data.academicSessionId, schoolId, isArchived: { $ne: true } }).select("_id name"),
    ]);
    if (!linkedClass || !subject || !session) throw { statusCode: 400, message: "Choose a valid active school session, class, and subject for this lesson." };
    const section = data.sectionId ? await SectionModel.findOne({ _id: data.sectionId, classId: data.classId, schoolId }).select("_id name roomNumber") : null;
    if (data.sectionId && !section) throw { statusCode: 400, message: "Select a section belonging to this class and school." };
    const assigned: any = data.sectionId ? await TeachingAssignment.findOne({ schoolId, academicSessionId: session._id, classId: data.classId, sectionId: data.sectionId, subjectId: data.subjectId, status: "ACTIVE" }).select("teacherUserId").lean() : null;
    const keepsExistingLessonOverride = Boolean(existing.teacherId && String(existing.teacherId) === String(data.teacherId) && String(existing.academicSessionId) === String(session._id) && String(existing.classId) === String(data.classId) && String(existing.sectionId || "") === String(data.sectionId || "") && String(existing.subjectId) === String(data.subjectId));
    if (data.teacherId && String(assigned?.teacherUserId || "") !== String(data.teacherId) && !keepsExistingLessonOverride) throw { statusCode: 400, message: "The selected teacher must match the saved assignment for this subject, class, section, and session." };
    if (!data.teacherId && assigned) data.teacherId = String(assigned.teacherUserId);
    const roomNumber = data.roomNumber || section?.roomNumber;
    const slots = await TimetableSlot.find({ schoolId, academicSessionId: session._id, dayOfWeek: data.dayOfWeek, _id: { $ne: slotId } }).select("classId sectionId teacherId roomNumber startTime endTime").lean();
    const toMinutes = (time: string) => { const [hours, minutes] = time.split(":").map(Number); return hours * 60 + minutes; };
    const overlaps = slots.filter((slot: any) => toMinutes(data.startTime) < toMinutes(slot.endTime) && toMinutes(data.endTime) > toMinutes(slot.startTime));
    if (overlaps.some((slot: any) => String(slot.classId) === String(data.classId) && (!data.sectionId || !slot.sectionId || String(slot.sectionId) === String(data.sectionId)))) throw { statusCode: 409, message: "This class or section already has a timetable entry during that time." };
    if (data.teacherId && overlaps.some((slot: any) => String(slot.teacherId || "") === String(data.teacherId))) throw { statusCode: 409, message: "This teacher is already assigned during that time." };
    if (roomNumber && overlaps.some((slot: any) => String(slot.roomNumber || "").trim().toLowerCase() === String(roomNumber).trim().toLowerCase())) throw { statusCode: 409, message: "This room is already booked during that time." };
    const teacher = data.teacherId ? await User.findOne({ _id: data.teacherId, schoolId }).select("name") : null;
    const { teacherId: _teacherId, teacherName: _teacherName, ...lessonFields } = data;
    return TimetableSlot.findOneAndUpdate(
      { _id: slotId, schoolId },
      { $set: { ...lessonFields, ...(teacher ? { teacherId: teacher._id, teacherName: teacher.name } : {}), subjectName: subject.name, roomNumber, academicSessionId: session._id }, ...(!teacher ? { $unset: { teacherId: "", teacherName: "" } } : {}) },
      { new: true, runValidators: true },
    );
  }

  static async deleteTimetableSlot(schoolId: string, slotId: string) {
    const deleted = await TimetableSlot.findOneAndDelete({ _id: slotId, schoolId });
    if (!deleted) throw { statusCode: 404, message: "Timetable lesson not found in this school." };
    return { deleted: true, id: slotId };
  }

  static async getAdminAttendance(schoolId: string, from?: string, to?: string, classId?: string, sectionId?: string) {
    const query: any = { schoolId };
    if (from || to) query.date = { ...(from ? { $gte: new Date(from) } : {}), ...(to ? { $lte: new Date(to) } : {}) };
    if (classId) query.classId = classId;
    if (sectionId) query.sectionId = sectionId;
    const [studentAttendance, teacherAttendance] = await Promise.all([
      StudentAttendance.find(query).sort({ date: -1 }), TeacherAttendance.find({ schoolId, ...(query.date ? { date: query.date } : {}) }).sort({ date: -1 }),
    ]);
    const ids=studentAttendance.flatMap((d:any)=>d.records.map((r:any)=>r.studentId));
    const identities=await Student.find({schoolId,_id:{$in:ids}}).select("name studentId admissionNumber rollNumber").lean();
    const identity=new Map(identities.map((r:any)=>[String(r._id),r]));
    const detailed=studentAttendance.map((d:any)=>{const row=d.toObject();row.records=row.records.map((r:any)=>{const student:any=identity.get(String(r.studentId));return {...r,studentName:student?.name||r.studentName||"Student record unavailable",studentCode:student?.studentId||"",admissionNumber:student?.admissionNumber||"",rollNumber:r.rollNumber||student?.rollNumber||""}});return row;});
    const counts = { present: 0, absent: 0, late: 0, leave: 0, total: 0 };
    for (const record of studentAttendance.flatMap((doc: any) => doc.records)) {
      counts.total += 1;
      const status = String(record.status).toLowerCase() as "present" | "absent" | "late" | "leave";
      if (status === "present" || status === "absent" || status === "late" || status === "leave") counts[status] += 1;
    }
    return { studentAttendance:detailed, teacherAttendance:mergeTeacherBatches(teacherAttendance,await teacherBatches(schoolId,from,to)), summary: { ...counts, attendancePercent: counts.total ? Math.round(((counts.present + counts.late) / counts.total) * 1000) / 10 : 0 } };
  }

  static async getTimetable(schoolId: string, classId: string) {
    return TimetableSlot.find({ schoolId, classId }).sort({ periodNumber: 1 });
  }

  // 5. ATTENDANCE
  static async saveStudentAttendance(schoolId: string, data: any) {
    const date = new Date(data.date);
    date.setHours(0, 0, 0, 0);

    const doc = await StudentAttendance.findOneAndUpdate(
      { schoolId, classId: data.classId, sectionId: data.sectionId || null, date },
      { $set: { ...data, schoolId, date } },
      { upsert: true, new: true }
    );
    return doc;
  }

  static async getStudentAttendance(schoolId: string, dateStr: string, classId: string) {
    const date = new Date(dateStr);
    date.setHours(0, 0, 0, 0);
    return StudentAttendance.findOne({ schoolId, classId, date });
  }

  // 6. FINANCE & FEE CHALLANS
  static async getFeeStructures(schoolId: string) {
    return FeeStructure.find({ schoolId }).sort({ className: 1 });
  }

  static async createFeeStructure(schoolId: string, data: any) {
    return FinanceService.createFeeStructure(schoolId, data);
  }

  static async generateFeeChallansBatch(schoolId: string, classId: string, month: string, options: { academicSessionId?: string; sectionId?: string; studentIds?: string[] } = {}) {
    return FinanceService.generateBulkChallans(schoolId, classId, month, options);
  }

  static async getFeeChallans(schoolId: string, statusFilter?: string) {
    return FinanceService.getChallans(schoolId, statusFilter);
  }

  static async collectFeePayment(schoolId: string, challanId: string, paidAmount: number, paymentMethod: any, cashierName: string, requestId?: string, transactionReference?: string, paymentDate?: string) {
    return FinanceService.collectPayment(schoolId, challanId, { amountPKR: paidAmount, paymentMethod, requestId, transactionReference, paymentDate }, cashierName);
  }

  static async getExpenses(schoolId: string) {
    return Expense.find({ schoolId }).sort({ expenseDate: -1 });
  }

  static async createExpense(schoolId: string, data: any, loggedByName: string) {
    return Expense.create({ ...data, schoolId, loggedByName });
  }

  static async getFinanceSummary(schoolId: string) {
    const [challans, expenses, payments] = await Promise.all([FeeChallan.find({ schoolId, isVoided: { $ne: true } }).lean(), Expense.find({ schoolId, isVoided: { $ne: true } }).lean(), FeePayment.find({ schoolId }).populate("challanId", "challanNumber").sort({ paidAt: -1 }).lean()]);
    const now = new Date();
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const between = (value: any, start: Date, end = now) => new Date(value) >= start && new Date(value) <= end;
    return {
      totalFeesPKR: challans.reduce((sum: number, row: any) => sum + Number(row.totalAmountPKR || 0), 0),
      collectedFeesPKR: challans.reduce((sum: number, row: any) => sum + Number(row.paidAmountPKR || 0), 0),
      pendingFeesPKR: challans.reduce((sum: number, row: any) => sum + Number(row.remainingAmountPKR || 0), 0),
      overdueFeesPKR: challans.filter((row: any) => row.status === "OVERDUE" || (row.status !== "PAID" && new Date(row.dueDate) < startOfDay)).reduce((sum: number, row: any) => sum + Number(row.remainingAmountPKR || 0), 0),
      todayCollectionPKR: payments.filter((row: any) => between(row.paidAt, startOfDay)).reduce((sum: number, row: any) => sum + Number(row.amountPKR || 0), 0),
      monthCollectionPKR: payments.filter((row: any) => between(row.paidAt, startOfMonth)).reduce((sum: number, row: any) => sum + Number(row.amountPKR || 0), 0),
      totalExpensesPKR: expenses.reduce((sum: number, row: any) => sum + Number(row.amountPKR || 0), 0),
      challans: { total: challans.length, paid: challans.filter((row: any) => row.status === "PAID").length, pending: challans.filter((row: any) => row.status === "PENDING" || row.status === "OVERDUE").length },
      receipts: payments,
    };
  }

  static async getReportsSummary(schoolId: string) {
    const [students, teachers, classes, sessions, attendance, finance, exams] = await Promise.all([
      Student.countDocuments({ schoolId, status: "ACTIVE" }),
      User.countDocuments({ schoolId, userType: UserType.TEACHER, status: "ACTIVE" }),
      ClassModel.countDocuments({ schoolId }),
      AcademicSession.find({ schoolId }).select("name isCurrent startDate endDate").sort({ isCurrent: -1, startDate: -1 }),
      this.getAdminAttendance(schoolId),
      this.getFinanceSummary(schoolId),
      ExamSchedule.countDocuments({ schoolId }),
    ]);
    return { students, teachers, classes, sessions, attendance: attendance.summary, finance: { totalFeesPKR: finance.totalFeesPKR, collectedFeesPKR: finance.collectedFeesPKR, pendingFeesPKR: finance.pendingFeesPKR, overdueFeesPKR: finance.overdueFeesPKR, totalExpensesPKR: finance.totalExpensesPKR }, exams };
  }

  // 7. EXAMINATIONS & MARKS
  static async getExamSchedules(schoolId: string) {
    return ExamSchedule.find({ schoolId }).sort({ startDate: -1 });
  }

  static async createExamSchedule(schoolId: string, data: any) {
    const {ExamService}=await import("./exam.service");return ExamService.createExam(schoolId,data);
  }

  static async getMarks(schoolId: string, examId?: string, classId?: string, subjectId?: string, sectionId?: string) {
    if (!examId || !classId || !subjectId) {
      return { examTitle: "", className: "", subjectName: "", maxMarks: 100, passingMarks: 33, marks: [], entry: null };
    }

    if (!mongoose.Types.ObjectId.isValid(examId) || !mongoose.Types.ObjectId.isValid(classId) || !mongoose.Types.ObjectId.isValid(subjectId)) {
      return { examTitle: "", className: "", subjectName: "", maxMarks: 100, passingMarks: 33, marks: [], entry: null };
    }

    const [subject, exam, classRecord]: [any, any, any] = await Promise.all([
      Subject.findOne({ _id: subjectId, schoolId, classId }).select("name code totalMarks passingMarks").lean(),
      ExamSchedule.findOne({ _id: examId, schoolId }).select("title").lean(),
      ClassModel.findOne({ _id: classId, schoolId }).select("name").lean(),
    ]);

    if (!subject || !exam || !classRecord) {
      return { examTitle: "", className: "", subjectName: "", maxMarks: 100, passingMarks: 33, marks: [], entry: null };
    }

    const entry: any = await MarksEntry.findOne({ schoolId, examId, classId, subjectId }).lean();

    const studentQuery: any = { schoolId, classId, status: "ACTIVE" };
    if (sectionId && mongoose.Types.ObjectId.isValid(sectionId)) {
      studentQuery.sectionId = sectionId;
    }
    const students = await Student.find(studentQuery).select("_id name rollNumber sectionId").sort({ rollNumber: 1 }).lean();

    const existingMap = new Map((entry?.records || []).map((r: any) => [String(r.studentId), r]));

    const studentMarks = students.map((student: any) => {
      const rec: any = existingMap.get(String(student._id));
      return {
        studentId: String(student._id),
        rollNo: student.rollNumber || "",
        name: student.name,
        maxMarks: subject.totalMarks || 100,
        passingMarks: subject.passingMarks || 33,
        obtainedMarks: rec?.obtainedMarks !== undefined && rec?.obtainedMarks !== null ? rec.obtainedMarks : "",
        remarks: rec?.remarks || "",
        isAbsent: rec?.isAbsent || false,
      };
    });

    return {
      examTitle: exam.title,
      className: classRecord.name,
      subjectName: subject.name,
      maxMarks: subject.totalMarks || 100,
      passingMarks: subject.passingMarks || 33,
      marks: studentMarks,
      entry,
    };
  }

  static async saveMarks(schoolId: string, data: {
    examId: string;
    classId: string;
    sectionId?: string;
    subjectId: string;
    marks: Array<{ studentId: string; obtainedMarks: number | ""; remarks?: string; isAbsent?: boolean }>;
  }, userName: string) {
    if (!mongoose.Types.ObjectId.isValid(data.examId) || !mongoose.Types.ObjectId.isValid(data.classId) || !mongoose.Types.ObjectId.isValid(data.subjectId)) {
      throw { statusCode: 400, message: "Invalid exam, class, or subject ID parameter." };
    }

    const [exam, classRecord, subject]: [any, any, any] = await Promise.all([
      ExamSchedule.findOne({ _id: data.examId, schoolId }).select("title classes subjects academicSessionId"),
      ClassModel.findOne({ _id: data.classId, schoolId }).select("name"),
      Subject.findOne({ _id: data.subjectId, schoolId, classId: data.classId }).select("name totalMarks passingMarks"),
    ]);

    if (!exam || !classRecord || !subject) {
      throw { statusCode: 404, message: "Selected exam, class, or subject not found in this school." };
    }

    const studentQuery: any = { schoolId, classId: data.classId, status: "ACTIVE" };
    if (data.sectionId && mongoose.Types.ObjectId.isValid(data.sectionId)) {
      studentQuery.sectionId = data.sectionId;
    }
    const roster = await Student.find(studentQuery).select("_id name rollNumber").lean();
    const rosterMap = new Map(roster.map((s: any) => [String(s._id), s]));

    if (!exam.classes.includes(data.classId) || !exam.subjects.includes(data.subjectId)) throw {statusCode:400,message:"Choose an included examination class and subject."};
    if(new Set(data.marks.map(m=>m.studentId)).size!==data.marks.length || data.marks.some(m=>!rosterMap.has(String(m.studentId)) || m.obtainedMarks!=="" && (!Number.isFinite(Number(m.obtainedMarks)) || Number(m.obtainedMarks)<0 || Number(m.obtainedMarks)>subject.totalMarks))) throw {statusCode:400,message:"Marks must be unique, within the subject maximum and belong to the selected class section."};
    const records = (data.marks || [])
      .filter((m: any) => rosterMap.has(String(m.studentId)) && (m.isAbsent || m.obtainedMarks !== ""))
      .map((m: any) => {
        const student: any = rosterMap.get(String(m.studentId));
        const obtained = m.isAbsent ? 0 : Number(m.obtainedMarks);
        const pct = subject.totalMarks > 0 ? (obtained / subject.totalMarks) * 100 : 0;
        let grade = "F";
        if (pct >= 90) grade = "A+";
        else if (pct >= 80) grade = "A";
        else if (pct >= 70) grade = "B";
        else if (pct >= 60) grade = "C";
        else if (pct >= 50) grade = "D";

        return {
          studentId: student._id,
          studentName: student.name,
          rollNumber: student.rollNumber,
          obtainedMarks: obtained,
          grade,
          remarks: m.remarks || "",
          isAbsent: Boolean(m.isAbsent),
        };
      });

    const doc = await persistMarks(schoolId, {
          schoolId,
          examId: data.examId,
          classId: data.classId,
          subjectId: data.subjectId,
          examTitle: exam.title,
          className: classRecord.name,
          subjectName: subject.name,
          maxMarks: subject.totalMarks || 100,
          passingMarks: subject.passingMarks || 33,
          enteredByTeacherName: userName,
          status: "SUBMITTED",
    }, records, (data.marks || []).map(m => String(m.studentId)));

    return doc;
  }

  static async getResults(schoolId: string, examId?: string, classId?: string) {
    const query: any = { schoolId };
    if (examId && mongoose.Types.ObjectId.isValid(examId)) query.examId = examId;
    if (classId && mongoose.Types.ObjectId.isValid(classId)) query.classId = classId;

    return ProcessedResult.find(query).sort({ rank: 1, percentage: -1 });
  }

  // 8. ANNOUNCEMENTS
  static async getAnnouncements(schoolId: string) {
    return Announcement.find({ schoolId }).sort({ createdAt: -1 });
  }

  static async createAnnouncement(schoolId: string, data: any, postedByName: string) {
    return Announcement.create({ ...data, schoolId, postedByName });
  }

  // 9. TEACHER HISTORY
  static async getTeacherHistory(schoolId: string, teacherUserId: string) {
    const teacher = await User.findOne({ _id: teacherUserId, schoolId, userType: UserType.TEACHER })
      .select("-passwordHash -refreshTokenHash")
      .lean();
    if (!teacher) throw { statusCode: 404, message: "Teacher account not found." };

    const profile = await TeacherProfile.findOne({ schoolId, userId: teacherUserId }).lean();
    const session = await AcademicSession.findOne({ schoolId, isCurrent: true }).select("_id name");

    const teachingAssignments = await TeachingAssignment.find({ schoolId, teacherUserId, status: "ACTIVE" })
      .populate("classId", "name code")
      .populate("sectionId", "name")
      .populate("subjectId", "name code")
      .populate("academicSessionId", "name")
      .lean();

    const classTeacherAssignments = await ClassTeacherAssignment.find({ schoolId, teacherUserId })
      .populate("classId", "name code")
      .populate("sectionId", "name")
      .populate("academicSessionId", "name")
      .lean();

    const timetableSlots = await TimetableSlot.find({ schoolId, teacherId: teacherUserId })
      .populate("classId", "name")
      .populate("sectionId", "name")
      .populate("subjectId", "name")
      .sort({ dayOfWeek: 1, periodNumber: 1 })
      .lean();

    const attendanceDocs = await TeacherAttendance.find({ schoolId, "records.teacherUserId": teacherUserId })
      .sort({ date: -1 })
      .limit(60)
      .lean();

    const attendanceLogs = mergeTeacherBatches(attendanceDocs,await teacherBatches(schoolId,undefined,undefined,teacherUserId)).map((doc: any) => {
      const rec = doc.records.find((r: any) => String(r.teacherUserId) === String(teacherUserId));
      return {
        date: doc.date,
        status: rec?.status || "PRESENT",
        arrivalTime: rec?.arrivalTime,
        checkedInAt: rec?.checkedInAt,
        checkedOutAt: rec?.checkedOutAt,
      };
    });

    const leaveRequests = await LeaveRequest.find({ schoolId, teacherId: teacherUserId }).sort({ createdAt: -1 }).lean();

    return {
      teacher,
      profile,
      currentSessionName: session?.name || "",
      teachingAssignments,
      classTeacherAssignments,
      timetableSlots,
      attendanceLogs,
      leaveRequests,
    };
  }
}
