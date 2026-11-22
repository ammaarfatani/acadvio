"use client";
import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "@/lib/api";
import { formatSchoolWallTime } from "@/components/WeeklyTimetable";
export default function TeacherExaminationsPage() {
  const [papers, setPapers] = useState<any[]>([]), [error, setError] = useState(""), [loading, setLoading] = useState(true);
  const [search, setSearch] = useState(""), [period, setPeriod] = useState("UPCOMING"), [examId, setExamId] = useState("");
  useEffect(() => { apiFetch("/teacher/exam-timetable").then((result) => setPapers(result.data || [])).catch((reason: any) => setError(reason.message || "Unable to load examination papers.")).finally(() => setLoading(false)); }, []);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
  const exams = [...new Map(papers.map((paper) => [String(paper.examId?._id), paper.examId])).values()];
  const filtered = useMemo(() => papers.filter((paper) => {
    if (examId && String(paper.examId?._id) !== examId) return false;
    if (period === "UPCOMING" && paper.date < today || period === "TODAY" && paper.date !== today || period === "COMPLETED" && paper.date >= today) return false;
    if (period === "WEEK" && (paper.date < today || paper.date > new Date(Date.now() + 7 * 86400000).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }))) return false;
    return [paper.examId?.title, paper.classId?.name, paper.sectionId?.name, paper.subjectId?.name, paper.room].join(" ").toLowerCase().includes(search.toLowerCase());
  }), [papers, examId, period, search, today]);
  return <main className="mx-auto max-w-7xl space-y-5 px-4 py-6"><header><p className="text-xs font-semibold uppercase text-red-700">Examinations</p><h1 className="text-2xl font-bold">My Examination Schedule</h1><p className="text-sm text-zinc-500">Published papers for your assigned classes, sections, subjects and supervision duties.</p></header>{error && <p role="alert" className="rounded bg-red-50 p-3 text-red-700">{error}</p>}
    <div className="grid gap-3 rounded-xl border bg-white p-4 sm:grid-cols-3"><input aria-label="Search examination papers" placeholder="Search exam, class, section or subject" value={search} onChange={(event) => setSearch(event.target.value)} className="rounded border p-2" /><select aria-label="Paper period" value={period} onChange={(event) => setPeriod(event.target.value)} className="rounded border p-2">{[["UPCOMING","Upcoming"],["TODAY","Today"],["WEEK","This week"],["ALL","All scheduled"],["COMPLETED","Completed"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select><select aria-label="Examination" value={examId} onChange={(event) => setExamId(event.target.value)} className="rounded border p-2"><option value="">All examinations</option>{exams.map((exam: any) => <option key={exam._id} value={exam._id}>{exam.title}</option>)}</select></div>
    {loading ? <p role="status">Loading examination schedule…</p> : <div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[760px] text-left text-sm"><thead className="bg-zinc-50"><tr>{["Examination","Date","Time","Class / Section","Subject","Room","Status"].map((label) => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>{filtered.map((paper) => <tr key={paper._id} className="border-t"><td className="p-3 font-semibold">{paper.examId?.title}</td><td className="p-3">{paper.date}</td><td className="p-3">{formatSchoolWallTime(paper.startTime)} – {formatSchoolWallTime(paper.endTime)}</td><td className="p-3">{paper.classId?.name} · {paper.sectionId?.name}</td><td className="p-3">{paper.subjectId?.name}</td><td className="p-3">{paper.room || "—"}</td><td className="p-3">{paper.examId?.status}</td></tr>)}{!filtered.length && <tr><td colSpan={7} className="p-8 text-center text-zinc-500">No papers match these filters.</td></tr>}</tbody></table></div>}
  </main>;
}
