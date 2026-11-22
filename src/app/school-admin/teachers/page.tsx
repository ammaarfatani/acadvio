"use client";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { StaffAvatar } from "@/components/StudentAvatar";
import { confirmAction } from "@/components/ConfirmationHost";
import { Presence } from "@/components/Motion";
import { PageHeading } from "@/components/ProductUI";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Briefcase, Plus, Search, X, Eye, Edit } from "lucide-react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { Text, Select } from "@/components/WorkforceUI";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { TeacherHistoryModal } from "@/components/TeacherHistoryModal";

type ResponsibilityClass = { classId: string; sections: any[]; subjects: any[]; sectionIds: string[]; subjectIds: string[]; classTeacherSectionIds: string[]; sectionSearch: string; subjectSearch: string };
type ResponsibilityDraft = { id: string; academicSessionId: string; categoryIds: string[]; categorySearch: string; classSearch: string; classIds: string[]; allClasses: boolean; classRows: ResponsibilityClass[] };
const newResponsibility = (academicSessionId = ""): ResponsibilityDraft => ({ id: globalThis.crypto?.randomUUID?.() || `assignment-${Date.now()}-${Math.random().toString(36).slice(2)}`, academicSessionId, categoryIds: [], categorySearch: "", classSearch: "", classIds: [], allClasses: false, classRows: [] });
import { BulkImportModal } from "@/components/BulkImportModal";

