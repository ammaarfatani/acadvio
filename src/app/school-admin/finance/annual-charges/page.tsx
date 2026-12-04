"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { financeApi } from "@/lib/financeApi";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { useAuth } from "@/lib/auth-context";

const frequencies = new Set(["ANNUALLY", "ONE_TIME"]);
const money = (value: number) => `PKR ${Number(value || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function AnnualChargesPage() {
  const { user } = useAuth();
  const canAssign = Boolean(user?.permissions?.includes("fees.update"));
  const [sessions, setSessions] = useState<any[]>([]);
  const [structures, setStructures] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [structureId, setStructureId] = useState("");
  const [componentId, setComponentId] = useState("");
  const [classId, setClassId] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("ALL");
  const [rows, setRows] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>({});
  const [preview, setPreview] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const selectedStructure = structures.find((row) => row._id === structureId);
  const eligibleComponents = useMemo(() => (selectedStructure?.customCharges || []).filter((row: any) => frequencies.has(row.billingFrequency || "MONTHLY")), [selectedStructure]);
  const assignmentMissing = !sessionId ? "Select an academic session." : !structureId ? "Select the fee structure that contains the charge." : !eligibleComponents.length ? "No annual or one-time component is configured on this structure. Add one under Fee Structures before generating." : !componentId ? "Select an annual or one-time charge component." : "";

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [sessionResult, structureResult, classResult, chargeResult]: any[] = await Promise.all([
        schoolAdminApi.getAcademicSessions(), financeApi.getFeeStructures(), financeApi.getClasses(),
        financeApi.getAnnualCharges({ academicSessionId: sessionId || undefined, paymentStatus: status, search: search || undefined, limit: 200 }),
      ]);
      const nextSessions = sessionResult?.data || [];
      setSessions(nextSessions); setStructures(structureResult?.data || []); setClasses(classResult?.data || []);
      if (!sessionId) setSessionId(nextSessions.find((item: any) => item.isCurrent)?._id || nextSessions[0]?._id || "");
      setRows(chargeResult?.data?.rows || []); setSummary(chargeResult?.data?.summary || {});
    } catch (e: any) { setError(e?.message || "Unable to load annual charges."); }
    finally { setLoading(false); }
  }, [sessionId, status, search]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { setComponentId(""); setPreview(null); }, [structureId]);

  const assignmentPayload = () => ({
    academicSessionId: sessionId,
    feeStructureId: structureId,
    feeComponentId: componentId,
    ...(classId && selectedStructure?.classScope === "ALL" ? { classIds: [classId] } : {}),
  });

  async function prepareAssignment() {
    setError(""); setNotice(""); setPreview(null);
    try { const result: any = await financeApi.previewAnnualChargeAssignment(assignmentPayload()); setPreview(result?.data || null); }
    catch (e: any) { setError(e?.message || "Unable to prepare assignment preview."); }
  }

  async function assign() {
    if (!preview || !window.confirm(`Assign ${preview.chargeName} to ${preview.newAssignments} eligible students for ${money(preview.totalNewPayablePKR)}?`)) return;
    setSaving(true); setError("");
    try {
      const result: any = await financeApi.assignAnnualCharges(assignmentPayload());
      const assigned = Number(result?.data?.assigned || 0);
      setNotice(assigned > 0 ? `${assigned} charge obligation(s) assigned. Existing obligations were retained.` : "All eligible students already have a verified charge obligation for this session."); setPreview(null); await load();
    } catch (e: any) { setError(e?.message || "Unable to assign charges."); }
    finally { setSaving(false); }
  }

  function exportRows() {
    const columns = ["rollNumber", "studentName", "classAndSection", "chargeName", "originalAmountPKR", "concessionAmountPKR", "netPayablePKR", "paidAmountPKR", "outstandingAmountPKR", "dueDate", "paymentStatus"];
    const quote = (value: any) => `"${String(value ?? "").replaceAll('"', '""')}"`;
    const data = [columns.join(","), ...rows.map((row) => [row.student?.rollNumber, row.student?.name, [row.student?.className, row.student?.sectionName].filter(Boolean).join(" / "), row.chargeName, row.originalAmountPKR, Number(row.scholarshipAmountPKR || 0) + Number(row.concessionAmountPKR || 0), row.netPayablePKR, row.paidAmountPKR, row.outstandingAmountPKR, row.dueDate ? new Date(row.dueDate).toLocaleDateString() : "", row.paymentStatus].map(quote).join(","))].join("\r\n");
    const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" })); link.download = "annual-one-time-charges.csv"; link.click(); URL.revokeObjectURL(link.href);
  }

  return <main className="min-w-0 space-y-5 p-4 sm:p-6">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-bold text-zinc-900">Annual &amp; One-Time Charges</h1><p className="mt-1 text-sm text-zinc-500">Manage original non-monthly charge obligations for this school.</p></div><div className="flex flex-wrap gap-2"><a href="/school-admin/finance/structures" className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 hover:bg-red-100">Configure Charges</a>{canAssign && <button type="button" onClick={() => document.getElementById("annual-charge-assignment")?.scrollIntoView({ behavior: "smooth", block: "center" })} className="inline-flex items-center gap-2 rounded-lg bg-school-primary px-3 py-2 text-sm font-semibold text-white">Generate Annual Charges</button>}<button type="button" onClick={exportRows} disabled={!rows.length} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50"><Download size={16}/>Export visible records</button><button type="button" onClick={() => void load()} className="inline-flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm font-semibold"><RefreshCw size={16}/>Refresh</button></div></header>
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}{notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <section aria-label="Charge totals" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[["Total assigned",summary.totalAssignedPKR],["Total collected",summary.totalCollectedPKR],["Total outstanding",summary.totalOutstandingPKR],["Collection rate",`${Number(summary.collectionRate || 0).toFixed(2)}%`]].map(([label,value]: any)=><article key={label} className="rounded-xl border bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{label}</p><p className="mt-2 text-xl font-bold text-zinc-900">{typeof value === "number" ? money(value) : value || (label === "Collection rate" ? "0.00%" : money(0))}</p></article>)}</section>
    {canAssign && <section id="annual-charge-assignment" className="rounded-xl border bg-white p-4 sm:p-5"><div className="mb-3"><h2 className="font-bold">Generate Annual Charges</h2><p className="mt-1 text-xs text-zinc-500">Assignment creates one authoritative obligation per student and billing occurrence. Duplicate requests are ignored.</p></div><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"><label className="grid gap-1 text-xs font-semibold">Academic session<select className="rounded-lg border p-2 text-sm" value={sessionId} onChange={(event)=>{setSessionId(event.target.value);setPreview(null);}}><option value="">Select session</option>{sessions.map((item)=><option value={item._id} key={item._id}>{item.name}</option>)}</select></label><label className="grid gap-1 text-xs font-semibold">Fee structure<select className="rounded-lg border p-2 text-sm" value={structureId} onChange={(event)=>setStructureId(event.target.value)}><option value="">Select structure</option>{structures.map((item)=><option value={item._id} key={item._id}>{item.title} · {item.classScope === "ALL" ? "All classes" : item.className}</option>)}</select></label><label className="grid gap-1 text-xs font-semibold">Charge component<select className="rounded-lg border p-2 text-sm" value={componentId} onChange={(event)=>{setComponentId(event.target.value);setPreview(null);}}><option value="">Select annual or one-time charge</option>{eligibleComponents.map((item: any)=><option value={item._id} key={item._id}>{item.label} · {item.billingFrequency || "MONTHLY"} · {money(item.amount)}</option>)}</select></label>{selectedStructure?.classScope === "ALL" && <label className="grid gap-1 text-xs font-semibold">Class scope<select className="rounded-lg border p-2 text-sm" value={classId} onChange={(event)=>setClassId(event.target.value)}><option value="">All eligible classes</option>{classes.map((item)=><option value={item._id} key={item._id}>{item.name}</option>)}</select></label>}</div><div className="mt-3 flex flex-wrap items-center gap-3"><p role="status" className="text-xs text-amber-800">{assignmentMissing}</p><button type="button" title={assignmentMissing || "Preview eligible student assignments"} disabled={!sessionId || !structureId || !componentId} onClick={()=>void prepareAssignment()} className="rounded-lg bg-school-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Preview assignment</button>{preview && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-zinc-50 px-3 py-2 text-sm"><span>Eligible <b>{preview.totalEligibleStudents}</b></span>{preview.reconciliationRequired ? <span className="text-red-700">Needs review <b>{Number(preview.inconsistentExisting || 0) + Number(preview.historicalChargesNeedReview || 0)}</b>{Number(preview.historicalChargesNeedReview || 0) > 0 && <small className="ml-1">(historical challans)</small>}</span> : <span>Already assigned <b>{preview.alreadyAssigned}</b></span>}<span>New <b>{preview.newAssignments}</b></span><span>New payable <b>{money(preview.totalNewPayablePKR)}</b></span>{preview.newAssignments === 0 && !preview.reconciliationRequired && <button type="button" onClick={() => document.getElementById("annual-charge-records")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="rounded-md border px-3 py-1.5 text-xs font-semibold">View assigned records</button>}<button type="button" disabled={saving || !preview.newAssignments || preview.reconciliationRequired} onClick={()=>void assign()} className="rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">{saving ? "Assigning…" : "Confirm assignment"}</button></div>}</div></section>}
    <section className="flex flex-wrap gap-2 rounded-xl border bg-white p-3"><label className="grid gap-1 text-xs font-semibold">Session<select className="min-w-44 rounded-lg border p-2 text-sm" value={sessionId} onChange={(event)=>setSessionId(event.target.value)}><option value="">All sessions</option>{sessions.map((item)=><option value={item._id} key={item._id}>{item.name}</option>)}</select></label><label className="grid gap-1 text-xs font-semibold">Status<select className="min-w-36 rounded-lg border p-2 text-sm" value={status} onChange={(event)=>setStatus(event.target.value)}>{["ALL","NOT_DUE","UNPAID","PARTIAL","PAID","WAIVED","OVERDUE"].map((value)=><option key={value}>{value}</option>)}</select></label><label className="grid min-w-56 flex-1 gap-1 text-xs font-semibold">Student or charge search<input className="rounded-lg border p-2 text-sm" value={search} onChange={(event)=>setSearch(event.target.value)} placeholder="Name, student ID, roll no. or charge" /></label></section>
    <section id="annual-charge-records" className="min-w-0 overflow-hidden rounded-xl border bg-white"><div className="overflow-x-auto"><table className="w-full min-w-[1450px] border-collapse text-left text-sm"><thead className="bg-zinc-50 text-xs uppercase text-zinc-500"><tr>{["Roll number","Student name","Class / section","Charge","Original","Concession","Net payable","Paid","Outstanding","Due date","Status","Assigned / review"].map((title)=><th key={title} className="whitespace-nowrap px-3 py-3">{title}</th>)}</tr></thead><tbody className="divide-y">{loading ? <tr><td colSpan={12} className="p-8 text-center text-zinc-500">Loading charge obligations…</td></tr> : !rows.length ? <tr><td colSpan={12} className="p-8 text-center text-zinc-500">No annual or one-time charge obligations found.</td></tr> : rows.map((row)=><tr key={row._id} className="hover:bg-zinc-50"><td className="whitespace-nowrap px-3 py-3">{row.student?.rollNumber || "—"}</td><td className="min-w-56 px-3 py-3 font-semibold">{row.student?.name || "Student unavailable"}<span className="block text-xs font-normal text-zinc-500">{row.student?.studentId || ""}</span></td><td className="whitespace-nowrap px-3 py-3">{[row.student?.className,row.student?.sectionName].filter(Boolean).join(" / ") || "—"}</td><td className="min-w-48 px-3 py-3">{row.chargeName}<span className="block text-xs text-zinc-500">{row.billingFrequency?.replaceAll("_"," ")} · {row.academicSessionName}</span></td>{[row.originalAmountPKR,Number(row.scholarshipAmountPKR||0)+Number(row.concessionAmountPKR||0),row.netPayablePKR,row.paidAmountPKR,row.outstandingAmountPKR].map((value:any,index)=><td className="whitespace-nowrap px-3 py-3 tabular-nums" key={index}>{money(value)}</td>)}<td className="whitespace-nowrap px-3 py-3">{row.dueDate ? new Date(row.dueDate).toLocaleDateString() : "—"}</td><td className="whitespace-nowrap px-3 py-3"><span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs font-semibold">{row.paymentStatus}</span></td><td className="whitespace-nowrap px-3 py-3">{row.createdAt ? new Date(row.createdAt).toLocaleDateString() : "—"}{row.sessionMetadataMismatch && <span className="ml-2 rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-900" title="Session metadata differs from the selected session; reconcile before changing this record.">Review metadata</span>}</td></tr>)}</tbody></table></div></section>
  </main>;
}
