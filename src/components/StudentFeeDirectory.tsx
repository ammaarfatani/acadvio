"use client";

import { useEffect, useMemo, useState } from "react";
import { apiFetch, privateFile } from "@/lib/api";
import { TableScroll } from "@/components/TableScroll";

const inputClass = "w-full rounded-md border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 focus:border-red-600 focus:outline-none focus:ring-1 focus:ring-red-600";
const buttonClass = "inline-flex min-h-10 items-center justify-center rounded-md border border-zinc-300 bg-white px-4 py-2 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50";
type Option = { id: string; name?: string; title?: string; className?: string; categoryId?: string; classId?: string; monthlyFee?: number };
type Filters = { feeStructureIds: string[]; feeCategory: string; classCategoryId: string; classId: string; sectionId: string; status: string; search: string; page: number; pageSize: 25 | 50 | 100; sortBy: string; sortOrder: "asc" | "desc" };
const initialFilters: Filters = { feeStructureIds: [], feeCategory: "ALL", classCategoryId: "", classId: "", sectionId: "", status: "ALL", search: "", page: 1, pageSize: 25, sortBy: "studentName", sortOrder: "asc" };
const labels: Record<string, string> = { studentName: "Student", studentId: "Student ID", admissionNumber: "Admission #", guardianName: "Father / Guardian", className: "Class", sectionName: "Section", categoryName: "Class category", feeStructureTitle: "Fee structure", originalFee: "Original fee", concessionAmount: "Concession / override", effectiveMonthlyFee: "Effective monthly fee", feeStatus: "Fee status", studentStatus: "Student status" };