export default function TeachersPage() {
  const [bulkOpen, setBulkOpen] = useState(false);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [employmentForm, setEmploymentForm] = useState({
    department: "",
    joiningDate: "",
    salary: "",
  });
  const [classes, setClasses] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState(""),
    [departmentFilter, setDepartmentFilter] = useState(""),
    [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [viewHistoryId, setViewHistoryId] = useState<string | null>(null);
  const [responsibilities, setResponsibilities] = useState<ResponsibilityDraft[]>([]);
  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
    qualification: "",
    employeeId: "",
    phone: "",
  });

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [teacherRes, classRes, sessionRes] = await Promise.all([
        schoolAdminApi.getTeachers(),
        schoolAdminApi.getClasses(),
        schoolAdminApi.getAcademicSessions(),
      ]);
      setTeachers(teacherRes?.data || []);
      try {
        setDepartments((await apiFetch("/workforce/departments")).data);
      } catch {}
      setClasses(classRes?.data || []);
      setSessions(sessionRes?.data || []);
      try { setCategories((await schoolAdminApi.getClassCategories({ status: "ACTIVE" }))?.data || []); } catch { setCategories([]); }
    } catch (e: any) {
      setError(e?.message || "Unable to load teachers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useRecordRefresh(load, ["school-admin", "workforce"]);
  useEffect(() => {
    void load();
  }, [load]);

  const reset = () => {
    setEditing(null);
    setEmploymentForm({ department: "", joiningDate: "", salary: "" });
    setForm({
      name: "",
      email: "",
      password: "",
      qualification: "",
      employeeId: "",
      phone: "",
    });
    setResponsibilities([]);
    setModalOpen(false);
  };

  const selectResponsibilityClasses = async (index: number, value: string[]) => {
    const group = responsibilities[index];
    const categoryClasses = group.categoryIds.length ? classes.filter(c => group.categoryIds.includes(String(c.classCategoryId?._id || c.classCategoryId || ""))) : classes;
    const classIds = value.includes("__ALL__") ? categoryClasses.map(c => String(c._id)) : value.filter(Boolean);
    const oldRows = new Map(group.classRows.map(row => [row.classId, row]));
    try {
      const rows = await Promise.all(classIds.map(async classId => {
        const old = oldRows.get(classId); if (old) return old;
        const [sectionRes, subjectRes] = await Promise.all([schoolAdminApi.getSections(classId), schoolAdminApi.getSubjects(classId)]);
      return { classId, sections: sectionRes?.data || [], subjects: subjectRes?.data || [], sectionIds: [], subjectIds: [], classTeacherSectionIds: [], sectionSearch: "", subjectSearch: "" };
      }));
      setResponsibilities(current => current.map((item, i) => i === index ? { ...item, classIds, allClasses: value.includes("__ALL__"), classRows: rows } : item));
      setError("");
    } catch (e: any) { setError(e?.message || "Could not load sections and subjects for the selected classes."); }
  };

  const editResponsibilityClass = (groupIndex: number, classId: string, key: "sectionIds" | "subjectIds" | "classTeacherSectionIds" | "sectionSearch" | "subjectSearch", values: string[] | string) => setResponsibilities(current => current.map((group, i) => i !== groupIndex ? group : { ...group, classRows: group.classRows.map(row => {
    if (row.classId !== classId) return row;
    if (key === "sectionIds" && Array.isArray(values)) return { ...row, sectionIds: values, classTeacherSectionIds: row.classTeacherSectionIds.filter(id => values.includes(id)) };
    if (key === "classTeacherSectionIds" && Array.isArray(values)) return { ...row, classTeacherSectionIds: [...new Set(values)].filter(id => row.sectionIds.includes(id)) };
    return { ...row, [key]: values };
  }) }));

  const openEdit = async (teacher: any) => {
    setEditing(teacher);
    setForm({
      name: teacher.name || "",
      email: teacher.email || "",
      password: "",
      qualification: teacher.profile?.qualification || "",
      employeeId: teacher.profile?.employeeId || "",
      phone: teacher.profile?.phone || "",
    });
    const groups = new Map<string, ResponsibilityDraft>();
    const getGroup = (sessionId: string, categoryId: string) => {
      const key = `${sessionId}:${categoryId}`;
      let group = groups.get(key);
      if (!group) { group = { ...newResponsibility(sessionId), categoryIds: categoryId ? [categoryId] : [], categorySearch: "", classSearch: "", classIds: [], allClasses: false, classRows: [] }; groups.set(key, group); }
      return group;
    };
    for (const a of (teacher.assignments || []).filter((item: any) => item.status === "ACTIVE" && item.academicSessionId?.isArchived !== true)) {
      const sessionId = String(a.academicSessionId?._id || a.academicSessionId || "");
      const classId = String(a.classId?._id || a.classId || "");
      const categoryId = String(a.classCategoryId?._id || a.classCategoryId || a.classId?.classCategoryId?._id || a.classId?.classCategoryId || "");
      const group = getGroup(sessionId, categoryId);
      if (!group.classIds.includes(classId)) group.classIds.push(classId);
      let row = group.classRows.find(item => item.classId === classId);
      if (!row) { row = { classId, sections: [], subjects: [], sectionIds: [], subjectIds: [], classTeacherSectionIds: [], sectionSearch: "", subjectSearch: "" }; group.classRows.push(row); }
      const sectionId = String(a.sectionId?._id || a.sectionId || "");
      const subjectId = String(a.subjectId?._id || a.subjectId || "");
      if (sectionId && !row.sectionIds.includes(sectionId)) row.sectionIds.push(sectionId);
      if (subjectId && !row.subjectIds.includes(subjectId)) row.subjectIds.push(subjectId);
    }
    for (const a of teacher.classAssignments || []) {
      const sessionId = String(a.academicSessionId?._id || a.academicSessionId || "");
      const classId = String(a.classId?._id || a.classId || "");
      const sectionId = String(a.sectionId?._id || a.sectionId || "");
      if (!sessionId || !classId || !sectionId) continue;
      const categoryId = String(a.classId?.classCategoryId?._id || a.classId?.classCategoryId || "");
      const group = getGroup(sessionId, categoryId);
      if (!group.classIds.includes(classId)) group.classIds.push(classId);
      let row = group.classRows.find(item => item.classId === classId);
      if (!row) { row = { classId, sections: [], subjects: [], sectionIds: [], subjectIds: [], classTeacherSectionIds: [], sectionSearch: "", subjectSearch: "" }; group.classRows.push(row); }
      if (!row.classTeacherSectionIds.includes(sectionId)) row.classTeacherSectionIds.push(sectionId);
      if (!row.sectionIds.includes(sectionId)) row.sectionIds.push(sectionId);
    }
    try {
      await Promise.all([...groups.values()].map(async group => {
        group.classRows = await Promise.all(group.classRows.map(async row => {
          const [sectionRes, subjectRes] = await Promise.all([schoolAdminApi.getSections(row.classId), schoolAdminApi.getSubjects(row.classId)]);
          return { ...row, sections: sectionRes?.data || [], subjects: subjectRes?.data || [] };
        }));
      }));
    } catch (e: any) { setError(e?.message || "Could not load saved teaching assignments. No teacher changes were made."); return; }
    setResponsibilities(groups.size ? [...groups.values()] : [newResponsibility(sessions.find((s: any) => s.isCurrent)?._id || "")]);
    setModalOpen(true);
  };

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    const cleanAssignments = responsibilities.flatMap(group => group.classRows.flatMap(row => row.classTeacherSectionIds.map(sectionId => ({ academicSessionId: group.academicSessionId, classId: row.classId, sectionId }))));
    const teachingAssignments = responsibilities.flatMap(group => group.classRows.flatMap(row => row.sectionIds.flatMap(sectionId => row.subjectIds.map(subjectId => {
      const categoryId = classes.find(c => String(c._id) === row.classId)?.classCategoryId;
      return { academicSessionId: group.academicSessionId, ...(categoryId ? { classCategoryId: String(categoryId._id || categoryId) } : {}), classId: row.classId, sectionId, subjectId };
    }))));
    const assignmentKeys = teachingAssignments.map(item => [item.academicSessionId, item.classId, item.sectionId, item.subjectId].join(":"));
    const uniqueClassAssignments = [...new Map(cleanAssignments.map(item => [[item.academicSessionId, item.classId, item.sectionId].join(":"), item])).values()];
    if (!teachingAssignments.length && !uniqueClassAssignments.length) {
      setError("Add at least one subject teaching assignment or class teacher responsibility before saving the teacher.");
      setSaving(false);
      return;
    }
    if (new Set(assignmentKeys).size !== assignmentKeys.length) {
      setError("The same class, section, and subject assignment appears more than once. Remove the duplicate before saving.");
      setSaving(false);
      return;
    }
    try {
      if (editing) {
        await schoolAdminApi.updateTeacher(editing._id, {
          name: form.name,
          qualification: form.qualification,
          employeeId: form.employeeId || undefined,
          phone: form.phone || undefined,
          classAssignments: uniqueClassAssignments,
          assignments: teachingAssignments,
        });
        setNotice("Teacher and assigned classes updated.");
      } else {
        await schoolAdminApi.createTeacher({
          ...form,
          ...(employmentForm.department
            ? {
                department: employmentForm.department,
                joiningDate: employmentForm.joiningDate || undefined,
                salary:
                  employmentForm.salary === ""
                    ? undefined
                    : Number(employmentForm.salary),
              }
            : {}),
          classAssignments: uniqueClassAssignments,
          assignments: teachingAssignments,
        });
        setNotice("Teacher account and assigned classes created.");
      }
      reset();
      await load();
    } catch (e: any) {
      setError(e?.message || "Unable to save teacher.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleStatus(teacher: any) {
    const nextStatus = teacher.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    if (
      !(await confirmAction(
        `${nextStatus === "INACTIVE" ? "Deactivate" : "Activate"} ${teacher.name}?`,
      ))
    )
      return;
    try {
      await schoolAdminApi.updateTeacher(teacher._id, { status: nextStatus });
      setNotice(`Teacher ${nextStatus.toLowerCase()}.`);
      await load();
    } catch (e: any) {
      setError(e?.message || "Unable to update teacher status.");
    }
  }

  const filtered = teachers.filter(
    (t) =>
      (!statusFilter || t.status === statusFilter) &&
      (!departmentFilter || t.employment?.department === departmentFilter) &&
      `${t.name} ${t.email} ${t.profile?.employeeId || ""}`
        .toLowerCase()
        .includes(search.toLowerCase()),
  );

  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-12 text-zinc-900 font-sans">
      <Presence show={Boolean(bulkOpen)} kind="modal">
        {bulkOpen && (
          <BulkImportModal
            entity="teachers"
            onClose={() => setBulkOpen(false)}
            onImported={load}
          />
        )}
      </Presence>
      <PageHeading
        eyebrow="School directory"
        title="Teachers & assigned classes"
        description="Teacher accounts, contact information and class responsibilities."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setBulkOpen(true)}
              className="rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-xs font-bold text-zinc-800"
            >
              Bulk Upload
            </button>
            <Link
              href="/school-admin/teachers/leave-requests"
              className="rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-xs font-bold text-zinc-800 hover:bg-zinc-50 shadow-xs"
            >
              Leave Requests
            </Link>
            <button
              onClick={() => {
                setEditing(null);
                setForm({
                  name: "",
                  email: "",
                  password: "",
                  qualification: "",
                  employeeId: "",
                  phone: "",
                });
                setEmploymentForm({ department: "", joiningDate: "", salary: "" });

                setResponsibilities([newResponsibility(sessions.find((s) => s.isCurrent)?._id || "")]);
                setError("");
                setModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-school-primary px-4 py-2.5 text-xs font-bold text-white shadow-xs hover:bg-school-primary-hover"
            >
              <Plus size={16} /> Add New Teacher
            </button>
          </div>
        }
      />

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800"
        >
          {notice}
        </p>
      )}

      <div className="ui-data-toolbar ui-teacher-filters rounded-2xl border border-zinc-200 bg-white p-4 shadow-xs">
        <label className="grid min-w-0 gap-1 text-xs font-semibold">Search teachers<div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" size={16} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search teachers"
            placeholder="Search name, email, or employee ID"
            className="w-full rounded-xl border border-zinc-200 bg-zinc-50 py-2 pl-9 pr-3 text-xs outline-none focus:border-school-primary"
          />
        </div></label>
        <label className="grid gap-1 text-xs font-semibold">
          Status
          <select
            className="rounded-lg border p-2"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All statuses</option>
            {["ACTIVE", "INACTIVE", "DEACTIVATED"].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-xs font-semibold">
          Department
          <select
            className="rounded-lg border p-2"
            value={departmentFilter}
            onChange={(e) => {
              setDepartmentFilter(e.target.value);
              setPage(1);
            }}
          >
            <option value="">All departments</option>
            {Array.from(
              new Set(
                teachers.map((t) => t.employment?.department).filter(Boolean),
              ),
            ).map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        </label>
        <span className="ui-teacher-count text-xs font-bold text-zinc-500">
          {filtered.length} Teachers Registered
        </span>
      </div>

      {loading ? (
        <p
          role="status"
          className="rounded-2xl border bg-white p-8 text-sm text-zinc-500 animate-pulse"
        >
          Loading teachers list…
        </p>
      ) : filtered.length ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered
            .slice(
              (Math.min(page, Math.max(1, Math.ceil(filtered.length / 18))) -
                1) *
                18,
              Math.min(page, Math.max(1, Math.ceil(filtered.length / 18))) * 18,
            )
            .map((teacher) => (
              <article
                key={teacher._id}
                className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-xs hover:border-zinc-300 transition-all flex flex-col justify-between"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="grid h-11 w-11 place-items-center rounded-xl bg-red-50 font-bold text-red-600 border border-red-100">
                        <StaffAvatar staff={teacher} size={44} />
                      </span>
                      <div>
                        <h2 className="font-bold text-zinc-950 text-sm">
                          {teacher.name}
                        </h2>
                        <p className="text-xs text-zinc-500 font-mono">
                          {teacher.email}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                        teacher.status === "ACTIVE"
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-zinc-100 text-zinc-600"
                      }`}
                    >
                      {teacher.status}
                    </span>
                  </div>

                  <div className="space-y-1 text-xs">
                    <p>
                      <span className="text-zinc-500 font-medium">
                        Department:
                      </span>{" "}
                      <strong>
                        {teacher.employment?.department || "Not configured"}
                      </strong>
                    </p>
                    <p>
                      <span className="text-zinc-500 font-medium">
                        Joining date:
                      </span>{" "}
                      <strong>
                        {teacher.employment?.joiningDate || "Not recorded"}
                      </strong>
                    </p>
                    <p>
                      <span className="text-zinc-500 font-medium">
                        Qualification:
                      </span>{" "}
                      <strong className="text-zinc-900">
                        {teacher.profile?.qualification || "Not provided"}
                      </strong>
                    </p>
                    <p>
                      <span className="text-zinc-500 font-medium">
                        Employee ID:
                      </span>{" "}
                      <strong className="text-zinc-900 font-mono">
                        {teacher.employeeId ||
                          teacher.profile?.employeeId ||
                          teacher.employment?.employeeId ||
                          "—"}
                      </strong>
                    </p>
                    <p>
                      <span className="text-zinc-500 font-medium">Phone:</span>{" "}
                      <strong className="text-zinc-900 font-mono">
                        {teacher.profile?.phone ||
                          teacher.employment?.phone ||
                          "—"}
                      </strong>
                    </p>
                  </div>

                  <div className="border-t border-zinc-100 pt-3 space-y-1.5">
                    <h3 className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                      Class Teacher Responsibilities
                    </h3>
                    {teacher.classAssignments?.length ? (
                      <ul className="space-y-1 text-xs">
                        {teacher.classAssignments.map((a: any) => (
                          <li
                            key={a._id}
                            className="flex flex-wrap justify-between gap-x-2 bg-zinc-50 p-2 rounded-lg text-zinc-800"
                          >
                            <span className="font-bold">
                              {a.classId?.name} · {a.sectionId?.name}
                            </span>
                            <span className="text-[10px] text-zinc-500 font-mono">
                              {a.academicSessionId?.name}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-zinc-400 italic">
                        No assigned classes yet.
                      </p>
                    )}
                    {teacher.assignments?.length > 0 && (
                      <details className="mt-3 rounded-lg border border-zinc-100 bg-zinc-50 p-3 text-xs text-zinc-600">
                        <summary className="cursor-pointer font-medium">
                          Subject duties:{" "}
                          {Array.from(
                            new Set(
                              teacher.assignments
                                .map((a: any) => a.subjectId?.name)
                                .filter(Boolean),
                            ),
                          ).join(", ")}{" "}
                          · {teacher.assignments.length} allocations
                        </summary>
                        <ul className="mt-3 max-h-40 space-y-2 overflow-y-auto">
                          {teacher.assignments.map((a: any) => (
                            <li key={a._id}>
                              {[
                                a.subjectId?.name,
                                a.classId?.name,
                                a.sectionId?.name,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>

                <div className="mt-5 border-t border-zinc-100 pt-3 flex items-center justify-between gap-2">
                  <button
                    onClick={() => setViewHistoryId(teacher._id)}
                    className="px-3 py-1.5 rounded-xl bg-zinc-950 hover:bg-zinc-800 text-white text-xs font-bold transition-colors flex items-center gap-1"
                  >
                    <Eye className="w-3.5 h-3.5" /> Full History
                  </button>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => openEdit(teacher)}
                      className="rounded-xl border border-zinc-200 px-3 py-1.5 text-xs font-bold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1"
                    >
                      <Edit className="w-3.5 h-3.5" /> Edit
                    </button>
                    <button
                      onClick={() => void toggleStatus(teacher)}
                      className="rounded-xl border border-zinc-200 px-2.5 py-1.5 text-xs font-bold text-zinc-600 hover:bg-zinc-50"
                    >
                      {teacher.status === "ACTIVE" ? "Deactivate" : "Activate"}
                    </button>
                  </div>
                </div>
              </article>
            ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-12 text-center">
          <Briefcase className="mx-auto text-zinc-400 w-8 h-8" />
          <h2 className="mt-3 font-bold text-zinc-900">No teachers found</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Add a teacher account, then connect it to subjects and classes.
          </p>
        </div>
      )}

      {/* EDIT MODAL */}
      {filtered.length > 18 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          <button
            disabled={page <= 1}
            onClick={() => setPage(Math.max(1, page - 1))}
            className="rounded-lg border px-3 py-2"
          >
            Previous
          </button>
          <span>
            Page {Math.min(page, Math.ceil(filtered.length / 18))} of{" "}
            {Math.ceil(filtered.length / 18)}
          </span>
          <button
            disabled={page >= Math.ceil(filtered.length / 18)}
            onClick={() => setPage(page + 1)}
            className="rounded-lg border px-3 py-2"
          >
            Next
          </button>
        </div>
      )}
      <Presence show={Boolean(modalOpen)} kind="modal">
        {modalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-zinc-950/50 p-3 sm:p-6">
            <form
              onSubmit={save}
              className="my-auto max-h-[95vh] w-full max-w-5xl space-y-5 overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl sm:p-7"
            >
              <div className="flex items-start justify-between">
                <div>
                  <h2 className="text-xl font-black">
                    {editing ? "Edit Teacher Account" : "Add New Teacher"}
                  </h2>
                  <p className="mt-1 text-xs text-zinc-500">
                    Account credentials, contact information and assigned
                    classes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={reset}
                  aria-label="Close teacher form"
                >
                  <X size={20} />
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <label className="grid gap-1 font-semibold text-zinc-700">
                  Full Name *
                  <input
                    required
                    placeholder="Enter full name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium"
                  />
                </label>
                <label className="grid gap-1 font-semibold text-zinc-700">
                  Work Email *
                  <input
                    required
                    type="email"
                    disabled={Boolean(editing)}
                    placeholder="Enter work email address"
                    value={form.email}
                    onChange={(e) =>
                      setForm({ ...form, email: e.target.value })
                    }
                    className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-mono disabled:bg-zinc-100"
                  />
                </label>
                {!editing && (
                  <label className="grid gap-1 font-semibold text-zinc-700">
                    Temporary Password *
                    <input
                      required
                      minLength={8}
                      type="password"
                      placeholder="Create a password (at least 8 characters)"
                      value={form.password}
                      onChange={(e) =>
                        setForm({ ...form, password: e.target.value })
                      }
                      className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-mono"
                    />
                  </label>
                )}
                <label className="grid gap-1 font-semibold text-zinc-700">
                  Qualification
                  <input
                    value={form.qualification}
                    onChange={(e) =>
                      setForm({ ...form, qualification: e.target.value })
                    }
                    placeholder="e.g. M.Sc Mathematics, B.Ed"
                    className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-medium"
                  />
                </label>
                <label className="grid gap-1 font-semibold text-zinc-700">
                  Employee ID
                  <p className="rounded-lg border bg-zinc-50 px-3 py-2 text-xs">
                    {form.employeeId || "Assigned automatically after creation"}
                  </p>
                </label>
                <label className="grid gap-1 font-semibold text-zinc-700">
                  Phone Number
                  <input
                    value={form.phone}
                    onChange={(e) =>
                      setForm({ ...form, phone: e.target.value })
                    }
                    placeholder="+92 300 1234567"
                    className="rounded-lg border border-zinc-200 px-3 py-2 text-xs font-mono"
                  />
                </label>
              </div>

              {!editing && (
                <section className="grid gap-3 rounded-xl border bg-zinc-50 p-4 sm:grid-cols-3">
                  <Select
                    label="Department"
                    value={employmentForm.department}
                    required={departments.length > 0}
                    options={departments.map((d) => d.name)}
                    onChange={(department: string) =>
                      setEmploymentForm({ ...employmentForm, department })
                    }
                  />
                  <Text
                    label="Joining date"
                    required={!!employmentForm.department}
                    type="date"
                    value={employmentForm.joiningDate}
                    onChange={(joiningDate: string) =>
                      setEmploymentForm({ ...employmentForm, joiningDate })
                    }
                  />
                  <Text
                    label="Monthly salary (PKR, optional)"
                    required={false}
                    type="number"
                    min="0"
                    placeholder="Enter monthly salary"
                    value={employmentForm.salary}
                    onChange={(salary: string) =>
                      setEmploymentForm({ ...employmentForm, salary })
                    }
                  />
                  {!departments.length && (
                    <p className="text-xs text-zinc-500 sm:col-span-3">
                      Set up departments in Staff & roles to include employment
                      details here.
                    </p>
                  )}
                </section>
              )}
              <section className="space-y-3 rounded-xl border border-red-100 bg-red-50/30 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-bold text-xs uppercase tracking-wider text-zinc-800">Teaching Responsibilities</h3>
                    <p className="mt-1 text-[11px] text-zinc-600">Choose existing school categories, classes, sections, and only subjects mapped to each class. “All Categories” and “All Classes” resolve to the current eligible classes and are saved as a snapshot; future categories and classes are not added automatically.</p>
                  </div>
                  <button type="button" onClick={() => setResponsibilities(rows => [...rows, newResponsibility(sessions.find(s => s.isCurrent)?._id || "")])} className="rounded-lg bg-school-primary px-3 py-2 text-xs font-bold text-white">+ Add Another Teaching Assignment</button>
                </div>
                {!categories.length && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">No active class categories are configured. You can still assign classes under All Categories.</p>}
                {responsibilities.map((group, index) => {
                  const eligible = group.categoryIds.length ? classes.filter(c => group.categoryIds.includes(String(c.classCategoryId?._id || c.classCategoryId || ""))) : classes;
                  return <div key={group.id} className="space-y-3 rounded-xl border border-zinc-200 bg-white p-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="grid gap-1 text-xs font-semibold">Academic session<select required value={group.academicSessionId} onChange={e => setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, academicSessionId: e.target.value } : item))} className="rounded-lg border px-3 py-2"><option value="">Select session</option>{sessions.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}</select></label>
                      <div className="grid gap-2 text-xs font-semibold"><label htmlFor={`category-search-${group.id}`}>Teaching categories</label><div className="flex flex-wrap gap-1.5">{group.categoryIds.map(categoryId => categories.find(c => String(c._id) === categoryId)).filter(Boolean).map((category: any) => <span key={category._id} className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs text-red-800">{category.name}<button type="button" aria-label={`Remove ${category.name}`} onClick={() => { const categoryIds = group.categoryIds.filter(id => id !== String(category._id)); const nextEligible = classes.filter(c => !categoryIds.length || categoryIds.includes(String(c.classCategoryId?._id || c.classCategoryId || ""))); const classIds = group.classIds.filter(id => nextEligible.some(c => String(c._id) === id)); setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, categoryIds, classIds, classRows: item.classRows.filter(row => classIds.includes(row.classId)), allClasses: false } : item)); }} className="font-bold">×</button></span>)}</div><input id={`category-search-${group.id}`} type="search" value={group.categorySearch} onChange={e => setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, categorySearch: e.target.value } : item))} placeholder="Search categories" className="rounded-lg border px-3 py-2 font-normal"/><div className="flex flex-wrap gap-2">{categories.filter(c => c.name.toLowerCase().includes(group.categorySearch.toLowerCase()) && !group.categoryIds.includes(String(c._id))).map(c => <label key={c._id} className="inline-flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 font-normal"><input type="checkbox" checked={false} onChange={() => setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, categoryIds: [...item.categoryIds, String(c._id)] } : item))}/>{c.name}</label>)}</div><button type="button" onClick={() => setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, categoryIds: [], categorySearch: "", classIds: [], classRows: [], allClasses: false } : item))} className="justify-self-start text-[11px] font-semibold text-zinc-500">All Categories · clear category filters</button></div>
                    </div>
                    <div className="grid gap-2 text-xs font-semibold"><div className="flex items-center justify-between"><span>Assigned classes</span><button type="button" onClick={() => void selectResponsibilityClasses(index, ["__ALL__"])} className="text-red-700">All Classes in scope</button></div><div className="flex flex-wrap gap-1.5">{group.classRows.map(row => <span key={row.classId} className="inline-flex items-center gap-1 rounded-full border border-red-200 bg-red-50 px-2.5 py-1 text-xs text-red-800">{classes.find(c => String(c._id) === row.classId)?.name || "Class"}<button type="button" aria-label="Remove class" onClick={() => void selectResponsibilityClasses(index, group.classIds.filter(id => id !== row.classId))} className="font-bold">×</button></span>)}</div><input type="search" aria-label="Search available classes" value={group.classSearch} onChange={e => setResponsibilities(rows => rows.map((item, i) => i === index ? { ...item, classSearch: e.target.value } : item))} placeholder="Search available classes" className="rounded-lg border px-3 py-2 font-normal"/><div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">{eligible.filter(c => c.name.toLowerCase().includes(group.classSearch.toLowerCase())).map(c => { const id = String(c._id); const checked = group.classIds.includes(id); return <label key={id} className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 font-normal hover:bg-zinc-50"><input type="checkbox" checked={checked} onChange={() => void selectResponsibilityClasses(index, checked ? group.classIds.filter(value => value !== id) : [...group.classIds, id])}/><span>{c.name}</span></label>; })}{!eligible.length && <span className="p-2 font-normal text-zinc-500">No classes are available in this category.</span>}</div></div>
                    {group.classRows.map(row => <div key={row.classId} className="grid gap-4 rounded-lg bg-zinc-50 p-3 sm:grid-cols-2 xl:grid-cols-3">
                      <p className="self-start text-xs font-bold">{classes.find(c => String(c._id) === row.classId)?.name || "Class"}</p>
                      <div className="grid content-start gap-2 text-xs font-semibold">
                        <div className="flex justify-between"><span>Sections</span><span className="flex gap-2 font-normal"><button type="button" onClick={() => editResponsibilityClass(index, row.classId, "sectionIds", row.sections.map(s => String(s._id)))} className="text-red-700">Select all</button><button type="button" onClick={() => editResponsibilityClass(index, row.classId, "sectionIds", [])} className="text-zinc-500">Clear</button></span></div>
                        <input type="search" aria-label={`Search sections for ${classes.find(c => String(c._id) === row.classId)?.name || "class"}`} value={row.sectionSearch} onChange={e => editResponsibilityClass(index, row.classId, "sectionSearch", e.target.value)} placeholder="Search sections" className="rounded-lg border bg-white px-2 py-2 font-normal" />
                        <div className="flex flex-wrap gap-2">{row.sections.filter(s => s.name.toLowerCase().includes(row.sectionSearch.toLowerCase())).map(s => {
                          const selected = row.sectionIds.includes(String(s._id));
                          return <div key={s._id} className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-2 ${selected ? "border-red-200 bg-red-50" : "bg-white"}`}>
                            <label className="inline-flex cursor-pointer items-center gap-2 font-normal"><input type="checkbox" checked={selected} onChange={() => editResponsibilityClass(index, row.classId, "sectionIds", selected ? row.sectionIds.filter(id => id !== String(s._id)) : [...row.sectionIds, String(s._id)])} />{s.name}</label>
                            {selected && <label className="inline-flex items-center gap-1 border-l pl-2 text-[10px] font-normal text-zinc-600"><input aria-label={`Class teacher for ${s.name}`} type="checkbox" checked={row.classTeacherSectionIds.includes(String(s._id))} onChange={e => editResponsibilityClass(index, row.classId, "classTeacherSectionIds", e.target.checked ? [...row.classTeacherSectionIds, String(s._id)] : row.classTeacherSectionIds.filter(id => id !== String(s._id)))} />Class teacher</label>}
                          </div>;
                        })}</div>
                        {!row.sections.length && <span className="font-normal text-zinc-500">No sections configured.</span>}
                        <span className="font-normal text-[10px] text-zinc-500">Select one or more sections. Mark “Class teacher” on selected sections where applicable.</span>
                      </div>
                      <div className="grid content-start gap-2 text-xs font-semibold"><div className="flex justify-between"><span>Teaching subjects</span><span className="flex gap-2 font-normal"><button type="button" onClick={() => editResponsibilityClass(index, row.classId, "subjectIds", row.subjects.map(s => String(s._id)))} className="text-red-700">All Subjects</button><button type="button" onClick={() => editResponsibilityClass(index, row.classId, "subjectIds", [])} className="text-zinc-500">Clear</button></span></div><div className="flex flex-wrap gap-1">{row.subjectIds.map(id => row.subjects.find(s => String(s._id) === id)).filter(Boolean).map((subject: any) => <span key={subject._id} className="rounded-full bg-red-50 px-2 py-1 text-[10px] text-red-800">{subject.name}</span>)}</div><input type="search" aria-label={`Search subjects for ${classes.find(c => String(c._id) === row.classId)?.name || "class"}`} value={row.subjectSearch} onChange={e => editResponsibilityClass(index, row.classId, "subjectSearch", e.target.value)} placeholder="Search mapped subjects" className="rounded-lg border bg-white px-2 py-2 font-normal"/><div className="grid max-h-36 gap-1 overflow-y-auto rounded-lg border bg-white p-2">{row.subjects.filter(s => s.name.toLowerCase().includes(row.subjectSearch.toLowerCase())).map(s => <label key={s._id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 font-normal hover:bg-zinc-50"><input type="checkbox" checked={row.subjectIds.includes(String(s._id))} onChange={() => editResponsibilityClass(index, row.classId, "subjectIds", row.subjectIds.includes(String(s._id)) ? row.subjectIds.filter(id => id !== String(s._id)) : [...row.subjectIds, String(s._id)])}/>{s.name}</label>)}</div>{!row.subjects.length && <span className="font-normal text-zinc-500">No subjects mapped to this class.</span>}</div>
                    </div>)}
                    {group.classRows.length > 0 && <p className="text-[11px] text-zinc-500">Scope: {group.categoryIds.length ? group.categoryIds.map(id => categories.find(c => String(c._id) === id)?.name).filter(Boolean).join(", ") : "All Categories"} · {group.classRows.length} selected class(es). Each class keeps its own section and subject mappings.</p>}
                    <div className="flex justify-end"><button type="button" onClick={() => setResponsibilities(rows => rows.filter((_, i) => i !== index))} className="rounded-lg border px-3 py-1.5 text-xs font-semibold text-red-700">Remove assignment group</button></div>
                  </div>;
                })}
                {!responsibilities.length && <p className="rounded-lg border border-dashed p-4 text-center text-xs text-zinc-500">No teaching assignments yet. Add a group to assign subjects and classes.</p>}
              </section>
              <div className="flex justify-end gap-2 border-t border-zinc-100 pt-4">
                <button
                  type="button"
                  onClick={reset}
                  className="rounded-xl border border-zinc-200 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  disabled={saving}
                  className="rounded-xl bg-school-primary px-5 py-2 text-xs font-bold text-white hover:bg-school-primary-hover disabled:opacity-50 shadow-xs"
                >
                  {saving
                    ? "Saving…"
                    : editing
                      ? "Save Changes"
                      : "Create Teacher Account"}
                </button>
              </div>
            </form>
          </div>
        )}
      </Presence>

      {/* TEACHER HISTORY MODAL */}
      <Presence show={Boolean(viewHistoryId)} kind="modal">
        {viewHistoryId && (
          <TeacherHistoryModal
            teacherId={viewHistoryId}
            isOpen={!!viewHistoryId}
            onClose={() => setViewHistoryId(null)}
          />
        )}
      </Presence>
    </div>
  );
}
