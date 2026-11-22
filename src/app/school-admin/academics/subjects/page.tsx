"use client";
import {TableScroll} from "@/components/TableScroll";
import {WorkspaceDialog,workspacePrimary} from "@/components/WorkspaceDialog";
import {RecordFilters,matchesRecordSearch} from "@/components/RecordFilters";
import { useCallback, useEffect, useState } from "react";
import { FileSpreadsheet } from "lucide-react";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { BulkImportModal } from "@/components/BulkImportModal";

export default function SubjectsPage() {
  const [showCreate,setShowCreate]=useState(false),[query,setQuery]=useState(""),[filterClass,setFilterClass]=useState(""),[filterStatus,setFilterStatus]=useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [sections, setSections] = useState<any[]>([]);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [classId, setClassId] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [academicSessionId, setAcademicSessionId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [assignmentSubject, setAssignmentSubject] = useState<any>(null);
  const [assignmentSectionId, setAssignmentSectionId] = useState("");
  const [assignmentSessionId, setAssignmentSessionId] = useState("");
  const [assignmentTeacherId, setAssignmentTeacherId] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [subjectResponse, classResponse, teacherResponse, sessionResponse] = await Promise.all([
        schoolAdminApi.getSubjects(),
        schoolAdminApi.getClasses(),
        schoolAdminApi.getTeachers(),
        schoolAdminApi.getAcademicSessions(),
      ]);
      setSubjects(subjectResponse.data || []);
      setClasses(classResponse.data || []);
      setTeachers((teacherResponse.data || []).filter((teacher: any) => teacher.status === "ACTIVE"));
      setSessions(sessionResponse?.data || []);
      setAcademicSessionId((sessionResponse?.data || []).find((session: any) => session.isCurrent)?._id || "");
      setError("");
    } catch (e: any) {
      setError(e.message || "Could not load subjects.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const selectedClass = classes.find((item) => item._id === classId);
    if (!selectedClass) { setError("Create or select a class before adding a subject."); return; }
    setSaving(true); setError("");
    try {
      await schoolAdminApi.createSubject({
        name,
        code: code || undefined,
        classId,
        className: selectedClass.name,
        teachingAssignment: { academicSessionId, sectionId, teacherId },
      });
      setName(""); setCode(""); setTeacherId(""); setSectionId(""); setShowCreate(false); await load();
    } catch (e: any) {
      setError(e.message || "Could not create subject.");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    setSectionId("");
    if (!classId) { setSections([]); return; }
    schoolAdminApi.getSections(classId).then((result: any) => setSections(result?.data || [])).catch((e: any) => setError(e?.message || "Could not load sections for this class."));
  }, [classId]);

  const openAssignment = async (subject: any) => {
    setAssignmentSubject(subject);
    const currentSession = sessions.find((session: any) => session.isCurrent)?._id || "";
    setAssignmentSessionId(currentSession);
    setAssignmentSectionId("");
    setAssignmentTeacherId("");
    try { const result: any = await schoolAdminApi.getSections(subject.classId?._id || subject.classId); setSections(result?.data || []); }
    catch (e: any) { setError(e?.message || "Could not load sections for this subject."); }
  };

  const currentAssignment = assignmentSubject?.teachingAssignments?.find((item: any) =>
    String(item.academicSessionId?._id || item.academicSessionId) === assignmentSessionId &&
    String(item.sectionId?._id || item.sectionId) === assignmentSectionId,
  );
  const eligibleTeachers = teachers;

  useEffect(() => {
    if (!assignmentSubject || !assignmentSessionId || !assignmentSectionId) { setAssignmentTeacherId(""); return; }
    const eligible = (assignmentSubject.teachingAssignments || []).filter((item: any) =>
      String(item.academicSessionId?._id || item.academicSessionId) === assignmentSessionId &&
      String(item.sectionId?._id || item.sectionId) === assignmentSectionId,
    );
    setAssignmentTeacherId(eligible.length === 1 ? String(eligible[0].teacherUserId?._id || eligible[0].teacherUserId) : "");
  }, [assignmentSubject, assignmentSessionId, assignmentSectionId]);

  const saveAssignment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!assignmentSubject || !assignmentSessionId || !assignmentSectionId || !assignmentTeacherId) return;
    const existingTeacherId = String(currentAssignment?.teacherUserId?._id || currentAssignment?.teacherUserId || "");
    const replacing = Boolean(existingTeacherId && existingTeacherId !== assignmentTeacherId);
    if (replacing && !window.confirm(`This subject is already assigned to ${currentAssignment?.teacherUserId?.name || "another teacher"}. Click OK to Replace Teacher, or Cancel to Keep Existing Teacher.`)) return;
    setSaving(true); setError("");
    try {
      await schoolAdminApi.setSubjectTeachingAssignment(assignmentSubject._id, { academicSessionId: assignmentSessionId, sectionId: assignmentSectionId, teacherId: assignmentTeacherId, replaceTeacher: replacing });
      setAssignmentSubject(null); await load();
    } catch (e: any) { setError(e?.message || "Could not save the teacher assignment."); }
    finally { setSaving(false); }
  };

  const removeAssignment = async (subject: any, assignment: any) => {
    if (!window.confirm(`Remove ${assignment.teacherUserId?.name || "this teacher"} from ${subject.name} for ${assignment.sectionId?.name || "this section"}?`)) return;
    setError("");
    try {
      await schoolAdminApi.removeSubjectTeachingAssignment(subject._id, { academicSessionId: String(assignment.academicSessionId?._id || assignment.academicSessionId), sectionId: String(assignment.sectionId?._id || assignment.sectionId) });
      await load();
    } catch (e: any) { setError(e?.message || "Could not remove the teacher assignment."); }
  };

  const filteredSubjects=subjects.filter(c=>(!filterClass||c.className===filterClass)&&matchesRecordSearch([c.name,c.code,c.className,c.teacherName,...(c.teachingAssignments||[]).map((assignment:any)=>assignment.teacherUserId?.name),...(c.teachingAssignments||[]).map((assignment:any)=>assignment.sectionId?.name)],query));
  return (
    <div className="space-y-6 pb-12">
      {bulkOpen && (
        <BulkImportModal
          entity="subjects"
          onClose={() => setBulkOpen(false)}
          onImported={load}
        />
      )}
      <header className="border-b border-zinc-200 pb-4"><h1 className="text-2xl font-black text-zinc-950">Subjects</h1><p className="text-sm text-zinc-500">Subjects belong to a class in your school.</p></header>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-zinc-500">Browse records below. Use the button to add a new record.</p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setBulkOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 shadow-sm hover:bg-zinc-50"
          >
            <FileSpreadsheet size={15} className="text-emerald-600" />
            Bulk Upload
          </button>
          <button className={workspacePrimary} onClick={()=>setShowCreate(true)}>Add subject</button>
        </div>
      </div>
      {showCreate&&<WorkspaceDialog title="Add subject" description="Create the reusable subject record and assign its teacher for a specific session and section." busy={saving} onClose={()=>setShowCreate(false)} wide>{error&&<p role="alert" className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <form onSubmit={submit} className="grid items-start gap-4 sm:grid-cols-2">
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Subject name *<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Mathematics" className="rounded-lg border border-zinc-200 px-3 py-2 text-sm" /></label>
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Subject code<input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Optional · auto-generated if blank" className="rounded-lg border border-zinc-200 px-3 py-2 text-sm" /><span className="font-normal text-zinc-500">Optional short code used to identify this subject.</span></label>
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Academic session *<select required value={academicSessionId} onChange={(e) => setAcademicSessionId(e.target.value)} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"><option value="">Select session</option>{sessions.filter((session:any)=>!session.isArchived).map((session) => <option key={session._id} value={session._id}>{session.name}</option>)}</select></label>
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Class *<select required value={classId} onChange={(e) => setClassId(e.target.value)} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"><option value="">Select class</option>{classes.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Section *<select required disabled={!classId} value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"><option value="">Select section</option>{sections.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
          <label className="grid min-w-48 flex-1 gap-1 text-xs font-semibold">Responsible teacher *<select required value={teacherId} onChange={(e) => setTeacherId(e.target.value)} className="rounded-lg border border-zinc-200 px-3 py-2 text-sm"><option value="">Select teacher</option>{teachers.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>
          <button disabled={saving || classes.length === 0 || !sections.length || !sessions.length || !teachers.length} className="self-end rounded-md bg-school-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Add subject"}</button>
        </form></WorkspaceDialog>}

      {assignmentSubject && <WorkspaceDialog title={`Assign ${assignmentSubject.name}`} description="Assignments are saved against this class, section, and academic session." busy={saving} onClose={() => setAssignmentSubject(null)} wide>
        {error && <p role="alert" className="mb-4 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <form onSubmit={saveAssignment} className="grid gap-4 sm:grid-cols-2">
          <label className="grid gap-1 text-xs font-semibold">Academic session *<select required value={assignmentSessionId} onChange={e=>setAssignmentSessionId(e.target.value)} className="rounded-lg border px-3 py-2"><option value="">Select session</option>{sessions.filter((session:any)=>!session.isArchived).map((session:any)=><option key={session._id} value={session._id}>{session.name}</option>)}</select></label>
          <label className="grid gap-1 text-xs font-semibold">Section *<select required value={assignmentSectionId} onChange={e=>setAssignmentSectionId(e.target.value)} className="rounded-lg border px-3 py-2"><option value="">Select section</option>{sections.map((section:any)=><option key={section._id} value={section._id}>{section.name}</option>)}</select></label>
          <label className="grid gap-1 text-xs font-semibold">Responsible teacher *<select required value={assignmentTeacherId} onChange={e=>setAssignmentTeacherId(e.target.value)} className="rounded-lg border px-3 py-2"><option value="">{currentAssignment ? `Keep ${currentAssignment.teacherUserId?.name || "existing teacher"}` : "Select teacher"}</option>{eligibleTeachers.map((teacher:any)=><option key={teacher._id} value={teacher._id}>{teacher.name}</option>)}</select></label>
          {currentAssignment && <p className="self-center text-xs text-zinc-600">Current assignment: <strong>{currentAssignment.teacherUserId?.name || "Teacher"}</strong> · {currentAssignment.academicSessionId?.name} · {currentAssignment.sectionId?.name}</p>}
          <div className="flex items-center gap-2 sm:col-span-2"><button disabled={saving || !assignmentTeacherId || !assignmentSessionId || !assignmentSectionId} className="rounded-md bg-school-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : "Save assignment"}</button>{currentAssignment && <button type="button" onClick={()=>void removeAssignment(assignmentSubject,currentAssignment)} className="rounded-md border border-red-200 px-4 py-2.5 text-sm font-semibold text-red-700">Remove assignment</button>}</div>
        </form>
      </WorkspaceDialog>}

      {error && <p className="rounded border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}
      <RecordFilters search={query} onSearch={setQuery} placeholder="Search subjects, names or identifiers" count={filteredSubjects.length} total={subjects.length} filters={[{label:"Class",value:filterClass,onChange:setFilterClass,options:classes.map(c=>c.name)}]} onReset={()=>{setQuery("");setFilterClass("");setFilterStatus("")}}/>
      {loading ? <p role="status" className="rounded-2xl border border-zinc-200 bg-white p-6 text-sm text-zinc-500">Loading subjects…</p> : subjects.length === 0 ? <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center"><h2 className="font-semibold">No subjects yet</h2><p className="mt-1 text-sm text-zinc-500">Add a subject after creating a class.</p></div> : <div className="overflow-x-auto rounded-2xl border border-zinc-200 bg-white"><TableScroll><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-zinc-50 text-xs uppercase tracking-wide text-zinc-500"><tr><th className="p-3">Subject</th><th className="p-3">Code</th><th className="p-3">Class</th><th className="p-3">Assigned Teachers · Section · Session</th><th className="p-3">Actions</th></tr></thead><tbody>{filteredSubjects.map((item) => <tr key={item._id} className="border-t border-zinc-100 hover:bg-zinc-50"><td className="p-3 font-semibold">{item.name}</td><td className="p-3">{item.code}</td><td className="p-3">{item.className}</td><td className="p-3">{item.teachingAssignments?.length ? <div className="space-y-1">{item.teachingAssignments.map((assignment:any)=><div key={assignment._id} className="text-xs"><strong>{assignment.teacherUserId?.name || "Teacher"}</strong> · {assignment.sectionId?.name || "Section"} · {assignment.academicSessionId?.name || "Session"}</div>)}</div> : <span>{item.teacherName || "Unassigned"}</span>}</td><td className="p-3"><button type="button" onClick={()=>void openAssignment(item)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-50">Assign teacher</button></td></tr>)}</tbody></table></TableScroll></div>}
    </div>
  );
}
