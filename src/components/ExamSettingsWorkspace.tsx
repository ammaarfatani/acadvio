"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

const input = "mt-1 w-full rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm focus:border-red-600 focus:outline-none focus:ring-1 focus:ring-red-600";
const button = "inline-flex min-h-10 items-center justify-center rounded-md border border-zinc-300 px-4 py-2 text-sm font-semibold disabled:opacity-50";
const sections = ["Examination Structure", "Marksheet Configuration", "Result Calculation", "Grading & Passing Rules", "Marksheet Fields & Preview"];

export default function ExamSettingsWorkspace() {
  const { user } = useAuth();
  const schoolAdmin = user?.userType === "SCHOOL_ADMIN";
  const schedulePath = schoolAdmin ? "/school-admin/examinations/exams" : "/exam-staff/exams";
  const templatePath = schoolAdmin ? "/school-admin/settings/document-templates" : "/exam-staff/documents";
  const [active, setActive] = useState(0);
  const [sessions, setSessions] = useState<any[]>([]), [classes, setClasses] = useState<any[]>([]), [exams, setExams] = useState<any[]>([]);
  const [definitions, setDefinitions] = useState<any[]>([]);
  const [definitionForm, setDefinitionForm] = useState({ name: "", shortName: "", type: "", defaultMaxMarks: "" });
  const [sessionId, setSessionId] = useState(""), [classId, setClassId] = useState("");
  const [policy, setPolicy] = useState<any>(null), [method, setMethod] = useState("CUMULATIVE"), [absence, setAbsence] = useState("ZERO_FAIL");
  const [passingMode, setPassingMode] = useState("SUBJECTS"), [passingPercentage, setPassingPercentage] = useState(33), [components, setComponents] = useState<Record<string, number>>({});
  const [rules, setRules] = useState<any[]>([]), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  const canManage = !!user?.permissions?.includes("exams.manage");
  const scopedExams = useMemo(() => exams.filter((exam) => String(exam.academicSessionId) === sessionId && exam.classes?.some((item: string) => String(item) === classId || item === classes.find((cls) => cls._id === classId)?.name)), [exams, sessionId, classId, classes]);
  const orderedExams = [...Object.keys(components).map((id) => scopedExams.find((exam) => exam._id === id)).filter(Boolean), ...scopedExams.filter((exam) => !(exam._id in components))] as any[];

  useEffect(() => {
    let current = true;
    Promise.all([apiFetch("/exams/sessions"), apiFetch("/exams/classes"), apiFetch("/exams/schedules"), apiFetch("/exams/grading-scale")]).then(([s, c, e, g]) => {
      if (!current) return;
      setSessions(s.data); setClasses(c.data); setExams(e.data); setRules(g.data?.rules || []);
      setSessionId(s.data.find((item: any) => item.isCurrent)?._id || s.data[0]?._id || "");
      setClassId(c.data[0]?._id || "");
    }).catch((cause: any) => { if (current) setError(cause.message || "Could not load examination settings."); });
    return () => { current = false; };
  }, []);

  useEffect(() => {
    if (!sessionId || !classId) return;
    let current = true;
    apiFetch(`/exams/assessment-policy?academicSessionId=${sessionId}&classId=${classId}`).then(({ data }) => {
      if (!current) return;
      setPolicy(data); setMethod(data?.method || "CUMULATIVE"); setAbsence(data?.absence || "ZERO_FAIL");
      setPassingMode(data?.passingMode || "SUBJECTS"); setPassingPercentage(data?.passingPercentage ?? 33);
      setComponents(Object.fromEntries((data?.components || []).map((item: any) => [String(item.examId), item.weight || 0])));
    }).catch((cause: any) => { if (current) setError(cause.message || "Could not load the class assessment configuration."); });
    return () => { current = false; };
  }, [sessionId, classId]);

  useEffect(() => {
    if (!sessionId) { setDefinitions([]); return; }
    let current = true;
    apiFetch(`/exams/definitions?academicSessionId=${sessionId}`).then(({ data }) => { if (current) setDefinitions(data); }).catch((cause: any) => { if (current) setError(cause.message || "Could not load this session's examination structure."); });
    return () => { current = false; };
  }, [sessionId]);

  const createDefinition = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canManage || !sessionId || !definitionForm.name.trim() || !definitionForm.shortName.trim()) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await apiFetch("/exams/definitions", { method: "POST", body: JSON.stringify({ academicSessionId: sessionId, name: definitionForm.name.trim(), shortName: definitionForm.shortName.trim(), type: definitionForm.type.trim() || undefined, defaultMaxMarks: definitionForm.defaultMaxMarks ? Number(definitionForm.defaultMaxMarks) : undefined, displayOrder: definitions.length }) });
      setDefinitions((current) => [...current, response.data].sort((a, b) => a.displayOrder - b.displayOrder));
      setDefinitionForm({ name: "", shortName: "", type: "", defaultMaxMarks: "" });
      setNotice("Examination added to this session's structure.");
    } catch (cause: any) { setError(cause.message || "The examination could not be added."); }
    finally { setBusy(false); }
  };
  const setDefinitionActive = async (definition: any) => {
    setBusy(true); setError("");
    try { const response = await apiFetch(`/exams/definitions/${definition._id}`, { method: "PATCH", body: JSON.stringify({ status: definition.status === "ACTIVE" ? "INACTIVE" : "ACTIVE" }) }); setDefinitions((current) => current.map((item) => item._id === definition._id ? response.data : item)); }
    catch (cause: any) { setError(cause.message || "Examination status could not be changed."); }
    finally { setBusy(false); }
  };

  const reorder = (id: string, delta: -1 | 1) => {
    const order = Object.keys(components), from = order.indexOf(id), to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    setComponents(Object.fromEntries(order.map((key) => [key, components[key]])));
  };
  const savePolicy = async () => {
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await apiFetch("/exams/assessment-policy", { method: "PUT", body: JSON.stringify({ academicSessionId: sessionId, classId, method, absence, passingMode, passingPercentage, revision: policy?.revision || 0, components: orderedExams.filter((exam) => exam && exam._id in components).map((exam) => ({ examId: exam._id, ...(method === "WEIGHTED" ? { weight: components[exam._id] } : {}) })) }) });
      setPolicy(result.data); setNotice("Assessment and marksheet settings saved for this class and session.");
    } catch (cause: any) { setError(cause.message || "Settings could not be saved."); }
    finally { setBusy(false); }
  };
  const saveRules = async () => {
    setBusy(true); setError(""); setNotice("");
    try { const result = await apiFetch("/exams/grading-scale", { method: "PUT", body: JSON.stringify({ rules }) }); setRules(result.data.rules || rules); setNotice("School grading rules saved."); }
    catch (cause: any) { setError(cause.message || "Grading rules could not be saved."); }
    finally { setBusy(false); }
  };

  return <main className="mx-auto min-w-0 max-w-6xl space-y-5 pb-12">
    <header className="rounded-xl border border-zinc-200 bg-white p-5 sm:p-7"><p className="text-xs font-bold uppercase tracking-widest text-red-700">Examination Department</p><h1 className="mt-2 text-2xl font-bold tracking-tight text-zinc-950">Exam Settings</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-zinc-600">Configure the examinations and result rules used by this school. Settings are scoped to an academic session and class; exam periods and marks remain in the existing schedule and results records.</p></header>
    {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{notice && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <nav aria-label="Exam settings sections" className="flex gap-2 overflow-x-auto rounded-lg border bg-zinc-50 p-2">{sections.map((section, index) => <button key={section} type="button" aria-current={active === index ? "page" : undefined} onClick={() => setActive(index)} className={`shrink-0 rounded-md px-3 py-2 text-sm font-semibold ${active === index ? "bg-white text-red-700 shadow-sm" : "text-zinc-600 hover:bg-white"}`}>{section}</button>)}</nav>
    {(active === 1 || active === 2) && <section className="grid gap-3 rounded-lg border bg-white p-4 sm:grid-cols-2"><label className="text-sm font-medium">Academic session<select className={input} value={sessionId} onChange={(event) => setSessionId(event.target.value)}>{sessions.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label><label className="text-sm font-medium">Class<select className={input} value={classId} onChange={(event) => setClassId(event.target.value)}>{classes.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label></section>}
    {active === 0 && <section className="space-y-5 rounded-lg border bg-white p-4 sm:p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h2 className="font-semibold">Examination structure</h2><p className="mt-1 text-sm text-zinc-600">Define the examination names used in this academic session. Existing periods, marks, and schedules remain in their current records.</p></div><Link className="inline-flex min-h-10 items-center justify-center rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white" href={schedulePath}>Open examination periods</Link></div><label className="block max-w-sm text-sm font-medium">Academic session<select className={input} value={sessionId} onChange={(event) => setSessionId(event.target.value)}>{sessions.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label>{canManage && <form onSubmit={(event) => void createDefinition(event)} className="grid gap-3 rounded-md bg-zinc-50 p-3 sm:grid-cols-2 lg:grid-cols-5"><label className="text-sm">Examination name<input className={input} maxLength={100} required value={definitionForm.name} onChange={(event) => setDefinitionForm({ ...definitionForm, name: event.target.value })} placeholder="e.g. First Term"/></label><label className="text-sm">Short name<input className={input} maxLength={30} required value={definitionForm.shortName} onChange={(event) => setDefinitionForm({ ...definitionForm, shortName: event.target.value })} placeholder="e.g. T1"/></label><label className="text-sm">Type (optional)<input className={input} maxLength={60} value={definitionForm.type} onChange={(event) => setDefinitionForm({ ...definitionForm, type: event.target.value })} placeholder="Term, Assessment…"/></label><label className="text-sm">Default maximum marks<input className={input} type="number" min="1" max="10000" value={definitionForm.defaultMaxMarks} onChange={(event) => setDefinitionForm({ ...definitionForm, defaultMaxMarks: event.target.value })}/></label><button disabled={busy || !sessionId} className="mt-auto min-h-10 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Add examination"}</button></form>}<div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-zinc-500"><th className="p-2">Order</th><th className="p-2">Examination</th><th className="p-2">Short name</th><th className="p-2">Type</th><th className="p-2">Status</th></tr></thead><tbody>{definitions.map((definition,index) => <tr key={definition._id} className="border-b last:border-0"><td className="p-2">{index + 1}</td><td className="p-2 font-medium">{definition.name}</td><td className="p-2">{definition.shortName}</td><td className="p-2">{definition.type || "—"}</td><td className="p-2">{definition.status}{canManage && <button type="button" disabled={busy} onClick={() => void setDefinitionActive(definition)} className="ml-3 text-xs font-semibold text-red-700">{definition.status === "ACTIVE" ? "Deactivate" : "Activate"}</button>}</td></tr>)}</tbody></table></div>{!definitions.length && <p className="rounded bg-zinc-50 p-4 text-sm text-zinc-600">No examinations have been configured for this academic session.</p>}<h3 className="pt-2 font-semibold">Scheduled examination periods</h3><div className="overflow-x-auto"><table className="w-full min-w-[560px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-zinc-500"><th className="p-2">Examination</th><th className="p-2">Dates</th><th className="p-2">Status</th></tr></thead><tbody>{exams.filter((exam) => String(exam.academicSessionId) === sessionId).map((exam) => <tr key={exam._id} className="border-b last:border-0"><td className="p-2">{exam.title}</td><td className="p-2">{String(exam.startDate).slice(0,10)} – {String(exam.endDate).slice(0,10)}</td><td className="p-2">{exam.status}</td></tr>)}</tbody></table></div></section>}
    {active === 1 && <section className="space-y-4 rounded-lg border bg-white p-4 sm:p-5"><div><h2 className="font-semibold">Class marksheet configuration</h2><p className="mt-1 text-sm text-zinc-600">Select and order the examinations included in the annual marksheet. These saved settings feed the existing student, bulk, PDF, and Parent Portal marksheets.</p></div>{!canManage && <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">You can view settings. Saving requires examination management permission.</p>}<div className="space-y-2">{orderedExams.map((exam) => <div key={exam._id} className="flex flex-wrap items-center gap-3 rounded-md border p-3"><label className="flex min-w-0 flex-1 items-center gap-3 text-sm"><input type="checkbox" disabled={!canManage || busy} checked={exam._id in components} onChange={(event) => { const next = { ...components }; if (event.target.checked) next[exam._id] = 0; else delete next[exam._id]; setComponents(next); }}/><span className="min-w-0"><span className="block font-medium">{exam.title}</span><span className="text-xs text-zinc-500">{new Date(exam.startDate).toLocaleDateString()}</span></span></label>{exam._id in components && method === "WEIGHTED" && <label className="text-xs">Weight %<input className="ml-2 w-24 rounded border p-2 text-sm" disabled={!canManage || busy} type="number" min="0.01" max="100" step="0.01" value={components[exam._id]} onChange={(event) => setComponents({ ...components, [exam._id]: Number(event.target.value) })}/></label>}{exam._id in components && <div className="flex gap-1"><button type="button" disabled={!canManage || Object.keys(components).indexOf(exam._id) === 0} className={button} onClick={() => reorder(exam._id,-1)}>↑</button><button type="button" disabled={!canManage || Object.keys(components).indexOf(exam._id) === Object.keys(components).length-1} className={button} onClick={() => reorder(exam._id,1)}>↓</button></div>}</div>)}</div>{!scopedExams.length && <p className="rounded bg-zinc-50 p-4 text-sm text-zinc-600">No scheduled examination periods are assigned to this class and session.</p>}<div className="rounded-md bg-zinc-50 p-4 text-sm"><strong>Marksheet columns preview</strong><div className="mt-2 flex flex-wrap gap-2">{Object.keys(components).map((id) => scopedExams.find((exam) => exam._id === id)?.title).filter(Boolean).map((title) => <span key={title} className="rounded-full border bg-white px-3 py-1">{title}</span>)}<span className="rounded-full border bg-white px-3 py-1">{method === "WEIGHTED" || method === "AVERAGE" ? "Overall percentage" : "Combined marks"}</span></div></div><button type="button" disabled={!canManage || busy || !sessionId || !classId || !Object.keys(components).length} className="min-h-10 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void savePolicy()}>{busy ? "Saving…" : "Save Settings"}</button></section>}
    {active === 2 && <section className="space-y-4 rounded-lg border bg-white p-4 sm:p-5"><h2 className="font-semibold">Result calculation</h2><label className="block max-w-xl text-sm font-medium">Calculation method<select className={input} disabled={!canManage} value={method} onChange={(event) => setMethod(event.target.value)}><option value="CUMULATIVE">Direct marks aggregation</option><option value="WEIGHTED">Weighted examination percentages</option><option value="AVERAGE">Equal average of examination percentages</option><option value="FINAL_ONLY">One selected examination</option></select></label><div className="rounded-md bg-zinc-50 p-4 text-sm leading-6 text-zinc-700">{method === "CUMULATIVE" ? "Adds obtained marks and maximum marks across the selected examinations, then calculates one combined percentage." : method === "WEIGHTED" ? `Normalizes each examination by its own maximum marks before applying weights. Selected total: ${Object.values(components).reduce((sum,value) => sum+value,0)}%. The weights must total 100%.` : method === "AVERAGE" ? "Calculates each selected examination’s percentage against its own maximum marks, then gives each examination equal weight." : "Uses the single examination selected in the marksheet configuration."}</div><label className="block max-w-xl text-sm font-medium">Recorded absence<select className={input} disabled={!canManage} value={absence} onChange={(event) => setAbsence(event.target.value)}><option value="ZERO_FAIL">Count as zero and fail</option><option value="INCOMPLETE">Require review; result remains incomplete</option></select></label><label className="block max-w-xl text-sm font-medium">Passing rule<select className={input} disabled={!canManage} value={passingMode} onChange={(event) => setPassingMode(event.target.value)}><option value="OVERALL">Overall percentage only</option><option value="SUBJECTS">Pass every subject</option><option value="BOTH">Overall percentage and every subject</option></select></label>{(passingMode === "OVERALL" || passingMode === "BOTH") && <label className="block max-w-xl text-sm font-medium">Overall passing percentage<input className={input} disabled={!canManage} type="number" min="0" max="100" step="0.01" value={passingPercentage} onChange={(event) => setPassingPercentage(Number(event.target.value))}/></label>}<button type="button" disabled={!canManage || busy || !Object.keys(components).length} className="min-h-10 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void savePolicy()}>{busy ? "Saving…" : "Save Settings"}</button></section>}
    {active === 3 && <section className="space-y-4 rounded-lg border bg-white p-4 sm:p-5"><div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h2 className="font-semibold">School grading scale</h2><p className="mt-1 text-sm text-zinc-600">Grade bands are used by result processing and marksheet generation.</p></div><div className="flex gap-2"><button type="button" disabled={!canManage} className={button} onClick={() => setRules([...rules,{grade:"",minPercentage:0,maxPercentage:0,gradePoint:0,remarks:""}])}>Add grade</button><button type="button" disabled={!canManage || busy} className="min-h-10 rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void saveRules()}>{busy ? "Saving…" : "Save grading scale"}</button></div></div><div className="space-y-2">{rules.map((rule,index) => <div key={`${index}-${rule.grade}`} className="grid gap-2 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-5"><label className="text-xs">Grade<input className={input} disabled={!canManage} value={rule.grade} onChange={(e) => setRules(rules.map((item,i)=>i===index?{...item,grade:e.target.value}:item))}/></label><label className="text-xs">Minimum %<input className={input} disabled={!canManage} type="number" min="0" max="100" value={rule.minPercentage} onChange={(e)=>setRules(rules.map((item,i)=>i===index?{...item,minPercentage:Number(e.target.value)}:item))}/></label><label className="text-xs">Maximum %<input className={input} disabled={!canManage} type="number" min="0" max="100" value={rule.maxPercentage} onChange={(e)=>setRules(rules.map((item,i)=>i===index?{...item,maxPercentage:Number(e.target.value)}:item))}/></label><label className="text-xs">Grade point<input className={input} disabled={!canManage} type="number" min="0" value={rule.gradePoint||0} onChange={(e)=>setRules(rules.map((item,i)=>i===index?{...item,gradePoint:Number(e.target.value)}:item))}/></label><label className="text-xs">Remarks<input className={input} disabled={!canManage} value={rule.remarks||""} onChange={(e)=>setRules(rules.map((item,i)=>i===index?{...item,remarks:e.target.value}:item))}/></label></div>)}</div></section>}
    {active === 4 && <section className="space-y-4 rounded-lg border bg-white p-4 sm:p-5"><h2 className="font-semibold">Marksheet fields and visual preview</h2><p className="text-sm leading-6 text-zinc-600">The generated marksheet uses the selected examination columns and existing document renderer. School branding, photo visibility, page layout, signatures, and pre-printed stationery positions remain managed by the current Document Templates page.</p><div className="flex flex-wrap gap-2"><Link className={button} href={templatePath}>Open Marksheet Document Settings</Link><Link className={button} href={schoolAdmin ? "/school-admin/examinations/marksheets" : "/exam-staff/marksheets"}>Open Marksheet Preview</Link></div><div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Per-field visibility controls and named marksheet variants are not yet part of the existing document settings API.</div></section>}
  </main>;
}
