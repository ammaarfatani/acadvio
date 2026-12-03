"use client";
import { useCallback, useEffect, useState } from "react";
import { apiFetch, privateFile } from "@/lib/api";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { financeApi } from "@/lib/financeApi";
import { useAuth } from "@/lib/auth-context";
import { FinanceMetricCard } from "@/components/FinanceMetricCard";
import { TableScroll } from "@/components/TableScroll";
import { UsersRound, Banknote, TriangleAlert, CalendarClock, CalendarRange, Clock3, CircleDollarSign } from "lucide-react";

const pkr = (v: number) => Number(v || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const todayPK = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const control = "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm";
type Defaulter = any;

export default function FeeDefaultersWorkspace({ categoryGrouped = false }: { categoryGrouped?: boolean }) {
  const { user } = useAuth();
  const [filters, setFilters] = useState<any>({ asOf: todayPK(), status: "ALL", page: 1, limit: 25, sort: "HIGHEST" });
  const [data, setData] = useState<any>(null), [printRows, setPrintRows] = useState<any[]>([]), [classes, setClasses] = useState<any[]>([]), [sections, setSections] = useState<any[]>([]), [sessions, setSessions] = useState<any[]>([]), [categories, setCategories] = useState<any[]>([]), [branches, setBranches] = useState<any[]>([]);
  const [selected, setSelected] = useState<Defaulter | null>(null), [ledger, setLedger] = useState<any>(null), [loading, setLoading] = useState(true), [saving, setSaving] = useState(false), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [followUp, setFollowUp] = useState({ note: "", status: "CONTACTED", nextFollowUpDate: "" });

  useEffect(() => {
    void Promise.allSettled([
      financeApi.getClasses().then(r => setClasses(r.data || [])),
      schoolAdminApi.getAcademicSessions().then(r => setSessions(r.data || [])),
      schoolAdminApi.getClassCategories({ status: "ACTIVE" }).then(r => setCategories(r.data || [])),
      user?.permissions?.includes("organization.manage") ? apiFetch("/organization/branches").then(r => setBranches(r.data || [])) : Promise.resolve(),
    ]);
  }, [user?.id]);
  useEffect(() => { if (!filters.classId) { setSections([]); return; } schoolAdminApi.getSections(filters.classId).then(r => setSections(r.data || [])).catch(() => setSections([])); }, [filters.classId]);
  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams();
      Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== "" && value !== "ALL") params.set(key, String(value)); });
      const response = await apiFetch(`/finance/defaulters?${params.toString()}`);
      setData(response.data);
      if (selected) setSelected((response.data.rows || []).find((r: any) => r.studentId === selected.studentId) || selected);
    } catch (e: any) { setError(e.message || "Unable to load fee defaulters."); setData(null); }
    finally { setLoading(false); }
  }, [filters, selected?.studentId]);
  useEffect(() => { void load(); }, [load]);
  const set = (key: string, value: any) => { setPrintRows([]); setFilters((v: any) => ({ ...v, [key]: value, page: 1 })); };
  const openStudent = async (row: Defaulter) => {
    setSelected(row); setLedger(null);
    try { const response = await financeApi.getStudentLedger(row.studentId); setLedger(response.data); } catch { setLedger(null); }
  };
  const download = async (format: "pdf" | "xlsx", studentId?: string) => {
    try {
      const params = new URLSearchParams();
      Object.entries({ ...filters, page: undefined, limit: undefined, ...(studentId ? { studentId } : {}) }).forEach(([k,v]) => { if (v !== undefined && v !== "" && v !== "ALL") params.set(k, String(v)); });
      const blob = await privateFile(`/finance/defaulters/export?${params.toString()}&format=${format}`);
      const url = URL.createObjectURL(blob), a = document.createElement("a"); a.href = url; a.download = `fee-defaulters-${filters.asOf}${studentId ? "-student" : ""}.${format}`; a.click(); URL.revokeObjectURL(url);
    } catch (e: any) { setError(e.message || "Unable to export fee defaulters."); }
  };
  const printReport = async () => {
    setError(""); setLoading(true);
    try {
      const query = new URLSearchParams();
      Object.entries({ ...filters, page: 1, limit: 100 }).forEach(([k, v]) => { if (v !== undefined && v !== "" && v !== "ALL") query.set(k, String(v)); });
      const first = (await apiFetch(`/finance/defaulters?${query}`)).data;
      if (first.pagination.total > 5000) throw new Error("Print supports up to 5,000 students. Narrow the filters first.");
      const rows = [...first.rows];
      for (let page = 2; page <= first.pagination.pages; page++) {
        query.set("page", String(page));
        rows.push(...(await apiFetch(`/finance/defaulters?${query}`)).data.rows);
      }
      if (!rows.length) throw new Error("There are no matching defaulter records to print.");
      setPrintRows(rows);
      requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
    } catch (e: any) { setError(e.message || "Unable to prepare the print report."); }
    finally { setLoading(false); }
  };
  const saveFollowUp = async (event: React.FormEvent) => {
    event.preventDefault(); if (!selected || !followUp.note.trim() || saving) return;
    setSaving(true); setError("");
    try {
      await apiFetch(`/finance/defaulters/${selected.studentId}/follow-ups`, { method: "POST", body: JSON.stringify({ ...followUp, contactDate: new Date().toISOString(), nextFollowUpDate: followUp.nextFollowUpDate || undefined }) });
      setFollowUp({ note: "", status: "CONTACTED", nextFollowUpDate: "" }); setNotice("Follow-up recorded."); await load();
      const refreshed = await apiFetch(`/finance/defaulters?${new URLSearchParams({ ...filters, studentId: selected.studentId, page: "1", limit: "1" } as any)}`); if (refreshed.data.rows?.[0]) setSelected(refreshed.data.rows[0]);
    } catch (e: any) { setError(e.message || "Unable to save follow-up."); }
    finally { setSaving(false); }
  };
  const summary = data?.summary || {};
  const cards: Array<[string, string]> = [["Students with outstanding fees", String(summary.studentsWithOutstanding || 0)], ["Total outstanding", `PKR ${pkr(summary.totalOutstanding)}`], ["Overdue amount", `PKR ${pkr(summary.totalOverdue)}`], ["One overdue month", String(summary.oneOverdueMonth || 0)], ["Multiple overdue months", String(summary.multipleOverdueMonths || 0)], ["Partially paid", String(summary.partiallyPaidStudents || 0)], ["Over 90 days overdue", String(summary.longOverdueStudents || 0)], ["Collected today", `PKR ${pkr(summary.collectionsToday)}`]];
  const presets: Array<[string,string]> = [["All outstanding","ALL"],["Overdue only","OVERDUE"],["1 month overdue","1_MONTH"],["2+ months overdue","2_PLUS"],["3+ months overdue","3_PLUS"],["Partially paid","PARTIAL"],["Highest outstanding","HIGHEST"]];

  return <div id="fee-defaulters-workspace" className={`mx-auto max-w-[1500px] space-y-5 pb-12 ${categoryGrouped ? "category-grouped" : ""}`}>
    <header className="flex flex-wrap items-start justify-between gap-3 border-b pb-4"><div><h1 className="text-2xl font-black">Fee Defaulters Report</h1><p className="mt-1 text-sm text-zinc-500">Outstanding balances come from saved challans, evaluated as of the selected school-local date. Current dues are separate from overdue balances.</p></div><div className="flex gap-2"><button onClick={() => void download("pdf")} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold">Download PDF</button><button onClick={() => void download("xlsx")} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold">Export Excel</button><button onClick={() => void printReport()} className="rounded-lg border bg-white px-3 py-2 text-sm font-semibold">Print Report</button></div></header>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <section className="finance-metric-grid">{cards.map(([label,value],index) => <FinanceMetricCard key={label} label={label} value={value} icon={[UsersRound,Banknote,TriangleAlert,CalendarClock,CalendarRange,Clock3,TriangleAlert,CircleDollarSign][index]} tone={index===2||index===6?"danger":index===1?"warning":index===7?"positive":"neutral"} />)}</section>
    <section className="rounded-xl border bg-white p-4 space-y-3"><div className="flex flex-wrap gap-2">{presets.map(([label,value]) => <button key={label} onClick={() => set("status",value)} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${filters.status===value?"bg-school-primary text-white":"bg-zinc-100 text-zinc-700"}`}>{label}</button>)}</div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <label className="grid gap-1 text-xs font-semibold">Search<input className={control} value={filters.search || ""} onChange={e=>set("search",e.target.value)} placeholder="Student, ID, guardian" /></label>
        <label className="grid gap-1 text-xs font-semibold">As of date<input type="date" className={control} value={filters.asOf} onChange={e=>set("asOf",e.target.value)} /></label>
        {branches.length>0 && <label className="grid gap-1 text-xs font-semibold">Branch<select className={control} value={filters.branchId||""} onChange={e=>set("branchId",e.target.value)}><option value="">All accessible branches</option>{branches.map(b=><option key={b._id} value={b._id}>{b.name}</option>)}</select></label>}
        <label className="grid gap-1 text-xs font-semibold">Academic session<select className={control} value={filters.academicSession||""} onChange={e=>set("academicSession",e.target.value)}><option value="">All sessions</option>{sessions.map(s=><option key={s._id} value={s.name}>{s.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-semibold">Class category<select className={control} value={filters.classCategory||""} onChange={e=>set("classCategory",e.target.value)}><option value="">All categories</option>{categories.map(c=><option key={c._id} value={c.name}>{c.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-semibold">Class<select className={control} value={filters.classId||""} onChange={e=>{set("classId",e.target.value);set("sectionId","")}}><option value="">All classes</option>{classes.map(c=><option key={c._id} value={c._id}>{c.name}</option>)}</select></label>
        <label className="grid gap-1 text-xs font-semibold">Section<select disabled={!filters.classId} className={control} value={filters.sectionId||""} onChange={e=>set("sectionId",e.target.value)}><option value="">All sections</option>{sections.map(s=><option key={s._id} value={s._id}>{s.name}</option>)}</select></label>
      </div>
      <details className="group rounded-lg border border-zinc-200 bg-zinc-50 p-3">
        <summary className="cursor-pointer select-none text-sm font-semibold text-zinc-800">Advanced filters <span className="ml-1 text-xs font-normal text-zinc-500">Month, due date, balance, and sorting</span></summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        <label className="grid gap-1 text-xs font-semibold">Fee month<input type="month" className={control} value={filters.month||""} onChange={e=>set("month",e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-semibold">Due from<input type="date" className={control} value={filters.from||""} onChange={e=>set("from",e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-semibold">Due to<input type="date" className={control} value={filters.to||""} onChange={e=>set("to",e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-semibold">Payment status<select className={control} value={filters.status||"ALL"} onChange={e=>set("status",e.target.value)}><option value="ALL">All outstanding</option><option value="OVERDUE">Overdue</option><option value="NOT_YET_DUE">Not yet due</option><option value="PARTIAL">Partially paid</option></select></label>
        <label className="grid gap-1 text-xs font-semibold">Pending months<select className={control} value={filters.pendingMonths||"ALL"} onChange={e=>set("pendingMonths",e.target.value)}><option value="ALL">Any number</option><option value="1">1 month</option><option value="2">2 months</option><option value="2+">2+ months</option><option value="3+">3+ months</option></select></label>
        <label className="grid gap-1 text-xs font-semibold">Minimum overdue days<input type="number" min="0" className={control} value={filters.minOverdueDays||""} onChange={e=>set("minOverdueDays",e.target.value)} placeholder="Any" /></label>
        <label className="grid gap-1 text-xs font-semibold">Minimum outstanding (PKR)<input type="number" min="0" step="0.01" className={control} value={filters.minAmount??""} onChange={e=>set("minAmount",e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-semibold">Maximum outstanding (PKR)<input type="number" min="0" step="0.01" className={control} value={filters.maxAmount??""} onChange={e=>set("maxAmount",e.target.value)} /></label>
        <label className="grid gap-1 text-xs font-semibold">Sort by<select className={control} value={filters.sort||"HIGHEST"} onChange={e=>set("sort",e.target.value)}><option value="HIGHEST">Highest outstanding</option><option value="OLDEST">Oldest due date</option><option value="NAME">Student name</option></select></label>
        </div>
      </details>
      <div className="flex justify-end"><button onClick={()=>setFilters({asOf:todayPK(),status:"ALL",page:1,limit:25,sort:"HIGHEST"})} className="text-sm font-semibold text-zinc-600 underline">Reset filters</button></div>
    </section>
    {categoryGrouped && !loading ? <GroupedFeeDefaultersList rows={data?.rows || []} onDetails={openStudent} summary={summary} /> : loading?<p role="status" className="rounded-xl bg-white p-6 text-sm text-zinc-500">Calculating outstanding balances…</p>:data?.rows?.length?<div className="overflow-x-auto rounded-xl border bg-white"><table className="w-full min-w-[1450px] text-left text-xs"><thead className="bg-zinc-50 uppercase text-zinc-500"><tr>{["Student","Student ID","Category","Class / Section","Roll","Guardian","Session","Last payment","Months","Oldest due","Days overdue","Original outstanding","Late fine","Total outstanding","Status","Actions"].map(v=><th key={v} className="p-3">{v}</th>)}</tr></thead><tbody className="divide-y">{data.rows.map((r:Defaulter)=><tr key={r.studentId} className="hover:bg-zinc-50"><td className="p-3 font-semibold">{r.studentName}</td><td className="p-3">{r.permanentStudentId||r.admissionNumber||"—"}</td><td className="p-3">{r.classCategoryName||"—"}</td><td className="p-3">{r.className}{r.sectionName?` / ${r.sectionName}`:""}</td><td className="p-3">{r.rollNumber||"—"}</td><td className="p-3">{r.guardianName||"—"}{r.guardianContact&&<span className="block text-zinc-500">{r.guardianContact}</span>}</td><td className="p-3">{r.academicSession||"—"}</td><td className="p-3">{r.lastPaymentDate?new Date(r.lastPaymentDate).toLocaleDateString():"—"}</td><td className="p-3">{r.pendingMonths} pending / {r.overdueMonths} overdue</td><td className="p-3">{r.oldestDueDate?new Date(r.oldestDueDate).toLocaleDateString():"—"}</td><td className="p-3">{r.daysOverdue}</td><td className="p-3">PKR {pkr(r.originalOutstanding)}</td><td className="p-3">PKR {pkr(r.applicableLateFine)}</td><td className="p-3 font-bold">PKR {pkr(r.totalOutstanding)}</td><td className="p-3">{r.paymentStatus}</td><td className="p-3"><button onClick={()=>void openStudent(r)} className="font-semibold text-school-primary underline">Details</button></td></tr>)}</tbody></table><footer className="flex items-center justify-between border-t p-3 text-sm"><span>{data.pagination.total} students · Page {data.pagination.page} of {Math.max(1,data.pagination.pages)}</span><div className="flex gap-2"><button disabled={filters.page<=1} onClick={()=>set("page",filters.page-1)} className="rounded border px-3 py-1 disabled:opacity-40">Previous</button><button disabled={filters.page>=data.pagination.pages} onClick={()=>set("page",filters.page+1)} className="rounded border px-3 py-1 disabled:opacity-40">Next</button></div></footer></div>:<div className="rounded-xl border border-dashed bg-white p-10 text-center"><h2 className="font-bold">No students have outstanding fees</h2><p className="mt-1 text-sm text-zinc-500">Zero-balance and fully paid challans are excluded.</p></div>}
    {selected&&<div role="dialog" aria-modal="true" aria-label={`${selected.studentName} outstanding statement`} className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={e=>{if(e.target===e.currentTarget)setSelected(null)}}><aside className="h-full w-full max-w-2xl overflow-y-auto bg-white p-5 shadow-xl"><header className="flex justify-between gap-3"><div><h2 className="text-xl font-bold">{selected.studentName}</h2><p className="mt-1 text-sm text-zinc-500">{selected.className}{selected.sectionName?` · ${selected.sectionName}`:""} · {selected.rollNumber}</p></div><button aria-label="Close details" onClick={()=>setSelected(null)} className="h-9 rounded-lg border px-3">Close</button></header><div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-zinc-50 p-4 text-sm"><span>Current structure</span><strong>{selected.feeStructureTitle||"Student assignment"}</strong><span>Total outstanding</span><strong>PKR {pkr(selected.totalOutstanding)}</strong><span>Original balance</span><strong>PKR {pkr(selected.originalOutstanding)}</strong><span>Applicable late fines</span><strong>PKR {pkr(selected.applicableLateFine)}</strong></div><div className="mt-4 flex flex-wrap gap-2"><a href={`/finance/collection?studentId=${selected.studentId}`} className="rounded-lg bg-school-primary px-3 py-2 text-sm font-semibold text-white">Open fee collection</a><button onClick={()=>void download("pdf",selected.studentId)} className="rounded-lg border px-3 py-2 text-sm font-semibold">Print outstanding statement</button></div><h3 className="mt-6 font-bold">Month-wise challans</h3><div className="mt-2 space-y-2">{selected.challans.map((c:any)=><article key={c._id} className="rounded-lg border p-3 text-sm"><div className="flex justify-between gap-2"><strong>{c.month} · {c.challanNumber}</strong><span>{c.isOverdue?`${c.daysOverdue} days overdue`:"Not yet due"}</span></div><p className="mt-1 text-xs text-zinc-500">Due {new Date(c.dueDate).toLocaleDateString()} · {c.status}{c.lateFineWaived||c.lateFineWaivedAt?" · Fine waived":""}</p><div className="mt-2 grid grid-cols-3 gap-2 text-xs"><span>Outstanding PKR {pkr(c.remainingAmountPKR)}</span><span>Fine PKR {pkr(c.lateFinePKR)}</span><span>Payable PKR {pkr(c.currentPayablePKR)}</span></div><p className="mt-1 text-xs text-zinc-500">Paid PKR {pkr(c.paidAmountPKR)} · Discount/concession PKR {pkr(c.feeBreakdown?.discount)}</p></article>)}</div><h3 className="mt-6 font-bold">Payment history</h3>{ledger?.payments?.length?<div className="mt-2 space-y-2">{ledger.payments.map((p:any)=><p key={p._id} className="rounded border p-2 text-sm">{new Date(p.paidAt).toLocaleDateString()} · PKR {pkr(p.amountPKR)} · {p.paymentMethod} · {p.receiptNumber}</p>)}</div>:<p className="mt-2 text-sm text-zinc-500">No recorded payments for these challans.</p>}<h3 className="mt-6 font-bold">Follow-up history</h3>{selected.followUps?.length?selected.followUps.map((f:any)=><article key={f._id} className="mt-2 rounded border p-3 text-sm"><p>{new Date(f.contactDate).toLocaleString()} · <strong>{f.status}</strong> · {f.createdByName}</p><p className="mt-1">{f.note}</p>{f.nextFollowUpDate&&<p className="mt-1 text-xs text-zinc-500">Next follow-up: {new Date(f.nextFollowUpDate).toLocaleDateString()}</p>}</article>):<p className="mt-2 text-sm text-zinc-500">No follow-ups recorded.</p>}<form onSubmit={saveFollowUp} className="mt-4 space-y-3 rounded-xl border bg-zinc-50 p-4"><h3 className="font-bold">Record a follow-up</h3><label className="grid gap-1 text-xs font-semibold">Status<select className={control} value={followUp.status} onChange={e=>setFollowUp({...followUp,status:e.target.value})}>{["CONTACTED","PROMISED","FOLLOW_UP","OPEN","RESOLVED"].map(v=><option key={v}>{v}</option>)}</select></label><label className="grid gap-1 text-xs font-semibold">Note<textarea required maxLength={2000} className={control} rows={3} value={followUp.note} onChange={e=>setFollowUp({...followUp,note:e.target.value})} placeholder="Record the contact outcome or next agreed action" /></label><label className="grid gap-1 text-xs font-semibold">Next follow-up date<input type="date" className={control} value={followUp.nextFollowUpDate} onChange={e=>setFollowUp({...followUp,nextFollowUpDate:e.target.value})}/></label><button disabled={saving} className="rounded-lg bg-school-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving?"Saving…":"Save follow-up"}</button></form></aside></div>}
    {printRows.length > 0 && <div id="fee-defaulters-print" className="hidden print:block"><h1>Acadivo · Fee Defaulters Report</h1><p>As of {filters.asOf} · Asia/Karachi · Outstanding is unpaid balance; overdue is past due date.</p><p>Students: {printRows.length} · Total outstanding: PKR {pkr(printRows.reduce((n,r)=>n+Number(r.totalOutstanding||0),0))}</p><table><thead><tr>{["Student Name","Student ID","Class Category","Class","Section","Roll Number","Guardian Name","Pending Fee Months","Oldest Due Date","Days Overdue","Original Outstanding (PKR)","Applicable Late Fines (PKR)","Total Outstanding (PKR)","Last Payment Date","Payment Status"].map(x=><th key={x}>{x}</th>)}</tr></thead><tbody>{printRows.map((r:any)=><tr key={r.studentId}><td>{r.studentName}</td><td>{r.permanentStudentId||""}</td><td>{r.classCategoryName}</td><td>{r.className}</td><td>{r.sectionName}</td><td>{r.rollNumber}</td><td>{r.guardianName}</td><td>{r.pendingMonths}</td><td>{r.oldestDueDate?new Date(r.oldestDueDate).toLocaleDateString():""}</td><td>{r.daysOverdue}</td><td>{pkr(r.originalOutstanding)}</td><td>{pkr(r.applicableLateFine)}</td><td>{pkr(r.totalOutstanding)}</td><td>{r.lastPaymentDate?new Date(r.lastPaymentDate).toLocaleDateString():""}</td><td>{r.paymentStatus}</td></tr>)}</tbody></table></div>}
    {categoryGrouped && printRows.length > 0 && <DefaulterPrintGroups rows={printRows} asOf={filters.asOf} />}
    <style jsx global>{`@media print { body * { visibility: hidden !important; } #fee-defaulters-print, #fee-defaulters-print * { visibility: visible !important; } #fee-defaulters-workspace.category-grouped #fee-defaulters-print { display: none !important; visibility: hidden !important; } #fee-defaulters-print { display: block !important; position: absolute; inset: 0; padding: 10mm; color: #111; background: #fff; font: 8pt Arial, sans-serif; } #fee-defaulters-print h1 { font-size: 16pt; margin-bottom: 4mm; } #fee-defaulters-print p { margin: 2mm 0; } #fee-defaulters-print table { width: 100%; border-collapse: collapse; } #fee-defaulters-print th, #fee-defaulters-print td { border: 1px solid #555; padding: 3px; overflow-wrap: anywhere; } #fee-defaulters-print thead { display: table-header-group; } #fee-defaulters-print tr { break-inside: avoid; } #fee-defaulters-grouped-print, #fee-defaulters-grouped-print * { visibility: visible !important; } #fee-defaulters-grouped-print { display: block !important; position: absolute; inset: 0; padding: 10mm; color: #111; background: #fff; font: 8pt Arial, sans-serif; } #fee-defaulters-grouped-print h2 { font-size: 16pt; } #fee-defaulters-grouped-print h3 { margin-top: 5mm; font-size: 11pt; break-after: avoid; } #fee-defaulters-grouped-print table { width: 100%; border-collapse: collapse; } #fee-defaulters-grouped-print th, #fee-defaulters-grouped-print td { border: 1px solid #555; padding: 3px; overflow-wrap: anywhere; } #fee-defaulters-grouped-print thead { display: table-header-group; } #fee-defaulters-grouped-print tr { break-inside: avoid; } @page { size: A4 landscape; margin: 8mm; } }`}</style>
  </div>;
}
function GroupedFeeDefaultersList({ rows, onDetails, summary }: { rows: any[]; onDetails: (row: any) => void; summary: any }) {
  const groups = [...new Set(rows.map((row) => row.classCategoryName || "Uncategorized"))].sort((a, b) => a === "Uncategorized" ? 1 : b === "Uncategorized" ? -1 : a.localeCompare(b)).map((category) => {
    const categoryRows = rows.filter((row) => (row.classCategoryName || "Uncategorized") === category);
    return { category, rows: categoryRows, total: categoryRows.reduce((sum, row) => sum + Number(row.totalOutstanding || 0), 0) };
  });
  if (!rows.length) return <div className="rounded-xl border border-dashed bg-white p-10 text-center"><h2 className="font-bold">No students have outstanding fees</h2><p className="mt-1 text-sm text-zinc-500">Zero-balance and fully paid challans are excluded.</p></div>;
  return <div className="min-w-0 space-y-4"><div className="rounded-lg border bg-white p-3 text-xs text-zinc-600">Grouped by the student&apos;s recorded class category. Rows and category subtotals reflect this page; the grand outstanding total reflects all filtered pages.</div>{groups.map((group) => <section key={group.category} className="min-w-0 overflow-hidden rounded-xl border bg-white"><h2 className="border-b bg-zinc-50 px-4 py-3 text-sm font-bold">{group.category} — FEE DEFAULTERS <span className="font-normal">({group.rows.length} on this page)</span></h2><TableScroll label={`${group.category} fee defaulters`}><table className="w-full min-w-[1400px] text-left text-xs"><thead className="bg-zinc-50 uppercase text-zinc-500"><tr>{["Student","Student ID","Class","Section","Roll","Guardian","Session","Last payment","Months pending / overdue","Oldest due","Days overdue","Original outstanding","Late fines","Total outstanding","Payment status","Actions"].map((name)=><th key={name} className="p-3">{name}</th>)}</tr></thead><tbody className="divide-y">{group.rows.map((r:any)=><tr key={r.studentId} className="hover:bg-zinc-50"><td className="p-3 font-semibold">{r.studentName}</td><td className="p-3">{r.permanentStudentId||r.admissionNumber||"—"}</td><td className="p-3">{r.className||"—"}</td><td className="p-3">{r.sectionName||"—"}</td><td className="p-3">{r.rollNumber||"—"}</td><td className="p-3">{r.guardianName||"—"}</td><td className="p-3">{r.academicSession||"—"}</td><td className="p-3">{r.lastPaymentDate?new Date(r.lastPaymentDate).toLocaleDateString():"—"}</td><td className="p-3">{r.pendingMonths} / {r.overdueMonths}</td><td className="p-3">{r.oldestDueDate?new Date(r.oldestDueDate).toLocaleDateString():"—"}</td><td className="p-3">{r.daysOverdue}</td><td className="p-3">PKR {pkr(r.originalOutstanding)}</td><td className="p-3">PKR {pkr(r.applicableLateFine)}</td><td className="p-3 font-bold">PKR {pkr(r.totalOutstanding)}</td><td className="p-3">{r.paymentStatus}</td><td className="p-3"><button onClick={()=>onDetails(r)} className="font-semibold text-school-primary underline">Details</button></td></tr>)}</tbody><tfoot className="border-t bg-zinc-50 font-semibold"><tr><td colSpan={13} className="p-3 text-right">{group.category} page subtotal</td><td className="p-3">PKR {pkr(group.total)}</td><td colSpan={2}/></tr></tfoot></table></TableScroll></section>)}<p className="rounded-lg border bg-white p-3 text-right text-sm font-bold">Grand outstanding total: PKR {pkr(summary.totalOutstanding)}</p></div>;
}
function DefaulterPrintGroups({ rows, asOf }: { rows: any[]; asOf: string }) {
  return <GroupedDefaulterPrint rows={rows} asOf={asOf} />;
}
function GroupedDefaulterPrint({ rows, asOf }: { rows: any[]; asOf: string }) {
  const groups = [...new Set(rows.map((row) => row.classCategoryName || "Uncategorized"))].sort((a, b) => a === "Uncategorized" ? 1 : b === "Uncategorized" ? -1 : a.localeCompare(b));
  return <div id="fee-defaulters-grouped-print" className="hidden print:block">
    <h2>Acadivo · Fee Defaulters Report</h2>
    <p>As of {asOf || "selected as-of date"} · Outstanding is unpaid balance; overdue is past the applicable due date.</p>
    <p>Students: {rows.length} · Grand outstanding total: PKR {pkr(rows.reduce((sum, row) => sum + Number(row.totalOutstanding || 0), 0))}</p>
    {groups.map((category) => {
      const categoryRows = rows.filter((r) => (r.classCategoryName || "Uncategorized") === category);
      const total = categoryRows.reduce((sum, row) => sum + Number(row.totalOutstanding || 0), 0);
      return <section key={category}>
        <h3>{category} — FEE DEFAULTERS · {categoryRows.length} students</h3>
        <table><thead><tr>{["Student Name","Student ID","Class","Section","Roll Number","Guardian Name","Academic Session","Last Payment Date","Pending Fee Months","Oldest Due Date","Days Overdue","Original Outstanding (PKR)","Applicable Late Fines (PKR)","Total Outstanding (PKR)","Payment Status"].map((x)=><th key={x}>{x}</th>)}</tr></thead>
          <tbody>{categoryRows.map((r:any)=><tr key={r.studentId}><td>{r.studentName}</td><td>{r.permanentStudentId||""}</td><td>{r.className||""}</td><td>{r.sectionName||""}</td><td>{r.rollNumber||""}</td><td>{r.guardianName||""}</td><td>{r.academicSession||""}</td><td>{r.lastPaymentDate?new Date(r.lastPaymentDate).toLocaleDateString():""}</td><td>{r.pendingMonths}</td><td>{r.oldestDueDate?new Date(r.oldestDueDate).toLocaleDateString():""}</td><td>{r.daysOverdue}</td><td>{pkr(r.originalOutstanding)}</td><td>{pkr(r.applicableLateFine)}</td><td>{pkr(r.totalOutstanding)}</td><td>{r.paymentStatus}</td></tr>)}</tbody>
        </table>
        <p>{category} outstanding subtotal: PKR {pkr(total)}</p>
      </section>;
    })}
  </div>;
}
