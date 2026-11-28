"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, privateFile } from "@/lib/api";
import { TableScroll } from "@/components/TableScroll";
import { useAuth } from "@/lib/auth-context";

const input = "w-full rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 focus:border-red-600 focus:outline-none focus:ring-1 focus:ring-red-600";
const button = "inline-flex min-h-10 items-center justify-center rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50";
type Option = { id: string; name?: string; title?: string; className?: string; categoryId?: string; classId?: string; monthlyFee?: number };
type ReportType = "ALL" | "REGULAR" | "SCHOLARSHIP" | "PARTIAL" | "FULL" | "ZERO";
type Filters = { zeroFeeMode: "INCLUDE" | "GROUP" | "EXCLUDE" | "ONLY"; zeroFeeLabel: string; scholarshipFilter: ReportType | "SPECIFIC"; scholarshipPercentage?: number; feeStructureIds: string[]; feeCategory: "ALL" | "FREE" | "PAID" | "UNASSIGNED"; classCategoryId: string; classId: string; sectionId: string; status: "ALL" | "ACTIVE" | "INACTIVE"; search: string; page: number; pageSize: 25 | 50 | 100; sortBy: string; sortOrder: "asc" | "desc" };
const initial: Filters = { zeroFeeMode: "INCLUDE", zeroFeeLabel: "Zero Fee Students", scholarshipFilter: "ALL", feeStructureIds: [], feeCategory: "ALL", classCategoryId: "", classId: "", sectionId: "", status: "ALL", search: "", page: 1, pageSize: 25, sortBy: "studentName", sortOrder: "asc" };
const columns: Record<string, string> = { studentName: "Student", studentId: "Student ID", admissionNumber: "Admission #", guardianName: "Father / Guardian", className: "Class", sectionName: "Section", categoryName: "Class category", feeStructureTitle: "Fee structure", originalFee: "Original monthly fee", scholarshipPercentage: "Scholarship %", scholarshipDeduction: "Scholarship deduction", concessionAmount: "Concession / override", effectiveMonthlyFee: "Final monthly fee", feeStatus: "Fee status", studentStatus: "Student status" };