export default function StudentFeeDirectory() {
  const [options, setOptions] = useState<{ structures: Option[]; categories: Option[]; classes: Option[]; sections: Option[]; schoolName: string; branchName: string; currency: string } | null>(null);
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [report, setReport] = useState<any>(null);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  useEffect(() => {
    let active = true;
    apiFetch("/smart-reports/student-fee-directory/options").then((response) => { if (active) setOptions(response.data); }).catch((e) => { if (active) setError(e.message || "Could not load report filters."); }).finally(() => { if (active) setLoadingOptions(false); });
    return () => { active = false; };
  }, []);
  const availableClasses = useMemo(() => options?.classes.filter((item) => !filters.classCategoryId || item.categoryId === filters.classCategoryId) || [], [options, filters.classCategoryId]);
  const availableSections = useMemo(() => options?.sections.filter((item) => !filters.classId || item.classId === filters.classId) || [], [options, filters.classId]);
  const money = (amount: number | null | undefined) => {
    if (amount == null) return "—";
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: options?.currency || "PKR", maximumFractionDigits: 2 }).format(amount); }
    catch { return `${options?.currency || "PKR"} ${Number(amount).toLocaleString()}`; }
  };
  const update = (patch: Partial<Filters>) => {
    setFilters((current) => ({ ...current, ...patch, page: 1 }));
    setReport(null);
    setSuccess("");
  };
  const requestPreview = async (next = filters) => {
    setBusy("Building current fee directory…"); setError(""); setSuccess(""); setReport(null);
    try {
      const response = await apiFetch("/smart-reports/student-fee-directory/preview", { method: "POST", body: JSON.stringify(next) });
      setReport(response.data.report); setFilters(next);
    } catch (e: any) { setError(e.message || "The directory could not be prepared."); }
    finally { setBusy(""); }
  };
  const download = async (format: "xlsx" | "pdf") => {
    setBusy(format === "xlsx" ? "Preparing Excel download…" : "Preparing PDF download…"); setError(""); setSuccess("");
    try {
      const blob = await privateFile("/smart-reports/student-fee-directory/export", { method: "POST", body: JSON.stringify({ ...filters, format }) });
      const url = URL.createObjectURL(blob), anchor = document.createElement("a");
      anchor.href = url; anchor.download = `Acadivo_Student_Fee_Directory_${report?.month || new Date().toISOString().slice(0, 7)}.${format}`;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 30000);
      setSuccess(`Your ${format.toUpperCase()} export is ready. It includes all matching students, not only this page.`);
    } catch (e: any) { setError(e.message || "The export could not be prepared."); }
    finally { setBusy(""); }
  };
  const sort = (key: string) => requestPreview({ ...filters, page: 1, sortBy: key, sortOrder: filters.sortBy === key && filters.sortOrder === "asc" ? "desc" : "asc" });
  const page = (next: number) => requestPreview({ ...filters, page: next });

  return <section className="space-y-5" aria-label="Student directory by fee structure">
    <header className="rounded-lg border border-zinc-200 bg-white p-5 sm:p-6">
      <p className="text-xs font-bold uppercase tracking-[.14em] text-red-700">Student records · fee analysis</p>
      <div className="mt-2 flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
        <div><h2 className="text-xl font-bold tracking-tight text-zinc-900">Student Directory — Fee Structure Wise</h2><p className="mt-1 max-w-3xl text-sm leading-6 text-zinc-600">Find students by their current assigned structure and effective recurring fee. Temporary waivers and already-paid challans do not make a student permanently free.</p></div>
        {report && <p className="shrink-0 text-xs text-zinc-500">Current fees · {report.month}</p>}
      </div>
    </header>
    {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
    {success && <p role="status" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{success}</p>}
    <section className="rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-zinc-900">Filter directory</h3><p className="mt-1 text-xs text-zinc-500">Combine filters, then preview or export the matching records.</p></div><button type="button" className="text-sm font-semibold text-zinc-600 underline" onClick={() => { setFilters(initialFilters); setReport(null); setError(""); setSuccess(""); }}>Clear filters</button></div>
      {loadingOptions ? <p role="status" className="py-6 text-sm text-zinc-500">Loading fee structures and school filters…</p> : <>
        <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <label className="min-w-0 text-sm font-medium text-zinc-700">Fee structures <span className="font-normal text-zinc-500">(multi-select)</span>
            <details className="relative mt-1.5"><summary className={`${inputClass} cursor-pointer list-none pr-8`}>{filters.feeStructureIds.length ? `${filters.feeStructureIds.length} selected` : "All fee structures"}</summary><div className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-zinc-200 bg-white p-2 shadow-lg">{options?.structures.length ? options.structures.map((item) => <label key={item.id} className="flex cursor-pointer items-start gap-2 rounded px-2 py-2 text-sm hover:bg-zinc-50"><input className="mt-0.5 accent-red-600" type="checkbox" checked={filters.feeStructureIds.includes(item.id)} onChange={(event) => update({ feeStructureIds: event.target.checked ? [...filters.feeStructureIds, item.id] : filters.feeStructureIds.filter((id) => id !== item.id) })}/><span>{item.title}<span className="block text-xs font-normal text-zinc-500">{item.className} · {money(item.monthlyFee)}/month</span></span></label>) : <p className="p-2 text-sm text-zinc-500">No fee structures are configured.</p>}</div></details>
          </label>
          <label className="text-sm font-medium text-zinc-700">Fee category<select className={`${inputClass} mt-1.5`} value={filters.feeCategory} onChange={(e) => update({ feeCategory: e.target.value })}><option value="ALL">All fee categories</option><option value="FREE">Free students</option><option value="PAID">Paid fee structures</option><option value="UNASSIGNED">No assigned structure</option></select></label>
          <label className="text-sm font-medium text-zinc-700">Class category<select className={`${inputClass} mt-1.5`} value={filters.classCategoryId} onChange={(e) => update({ classCategoryId: e.target.value, classId: "", sectionId: "" })}><option value="">All categories</option>{options?.categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="text-sm font-medium text-zinc-700">Class<select className={`${inputClass} mt-1.5`} value={filters.classId} onChange={(e) => update({ classId: e.target.value, sectionId: "" })}><option value="">All classes</option>{availableClasses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="text-sm font-medium text-zinc-700">Section<select className={`${inputClass} mt-1.5`} value={filters.sectionId} onChange={(e) => update({ sectionId: e.target.value })}><option value="">All sections</option>{availableSections.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
          <label className="text-sm font-medium text-zinc-700">Student status<select className={`${inputClass} mt-1.5`} value={filters.status} onChange={(e) => update({ status: e.target.value })}><option value="ALL">All statuses</option><option value="ACTIVE">Active only</option><option value="INACTIVE">Inactive (left, archived, etc.)</option></select></label>
          <label className="text-sm font-medium text-zinc-700 sm:col-span-2">Search students<input className={`${inputClass} mt-1.5`} value={filters.search} maxLength={100} placeholder="Name, student ID, roll number or admission number" onChange={(e) => update({ search: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void requestPreview(); }}/></label>
        </div>
        <div className="mt-4 flex flex-col gap-3 border-t border-zinc-100 pt-4 sm:flex-row sm:items-center sm:justify-between"><p className="text-xs leading-5 text-zinc-500">Fee is calculated from the student’s effective dated structure and saved concession for the current month.</p><button type="button" disabled={!!busy} onClick={() => void requestPreview()} className="inline-flex min-h-11 items-center justify-center rounded-md bg-red-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">{busy || "Preview results"}</button></div>
      </>}
    </section>
    {report && <>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Directory summary">
        <Summary label="Matching students" value={report.summary.totalStudents.toLocaleString()} note="All filters applied"/>
        <Summary label="Free students" value={report.summary.freeStudents.toLocaleString()} note="Effective recurring fee is zero"/>
        <Summary label="Paid students" value={report.summary.paidStudents.toLocaleString()} note="Effective recurring fee is above zero"/>
        <Summary label="Effective monthly fees" value={money(report.summary.totalEffectiveMonthlyFees)} note={`${report.summary.unassignedStudents.toLocaleString()} unassigned`} />
      </section>
      <section className="overflow-hidden rounded-lg border border-zinc-200 bg-white">
        <div className="flex flex-col justify-between gap-3 border-b border-zinc-200 p-4 sm:flex-row sm:items-center sm:p-5"><div><h3 className="font-semibold text-zinc-900">Matching student records</h3><p className="mt-1 text-xs text-zinc-500">{report.total.toLocaleString()} students · {options?.branchName || "Current authorized branch scope"} · amounts in {report.metadata.currency}</p></div><div className="flex flex-wrap gap-2"><label className="flex items-center gap-2 text-xs text-zinc-600">Rows<select className="rounded-md border border-zinc-300 bg-white px-2 py-2 text-sm" value={filters.pageSize} onChange={(e) => { const next = { ...filters, page: 1, pageSize: Number(e.target.value) as Filters["pageSize"] }; update(next); void requestPreview(next); }}><option value={25}>25</option><option value={50}>50</option><option value={100}>100</option></select></label><button type="button" disabled={!!busy} onClick={() => void download("xlsx")} className={buttonClass}>Download Excel</button><button type="button" disabled={!!busy} onClick={() => void download("pdf")} className={buttonClass}>Download PDF</button></div></div>
        <TableScroll><table className="w-full min-w-[1500px] border-collapse text-left text-xs"><thead className="bg-zinc-50 text-zinc-600"><tr>{Object.entries(labels).map(([key, title]) => <th key={key} scope="col" className="whitespace-nowrap border-b border-zinc-200 px-3 py-3 font-semibold"><button type="button" className="hover:text-red-700" onClick={() => void sort(key)}>{title}{filters.sortBy === key ? filters.sortOrder === "asc" ? " ↑" : " ↓" : ""}</button></th>)}</tr></thead><tbody>{report.rows.map((row: any, index: number) => <tr key={`${row.studentId}-${row.admissionNumber}-${index}`} className="border-b border-zinc-100 last:border-0 hover:bg-zinc-50/70"><td className="max-w-52 truncate px-3 py-3 font-semibold text-zinc-900" title={row.studentName}>{row.studentName}</td><td className="px-3 py-3">{row.studentId || "—"}</td><td className="px-3 py-3">{row.rollNumber || "—"}</td><td className="px-3 py-3">{row.admissionNumber || "—"}</td><td className="max-w-48 truncate px-3 py-3" title={row.guardianName}>{row.guardianName || "—"}</td><td className="px-3 py-3">{row.className}</td><td className="px-3 py-3">{row.sectionName}</td><td className="px-3 py-3">{row.categoryName}</td><td className="max-w-52 truncate px-3 py-3" title={row.feeStructureTitle}>{row.feeStructureTitle}</td><td className="px-3 py-3 text-right tabular-nums">{money(row.originalFee)}</td><td className="px-3 py-3 text-right tabular-nums">{money(row.concessionAmount)}</td><td className="px-3 py-3 text-right font-semibold tabular-nums">{money(row.effectiveMonthlyFee)}</td><td className="px-3 py-3"><Status value={row.feeStatus}/></td><td className="px-3 py-3"><Status value={row.studentStatus}/></td></tr>)}</tbody></table></TableScroll>
        {!report.rows.length && <div className="px-5 py-12 text-center"><p className="font-semibold text-zinc-800">No students match these filters</p><p className="mt-1 text-sm text-zinc-500">Clear one or more filters and preview again.</p></div>}
        <footer className="flex flex-col items-center justify-between gap-3 border-t border-zinc-200 px-4 py-3 sm:flex-row"><p className="text-xs text-zinc-500">Page {report.page} of {report.totalPages} · summary covers every matching student</p><div className="flex gap-2"><button type="button" disabled={!!busy || report.page <= 1} onClick={() => void page(report.page - 1)} className={buttonClass}>Previous</button><button type="button" disabled={!!busy || report.page >= report.totalPages} onClick={() => void page(report.page + 1)} className={buttonClass}>Next</button></div></footer>
      </section>
    </>}
    {!report && !loadingOptions && <div className="rounded-lg border border-dashed border-zinc-300 bg-white px-5 py-12 text-center"><p className="font-semibold text-zinc-800">Ready to preview</p><p className="mt-1 text-sm text-zinc-500">Choose your filters and select Preview results to see current student fee assignments.</p></div>}
  </section>;
}

function Summary({ label, value, note }: { label: string; value: string; note: string }) {
  return <article className="rounded-lg border border-zinc-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</p><p className="mt-2 break-words text-xl font-bold text-zinc-900">{value}</p><p className="mt-1 text-xs text-zinc-500">{note}</p></article>;
}
function Status({ value }: { value: string }) {
  const tone = value === "FREE" ? "bg-emerald-50 text-emerald-800" : value === "UNASSIGNED" ? "bg-amber-50 text-amber-800" : value === "ACTIVE" || value === "PAID" ? "bg-blue-50 text-blue-800" : "bg-zinc-100 text-zinc-700";
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold ${tone}`}>{value === "UNASSIGNED" ? "UNASSIGNED" : value}</span>;
}
