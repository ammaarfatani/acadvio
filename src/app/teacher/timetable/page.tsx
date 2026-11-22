"use client";
import { useEffect, useState } from "react";
import {apiFetch} from "@/lib/api";
import {Table} from "@/components/WorkforceUI";
import { teacherApi } from "@/lib/teacherApi";
import { WeeklyTimetable, formatSchoolWallTime } from "@/components/WeeklyTimetable";

export default function MyTimetablePage() {
  const [papers,setPapers]=useState<any[]>([]);
  useEffect(()=>{apiFetch("/teacher/exam-timetable").then(r=>setPapers(r.data)).catch(e=>setError(e.message));},[]);
  const [slots, setSlots] = useState<any[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState("");
  useEffect(() => { teacherApi.getTimetable().then((response) => setSlots(response.data || [])).catch((e: any) => setError(e.message || "Unable to load your timetable.")).finally(() => setLoading(false)); }, []);
  return <div className="mx-auto max-w-7xl space-y-6 pb-12"><header className="border-b border-zinc-200 pb-5"><p className="text-xs font-semibold uppercase tracking-wider text-school-primary">Teaching</p><h1 className="mt-1 text-3xl font-black">My Timetable</h1><p className="mt-1 text-sm text-zinc-500">Weekly schedule from the school timetable.</p></header>
    {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}{loading ? <p role="status" className="rounded-2xl bg-white p-6 text-sm text-zinc-500">Loading your timetable…</p> : <WeeklyTimetable slots={slots} emptyMessage="Your assigned lessons will appear here when the school timetable has been created." />}
<section className="space-y-4"><h2 className="text-xl font-semibold">Examination timetable</h2><p className="text-sm text-zinc-500">Papers for your assigned classes, subjects and supervision duties.</p><Table headers={["Exam","Date","Time","Class / section","Subject","Room"]} rows={papers.map(p=>[p.examId?.title,p.date,`${formatSchoolWallTime(p.startTime)}–${formatSchoolWallTime(p.endTime)}`,p.classId?.name+" · "+p.sectionId?.name,p.subjectId?.name,p.room||"Not assigned"])}/></section>
  </div>;
}