export default function StudentFeeDirectory() {
  const { user } = useAuth();
  const [options, setOptions] = useState<{ structures: Option[]; categories: Option[]; classes: Option[]; sections: Option[]; schoolName: string; branchName: string; currency: string; zeroFeeReportLabel?: string; zeroFeeReportLabelConfigured?: boolean; scholarshipPercentages?: number[] } | null>(null);
  const [filters, setFilters] = useState<Filters>(initial);
  const [reportType, setReportType] = useState<ReportType>("ALL");
  const [report, setReport] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [showLabelSetup, setShowLabelSetup] = useState(false);

  useEffect(() => {
    let active = true;
    apiFetch("/smart-reports/student-fee-directory/options").then((response) => {
      if (!active) return;
      const data = response.data;
      setOptions(data);
      const saved = String(data.zeroFeeReportLabel || "").trim();
      setFilters((current) => ({ ...current, zeroFeeLabel: saved || "Zero Fee Students" }));
      setLabelDraft(saved);
      if (!data.zeroFeeReportLabelConfigured && user?.userType === "SCHOOL_ADMIN" && user.permissions?.includes("fees.update")) setShowLabelSetup(true);
    }).catch((e) => { if (active) setError(e.message || "Could not load report filters."); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [user]);

  const availableClasses = useMemo(() => options?.classes.filter((item) => !filters.classCategoryId || item.categoryId === filters.classCategoryId) || [], [options, filters.classCategoryId]);
  const availableSections = useMemo(() => options?.sections.filter((item) => !filters.classId || item.classId === filters.classId) || [], [options, filters.classId]);
  const update = (patch: Partial<Filters>) => { setFilters((current) => ({ ...current, ...patch, page: 1 })); setReport(null); setSuccess(""); };
  const money = (amount: number | null | undefined) => {
    if (amount == null) return "—";
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: options?.currency || "PKR", maximumFractionDigits: 2 }).format(amount); }
    catch { return `${options?.currency || "PKR"} ${Number(amount).toLocaleString()}`; }
  };
  const run = async (next: Filters = filters) => {
    setBusy("Loading preview…"); setError(""); setSuccess("");
    try {
      const payload = { ...next, scholarshipFilter: next.scholarshipPercentage == null ? reportType : "SPECIFIC" };
      const response = await apiFetch("/smart-reports/student-fee-directory/preview", { method: "POST", body: JSON.stringify(payload) });
      setReport(response.data.report); setFilters(next);
    } catch (e: any) { setError(e.message || "The report could not be prepared."); }
    finally { setBusy(""); }
  };
  const download = async (format: "xlsx" | "pdf") => {
    setBusy(format === "xlsx" ? "Preparing Excel…" : "Preparing PDF…"); setError(""); setSuccess("");
    try {
      const payload = { ...filters, scholarshipFilter: filters.scholarshipPercentage == null ? reportType : "SPECIFIC" };
      const blob = await privateFile("/smart-reports/student-fee-directory/export", { method: "POST", body: JSON.stringify({ ...payload, format }) });
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = `Acadivo_Student_Directory_${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setSuccess(`${format.toUpperCase()} report downloaded.`);
    } catch (e: any) { setError(e.message || "The export could not be prepared."); }
    finally { setBusy(""); }
  };
  const saveLabel = async (close = false) => {
    const value = labelDraft.trim();
    if (!value) { setError("Enter a name for zero-fee students."); return; }
    setBusy("Saving label…"); setError("");
    try {
      await apiFetch("/smart-reports/student-fee-directory/preferences", { method: "POST", body: JSON.stringify({ zeroFeeReportLabel: value }) });
      setFilters((current) => ({ ...current, zeroFeeLabel: value }));
      setOptions((current) => current ? { ...current, zeroFeeReportLabel: value } : current);
      setSuccess("Report label saved for this school.");
      if (close) setShowLabelSetup(false);
    } catch (e: any) { setError(e.message || "The label could not be saved."); }
    finally { setBusy(""); }
  };
  const scholarshipReport = reportType === "SCHOLARSHIP" || reportType === "PARTIAL";
  const matching = report?.summary?.totalStudents || 0;
  const zeroCount = report?.summary?.freeStudents || 0;
  const summaryCards = reportType === "ALL"
    ? [["Total students", matching], [filters.zeroFeeLabel || "Zero-fee students", zeroCount], ["Remaining students", Math.max(0, matching - zeroCount)]]
    : scholarshipReport
      ? [["Scholarship students", report?.summary?.scholarshipStudents || 0], ["Partial scholarships", report?.summary?.partialScholarshipStudents || 0], ["100% scholarships", report?.summary?.fullScholarshipStudents || 0]]
      : [["Matching students", matching], [filters.zeroFeeLabel || "Zero-fee students", zeroCount]];

  return <section className="space-y-4" aria-label="Student Directory Reports">
    <header className="rounded-lg border border-zinc-200 bg-white p-5 sm:p-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h2 className="text-xl font-bold tracking-tight text-zinc-900">Student Directory Reports</h2><p className="mt-1 text-sm text-zinc-600">Preview or export students using current fee assignments.</p></div>{options?.zeroFeeReportLabel && <button type="button" className="text-sm font-semibold text-red-700 underline" onClick={() => { setLabelDraft(options.zeroFeeReportLabel || ""); setShowLabelSetup(true); }}>Change label</button>}</div>
    </header>
    {showLabelSetup && <div role="dialog" aria-modal="true" aria-labelledby="zero-fee-label-heading" className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><div className="w-full max-w-md space-y-4 rounded-xl bg-white p-5 shadow-xl sm:p-6"><div><h3 id="zero-fee-label-heading" className="text-lg font-semibold text-zinc-900">What would you like to call your zero-fee students in reports?</h3><p className="mt-1 text-sm text-zinc-600">This school-level label only changes report wording.</p></div><label className="grid gap-1 text-sm font-medium">Report label<input autoFocus className={input} maxLength={100} value={labelDraft} onChange={(e) => setLabelDraft(e.target.value)} placeholder="For example, Sponsored Students" list="zero-fee-label-suggestions"/><datalist id="zero-fee-label-suggestions">{["FFF", "Free Students", "Free Children", "Sponsored Students"].map((value) => <option key={value} value={value}/>)}</datalist></label><div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button type="button" disabled={!!busy} className={button} onClick={() => { if (options?.zeroFeeReportLabel) setShowLabelSetup(false); }}>Cancel</button><button type="button" disabled={!!busy} className="inline-flex min-h-10 items-center justify-center rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" onClick={() => void saveLabel(true)}>{busy || "Save label"}</button></div></div></div>}
    {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}{success && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}
    <section className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
      {loading ? <p role="status" className="py-8 text-center text-sm text-zinc-500">Loading report filters…</p> : <>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="grid gap-1 text-sm font-medium">Report Type<select className={input} value={reportType} onChange={(e) => { const value = e.target.value as ReportType; setReportType(value); update({ scholarshipFilter: value, scholarshipPercentage: undefined }); }}><option value="ALL">All Students</option><option value="REGULAR">Regular Fee Students</option><option value="SCHOLARSHIP">All Scholarship Students</option><option value="PARTIAL">Partial Scholarship Students</option><option value="FULL">100% Scholarship Students</option><option value="ZERO">Zero Fee Students</option></select></label>
          {scholarshipReport && <label className="grid gap-1 text-sm font-medium">Scholarship Percentage<select className={input} value={filters.scholarshipPercentage == null ? "ALL" : String(filters.scholarshipPercentage)} onChange={(e) => update({ scholarshipPercentage: e.target.value === "ALL" ? undefined : Number(e.target.value) })}><option value="ALL">All percentages</option>{options?.scholarshipPercentages?.filter((value) => reportType !== "PARTIAL" || value < 100).map((value) => <option key={value} value={value}>{value}%</option>)}</select></label>}
          <label className="grid gap-1 text-sm font-medium">Class Category<select className={input} value={filters.classCategoryId} onChange={(e) => update({ classCategoryId: e.target.value, classId: "", sectionId: "" })}><option value="">All categories</option>{options?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm font-medium">Class<select className={input} value={filters.classId} onChange={(e) => update({ classId: e.target.value, sectionId: "" })}><option value="">All classes</option>{availableClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="grid gap-1 text-sm font-medium">Section<select className={input} value={filters.sectionId} onChange={(e) => update({ sectionId: e.target.value })}><option value="">All sections</option>{availableSections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        </div>
        <details className="mt-4 rounded-md border border-zinc-200 px-3"><summary className="cursor-pointer py-3 text-sm font-semibold text-zinc-700">Advanced filters</summary><div className="grid gap-3 border-t border-zinc-100 py-4 sm:grid-cols-2 lg:grid-cols-3">
          <label className="grid gap-1 text-sm">Academic session<input className={input} maxLength={100} value={(filters as any).academicSession || ""} onChange={(e) => update({ academicSession: e.target.value } as any)}/></label>
          <label className="grid gap-1 text-sm">Student status<select className={input} value={filters.status} onChange={(e) => update({ status: e.target.value as Filters["status"] })}><option value="ALL">All statuses</option><option value="ACTIVE">Active only</option><option value="INACTIVE">Inactive</option></select></label>
          <label className="grid gap-1 text-sm">Fee structure<select className={input} value={filters.feeStructureIds[0] || ""} onChange={(e) => update({ feeStructureIds: e.target.value ? [e.target.value] : [] })}><option value="">All fee structures</option>{options?.structures.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
          <label className="grid gap-1 text-sm">Search students<input className={input} maxLength={100} placeholder="Name, ID or admission number" value={filters.search} onChange={(e) => update({ search: e.target.value })}/></label>
        </div></details>
        <div className="mt-4 flex flex-col gap-2 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs text-zinc-500">Zero-fee students have no recurring monthly fee payable.</p><div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap"><button type="button" disabled={!!busy} onClick={() => void run()} className="inline-flex min-h-10 items-center justify-center rounded-md bg-red-700 px-4 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{busy || "Preview Report"}</button><button type="button" disabled={!!busy} onClick={() => void download("pdf")} className={button}>Download PDF</button><button type="button" disabled={!!busy} onClick={() => void download("xlsx")} className={button}>Download Excel</button></div></div>
      </>}
    </section>
    {report && <>
      <section aria-label="Report summary" className="grid gap-3 sm:grid-cols-3">{summaryCards.map(([title, value]) => <article key={title} className="rounded-lg border border-zinc-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</p><p className="mt-2 text-xl font-bold tabular-nums text-zinc-900">{Number(value).toLocaleString()}</p></article>)}</section>
      {report.summary?.scholarshipDistribution?.length > 0 && <p className="rounded-md border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-700">Scholarship distribution: {report.summary.scholarshipDistribution.map((entry: any) => `${entry.percentage}%: ${entry.count}`).join(" · ")}</p>}
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white"><div className="flex flex-col justify-between gap-3 border-b border-zinc-200 p-4 sm:flex-row sm:items-center"><div><h3 className="font-semibold">Matching student records</h3><p className="mt-1 text-xs text-zinc-500">{report.total.toLocaleString()} students · {options?.branchName || "Authorized school scope"} · {report.metadata.currency}</p></div><label className="flex items-center gap-2 text-xs text-zinc-600">Rows<select className="rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm" value={filters.pageSize} onChange={(e) => { const next = { ...filters, page: 1, pageSize: Number(e.target.value) as Filters["pageSize"] }; update(next); void run(next); }}><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label></div>
        <TableScroll><table className="w-full min-w-[1100px] border-collapse text-left text-xs"><thead className="bg-zinc-50 text-zinc-600"><tr>{Object.entries(columns).map(([key, title]) => <th key={key} className="whitespace-nowrap border-b border-zinc-200 px-3 py-3 font-semibold">{title}</th>)}</tr></thead><tbody>{report.rows.map((row: any, index: number) => <tr key={`${row.studentId}-${row.admissionNumber}-${index}`} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50"><td className="max-w-52 truncate px-3 py-3 font-semibold" title={row.studentName}>{row.studentName}</td><td className="px-3 py-3">{row.studentId || "—"}</td><td className="px-3 py-3">{row.admissionNumber || "—"}</td><td className="px-3 py-3">{row.guardianName || "—"}</td><td className="px-3 py-3">{row.className}</td><td className="px-3 py-3">{row.sectionName}</td><td className="px-3 py-3">{row.categoryName}</td><td className="px-3 py-3">{row.feeStructureTitle}</td><td className="px-3 py-3">{money(row.originalFee)}</td><td className="px-3 py-3">{row.scholarshipPercentage || 0}%</td><td className="px-3 py-3">{money(row.scholarshipDeduction)}</td><td className="px-3 py-3">{money(row.concessionAmount)}</td><td className="px-3 py-3 font-semibold">{money(row.effectiveMonthlyFee)}{row.zeroFeeReason && <span className="block text-[10px] text-zinc-500">{row.zeroFeeReason}</span>}</td><td className="px-3 py-3">{row.feeStatus}</td><td className="px-3 py-3">{row.studentStatus}</td></tr>)}</tbody></table></TableScroll>
        {!report.rows.length && <p className="px-5 py-10 text-center text-sm text-zinc-500">No students match these filters.</p>}
        <footer className="flex items-center justify-between border-t border-zinc-200 px-4 py-3 text-xs text-zinc-500"><span>Page {report.page} of {report.totalPages} · totals cover all matching students</span><div className="flex gap-2"><button type="button" disabled={!!busy || report.page <= 1} className={button} onClick={() => void run({ ...filters, page: report.page - 1 })}>Previous</button><button type="button" disabled={!!busy || report.page >= report.totalPages} className={button} onClick={() => void run({ ...filters, page: report.page + 1 })}>Next</button></div></footer>
      </section>
    </>}
  </section>;
}
