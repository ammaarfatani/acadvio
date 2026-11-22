const mongoose = require("mongoose");

const indexName = "uniq_active_teacher_subject_scope";
const collectionName = "teachingassignments";
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error("Set MONGODB_URI to the database to audit.");

(async () => {
  try {
    await mongoose.connect(uri, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 });
    const collection = mongoose.connection.db.collection(collectionName);
    const duplicates = await collection.aggregate([
      { $match: { status: "ACTIVE" } },
      { $group: { _id: { schoolId: "$schoolId", branchId: "$branchId", academicSessionId: "$academicSessionId", classId: "$classId", sectionId: "$sectionId", subjectId: "$subjectId" }, count: { $sum: 1 }, teacherIds: { $addToSet: "$teacherUserId" }, assignmentIds: { $push: "$_id" } } },
      { $match: { count: { $gt: 1 } } },
      { $limit: 500 },
    ]).toArray();
    if (duplicates.length) {
      console.log(JSON.stringify({ mode: "audit", conflictGroups: duplicates.length, conflicts: duplicates }, null, 2));
      process.exitCode = 2;
      return;
    }
    console.log("Audit passed: no duplicate active teacher assignments for the school/branch/session/class/section/subject key.");
    if (process.env.ACADEMIC_ASSIGNMENT_INDEX_APPLY !== "true") {
      console.log("Read-only mode. Set ACADEMIC_ASSIGNMENT_INDEX_APPLY=true only after reviewing this audit to create the unique index.");
      return;
    }
    await collection.createIndex(
      { schoolId: 1, branchId: 1, academicSessionId: 1, classId: 1, sectionId: 1, subjectId: 1 },
      { unique: true, partialFilterExpression: { status: "ACTIVE" }, name: indexName },
    );
    console.log(`Created ${indexName}. Rollback: drop this index by name with db.${collectionName}.dropIndex("${indexName}").`);
  } catch (error) {
    console.error(error?.name || "Error", String(error?.message || error).replace(/mongodb[^\s]*/gi, "[redacted]"));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
