"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";

type Paper = { subjectId: string; subject: string; date: string; startTime: string; endTime: string; room: string; supervisorId: string; existing: boolean };
export default function ExamPaperScheduler({ exam, classes, rows, teachers, onSaved }: { exam: any; classes: any[]; rows: any[]; teachers: any[]; onSaved: () => Promise<void> }) {
  const [classId, setClassId] = useState(String(exam.classes?.[0] || ""));
  const [sectionId, setSectionId] = useState("");
  const [sections, setSections] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [timetableSlots, setTimetableSlots] = useState<any[]>([]);
  const [calendar, setCalendar] = useState<any[]>([]);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [targetIds, setTargetIds] = useState<string[]>([]);
  const [bulkStart, setBulkStart] = useState("09:00"), [bulkEnd, setBulkEnd] = useState("12:00");
  const [papersPerDay, setPapersPerDay] = useState(2), [workingDays, setWorkingDays] = useState(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState(""), [dirty, setDirty] = useState(false);
  const drafts = useRef<Record<string, Paper[]>>({});
  const scopeKey = `${exam._id}:${classId}:${sectionId}`;
  const includedClasses = useMemo(() => classes.filter((c) => exam.classes?.some((id: string) => id === c._id || id === c.name)), [classes, exam]);
  useEffect(() => { if (!includedClasses.some((c) => c._id === classId)) setClassId(includedClasses[0]?._id || ""); }, [includedClasses, classId]);
  useEffect(() => {
    let active = true; setSectionId(""); setSections([]); setSubjects([]);
    if (classId) Promise.all([apiFetch(`/exams/sections?classId=${classId}`), apiFetch(`/exams/subjects?classId=${classId}`)]).then(([s, u]) => {
      if (active) { const scoped = (s.data || []).filter((section: any) => !exam.sections?.length || exam.sections.includes(section._id)); setSections(scoped); setSubjects(u.data || []); setSectionId(scoped[0]?._id || ""); }
    }).catch((reason: any) => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [classId, exam]);
  useEffect(() => {
    let active = true;
    setTimetableSlots([]); setCalendar([]);
    if (!classId || !sectionId) return () => { active = false; };
    const query = new URLSearchParams({ classId, sectionId, from: String(exam.startDate).slice(0, 10), to: String(exam.endDate).slice(0, 10), ...(exam.academicSessionId ? { academicSessionId: String(exam.academicSessionId) } : {}) });
    apiFetch(`/exams/timetable/slots?${query}`).then(({ data }) => { if (active) { setTimetableSlots(data.slots || []); setCalendar(data.calendar || []); } }).catch((cause: any) => { if (active) setError(cause.message || "Existing timetable suggestions could not be loaded."); });
    return () => { active = false; };
  }, [classId, sectionId, exam]);
  useEffect(() => {
    const saved = rows.filter((row) => String(row.examId?._id || row.examId) === String(exam._id) && String(row.sectionId?._id || row.sectionId) === sectionId);
    const draft = drafts.current[scopeKey];
    setPapers(draft || subjects.map((subject) => { const existing = saved.find((row) => String(row.subjectId?._id || row.subjectId) === subject._id); return { subjectId: subject._id, subject: subject.name, date: existing?.date || "", startTime: existing?.startTime || "09:00", endTime: existing?.endTime || "12:00", room: existing?.room || "", supervisorId: String(existing?.supervisorId?._id || existing?.supervisorId || ""), existing: !!existing }; }));
    setDirty(false); setTargetIds([]);
  }, [scopeKey, sectionId, subjects, rows, exam._id]);
  function update(index: number, change: Partial<Paper>) { setPapers((current) => { const next = current.map((paper, position) => position === index ? { ...paper, ...change } : paper); drafts.current[scopeKey] = next; return next; }); setDirty(true); }
  function switchClass(value: string) { if (dirty) drafts.current[scopeKey] = papers; setClassId(value); }
  function switchSection(value: string) { if (dirty) drafts.current[scopeKey] = papers; setSectionId(value); }
  function discardUnsaved() { if (dirty && !window.confirm("Discard unsaved paper changes for this class and section?")) return; delete drafts.current[scopeKey]; setDirty(false); const currentSection = sectionId; setSectionId(""); setTimeout(() => setSectionId(currentSection), 0); }
  const schoolDays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const dateCandidates = (dayNames: string[]) => {
    const output: string[] = [], blocked = new Set(calendar.filter((item) => item.kind !== "SPECIAL_WORKING").map((item) => item.date)), special = new Set(calendar.filter((item) => item.kind === "SPECIAL_WORKING").map((item) => item.date));
    const start = new Date(`${String(exam.startDate).slice(0, 10)}T12:00:00`), end = new Date(`${String(exam.endDate).slice(0, 10)}T12:00:00`);
    for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
      const date = cursor.toISOString().slice(0, 10), day = schoolDays[cursor.getDay()];
      if (blocked.has(date)) continue;
      if (special.has(date) || dayNames.includes(day)) output.push(date);
    }
    return output;
  };
  const timetableOptions = (subjectId: string) => {
    const candidates: Array<{ date: string; startTime: string; endTime: string; label: string }> = [];
    const slots = timetableSlots.filter((slot) => String(slot.subjectId?._id || slot.subjectId) === subjectId);
    const blocked = new Set(calendar.filter((item) => item.kind !== "SPECIAL_WORKING").map((item) => item.date));
    const start = new Date(`${String(exam.startDate).slice(0, 10)}T12:00:00`), end = new Date(`${String(exam.endDate).slice(0, 10)}T12:00:00`);
    for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
      const date = cursor.toISOString().slice(0, 10), day = schoolDays[cursor.getDay()];
      if (blocked.has(date)) continue;
      for (const slot of slots.filter((item) => item.dayOfWeek === day)) candidates.push({ date, startTime: slot.startTime, endTime: slot.endTime, label: `${date} · ${slot.startTime}–${slot.endTime}` });
    }
    return candidates;
  };
  function applyClassTimings() {
    if (!timetableSlots.length) { setError("No existing class timings were found for this section. Enter the timings manually."); return; }
    const startTime = [...timetableSlots].map((slot) => slot.startTime).sort()[0], endTime = [...timetableSlots].map((slot) => slot.endTime).sort().at(-1)!;
    setBulkStart(startTime); setBulkEnd(endTime); setPapers((current) => current.map((paper) => ({ ...paper, startTime, endTime }))); setDirty(true); setError(""); setNotice("The existing section timetable window was applied to every selected paper. Review individual rows before saving.");
  }
  function applySubjectTimetable() {
    const missing: string[] = [];
    const updated = papers.map((paper) => { const option = timetableOptions(paper.subjectId)[0]; if (!option) { missing.push(paper.subject); return paper; } return { ...paper, date: option.date, startTime: option.startTime, endTime: option.endTime }; });
    setPapers(updated);
    setDirty(true); setError(missing.length ? `No matching subject period is available for: ${missing.join(", ")}. Set those papers manually.` : ""); setNotice("Available subject timetable periods were suggested. Review the dates and times; the original class timetable was not changed.");
  }
  function autoFillDates() {
    const dates = dateCandidates(workingDays);
    if (!dates.length) { setError("No working dates are available within this examination period. Review the selected days and school calendar."); return; }
    if (papers.length > dates.length * papersPerDay) { setError(`The selected date range can fit only ${dates.length * papersPerDay} papers at ${papersPerDay} per day. Extend the date range or increase papers per day.`); return; }
    setPapers((current) => current.map((paper, index) => ({ ...paper, date: dates[Math.floor(index / papersPerDay)] })));
    setDirty(true); setError(""); setNotice(`Dates were suggested across ${dates.length} eligible school day(s). Review the schedule before saving.`);
  }
  async function save() {
    setError(""); setNotice("");
    const complete = papers.filter((paper) => paper.date);
    if (!complete.length) return setError("Enter a paper date for at least one subject.");
    if (complete.some((paper) => paper.date < String(exam.startDate).slice(0, 10) || paper.date > String(exam.endDate).slice(0, 10) || paper.endTime <= paper.startTime)) return setError("Dates must be within the examination period, and each end time must follow its start time.");
    const sectionIds = [sectionId, ...targetIds];
    const replaceExisting = complete.some((paper) => paper.existing) || targetIds.length > 0;
    if (replaceExisting && !window.confirm("Save these papers to the selected sections? Existing matching papers will be replaced.")) return;
    setBusy(true);
    try {
      const response = await apiFetch("/exams/timetable/batch", { method: "POST", body: JSON.stringify({ examId: exam._id, classId, sectionIds, papers: complete.map(({ subjectId, date, startTime, endTime, room, supervisorId }) => ({ subjectId, date, startTime, endTime, ...(room ? { room } : {}), ...(supervisorId ? { supervisorId } : {}) })), replaceExisting }) });
      setNotice(`${response.data.saved} paper schedules saved.`); setDirty(false); delete drafts.current[scopeKey]; await onSaved();
    } catch (reason: any) { setError(reason.message || "Unable to save papers."); } finally { setBusy(false); }
  }
  return <section className="space-y-4 rounded-xl border bg-white p-4"><header><h2 className="text-lg font-bold">Schedule Papers · {exam.title}</h2><p className="text-sm text-zinc-500">Choose a class and section, enter dates for all subjects, then save together.</p></header>
    {error && <p role="alert" className="rounded bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="rounded bg-emerald-50 p-3 text-sm text-emerald-700">{notice}</p>}
    <div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-sm font-semibold">Class<select className="rounded border p-2" value={classId} onChange={(event) => switchClass(event.target.value)}>{includedClasses.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label><label className="grid gap-1 text-sm font-semibold">Section<select className="rounded border p-2" value={sectionId} onChange={(event) => switchSection(event.target.value)}>{sections.map((item) => <option key={item._id} value={item._id}>{item.name}</option>)}</select></label></div>
    <div className="flex flex-wrap items-end gap-2"><label className="grid gap-1 text-xs">Start time<input type="time" className="rounded border p-2" value={bulkStart} onChange={(event) => setBulkStart(event.target.value)} /></label><label className="grid gap-1 text-xs">End time<input type="time" className="rounded border p-2" value={bulkEnd} onChange={(event) => setBulkEnd(event.target.value)} /></label><button type="button" className="rounded border px-3 py-2 text-sm" onClick={() => { setPapers((current) => current.map((paper) => ({ ...paper, startTime: bulkStart, endTime: bulkEnd }))); setDirty(true); }}>Apply times to all</button><button type="button" className="rounded border px-3 py-2 text-sm" onClick={discardUnsaved}>Discard unsaved</button><details className="rounded-lg border bg-zinc-50 p-3"><summary className="cursor-pointer text-sm font-semibold">Scheduling methods and auto-fill</summary><div className="mt-3 space-y-4"><div className="flex flex-wrap gap-2"><button type="button" onClick={applyClassTimings} className="rounded border bg-white px-3 py-2 text-sm">Use existing class timetable window</button><button type="button" onClick={applySubjectTimetable} className="rounded border bg-white px-3 py-2 text-sm">Suggest subject timetable periods</button></div><div className="grid gap-3 sm:grid-cols-[180px_1fr]"><label className="grid gap-1 text-xs">Papers per day<input type="number" min="1" max="20" value={papersPerDay} onChange={event=>setPapersPerDay(Math.max(1,Number(event.target.value)||1))} className="rounded border bg-white p-2"/></label><div><p className="mb-1 text-xs font-semibold">Examination days</p><div className="flex flex-wrap gap-2">{schoolDays.slice(1,7).map(day=><label key={day} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={workingDays.includes(day)} onChange={event=>setWorkingDays(current=>event.target.checked?[...current,day]:current.filter(item=>item!==day))}/>{day}</label>)}</div></div></div><button type="button" onClick={autoFillDates} className="rounded bg-red-700 px-3 py-2 text-sm font-semibold text-white">Auto-fill dates within exam period</button><p className="text-xs text-zinc-600">Auto-fill respects selected weekdays and school calendar closures/special working days. Suggested dates and timings remain editable; nothing is published automatically.</p></div></details></div>
    {!subjects.length && <p className="rounded border border-dashed p-5 text-sm text-zinc-500">No subjects are configured for this class. Add class subjects before scheduling papers.</p>}
    <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-zinc-50"><tr>{["Subject", "Paper date", "Start", "End", "Room", "Supervisor", "Actions"].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{papers.map((paper, index) => <tr key={paper.subjectId} className="border-t"><td className="p-2 font-semibold">{paper.subject}{paper.existing && <span className="ml-2 text-xs text-emerald-700">Saved</span>}</td><td className="p-2"><input aria-label={`${paper.subject} date`} type="date" min={String(exam.startDate).slice(0, 10)} max={String(exam.endDate).slice(0, 10)} value={paper.date} onChange={(event) => update(index, { date: event.target.value })} className="rounded border p-1" />{timetableOptions(paper.subjectId).length>0&&<select aria-label={`${paper.subject} available timetable periods`} value="" onChange={event=>{const option=timetableOptions(paper.subjectId).find(item=>`${item.date}|${item.startTime}|${item.endTime}`===event.target.value);if(option)update(index,{date:option.date,startTime:option.startTime,endTime:option.endTime});}} className="mt-1 max-w-44 rounded border p-1 text-xs"><option value="">Existing period options</option>{timetableOptions(paper.subjectId).map((option,optionIndex)=><option key={`${option.date}-${optionIndex}`} value={`${option.date}|${option.startTime}|${option.endTime}`}>{option.label}</option>)}</select>}</td><td className="p-2"><input aria-label={`${paper.subject} start`} type="time" value={paper.startTime} onChange={(event) => update(index, { startTime: event.target.value })} className="rounded border p-1" /></td><td className="p-2"><input aria-label={`${paper.subject} end`} type="time" value={paper.endTime} onChange={(event) => update(index, { endTime: event.target.value })} className="rounded border p-1" /></td><td className="p-2"><input aria-label={`${paper.subject} room`} value={paper.room} onChange={(event) => update(index, { room: event.target.value })} className="w-24 rounded border p-1" /></td><td className="p-2"><select aria-label={`${paper.subject} supervisor`} value={paper.supervisorId} onChange={(event) => update(index, { supervisorId: event.target.value })} className="rounded border p-1"><option value="">None</option>{teachers.map((teacher) => <option key={teacher._id} value={teacher._id}>{teacher.name}</option>)}</select></td><td className="p-2"><button type="button" onClick={() => update(index, { date: "", room: "", supervisorId: "" })} className="text-red-700">Clear</button>{index > 0 && <button type="button" onClick={() => update(index, { date: papers[index - 1].date, startTime: papers[index - 1].startTime, endTime: papers[index - 1].endTime })} className="ml-2 text-zinc-700">Copy previous</button>}</td></tr>)}</tbody></table></div>
    <div className="flex flex-wrap items-center gap-3"><label className="text-sm font-semibold">Copy schedule to:</label>{sections.filter((section) => section._id !== sectionId).map((section) => <label key={section._id} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={targetIds.includes(section._id)} onChange={(event) => setTargetIds((current) => event.target.checked ? [...current, section._id] : current.filter((id) => id !== section._id))} />{section.name}</label>)}</div><button type="button" disabled={busy || !sectionId || !papers.length || exam.status !== "DRAFT"} onClick={() => void save()} className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? "Saving…" : "Save All Papers"}</button>{exam.status !== "DRAFT" && <p className="text-sm text-amber-700">Bulk editing is available while the examination is a draft.</p>}</section>;
}

