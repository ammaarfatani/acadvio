"use client";
import {RecordFilters, matchesRecordSearch} from "@/components/RecordFilters";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { FileSpreadsheet, Plus, X } from "lucide-react";
import { financeApi } from "@/lib/financeApi";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { BulkImportModal } from "@/components/BulkImportModal";
import { FEE_BILLING_FREQUENCIES, FeeBillingFrequency } from "@/lib/fee-frequency";

const billingMonths = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthlyTotalOf = (data: any = {}, charges: any[] = []) => Math.max(0,
  ["tuitionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"].reduce((sum, key) => sum + Number(data[key] || 0), 0) +
  charges.filter((charge) => (charge.billingFrequency || "MONTHLY") === "MONTHLY").reduce((sum, charge) => sum + Number(charge.amount || 0), 0) - Number(data.defaultDiscount || 0),
);

export default function FeeStructuresPage() {
  const { user } = useAuth();
  const [editing, setEditing] = useState<any>(null);
  const [customCharges, setCustomCharges] = useState<Array<{ label: string; amount: number; billingFrequency?: FeeBillingFrequency; billingMonth?: number; billingMonths?: number[]; componentType?: "LAB_FEE" | "ANNUAL_CHARGE" | "OTHER" }>>([]);
  const [policy, setPolicy] = useState<any>({ model: "DISABLED", type: "FIXED", amount: 0, dailyRate: 0, graceDays: 0, maxFineCap: 0, stages: [] });
  const [early, setEarly] = useState<any>({ enabled: false, type: "FIXED", amount: 0, cutoffDaysBeforeDue: 0 });
  const [search,setSearch]=useState(""),[filterClass,setFilterClass]=useState(""),[filterSession,setFilterSession]=useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [structures, setStructures] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [classScope, setClassScope] = useState<"SPECIFIC" | "ALL">("SPECIFIC");
  const [formDirty, setFormDirty] = useState(false);
  const [sessions, setSessions] = useState<any[]>([]);
  const [monthlyTotal, setMonthlyTotal] = useState(0);

  useEffect(() => {
    schoolAdminApi.getAcademicSessions().then((r: any) => setSessions(r.data || [])).catch(() => setSessions([]));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [structureRes, classRes] = await Promise.all([
        financeApi.getFeeStructures(),
        financeApi.getClasses(),
      ]);
      setStructures(structureRes?.data || []);
      setClasses(classRes?.data || []);
    } catch (e: any) {
      setError(e?.message || "Unable to load fee structures.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    setError("");
    const linkedClass = classes.find((c) => c._id === form.get("classId"));
    try {
      const payload = {
        customCharges, lateFeeFinePolicy: policy, earlyPaymentDiscount: early,
        admissionFee: Number(form.get("admissionFee") || 0),
        defaultDiscount: Number(form.get("defaultDiscount") || 0),
        academicSession: String(form.get("academicSession") || ""),
        title: form.get("title"),
        classScope,
        ...(classScope === "ALL" ? {} : { classId: linkedClass?._id, className: linkedClass?.name }),
        dueDateDay: form.get("dueDateDay") ? Number(form.get("dueDateDay")) : undefined,
        tuitionFee: Number(form.get("tuitionFee")),
        examFee: Number(form.get("examFee") || 0),
        transportFee: Number(form.get("transportFee") || 0),
        libraryFee: Number(form.get("libraryFee") || 0),
        computerFee: Number(form.get("computerFee") || 0),
        otherCharges: Number(form.get("otherCharges") || 0),
      };
      if (editing) await apiFetch(`/finance/structures/${editing._id}`, { method: "PUT", body: JSON.stringify(payload) });
      else await financeApi.createFeeStructure(payload);
      formElement.reset(); setEditing(null); setCustomCharges([]); setClassScope("SPECIFIC"); setModalOpen(false); setFormDirty(false);
      setNotice("Fee structure saved. Issued challans retain their original amounts.");
      await load();
    } catch (e: any) {
      setError(e?.message || "Unable to create fee structure.");
    } finally {
      setSaving(false);
    }
  }

  const filteredStructures=structures.filter(s=>matchesRecordSearch([s.title,s.className,s.sectionName,s.academicSession],search)&&(!filterClass||s.className===filterClass)&&(!filterSession||s.academicSession===filterSession));
  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {bulkOpen && (
        <BulkImportModal
          entity="feeStructures"
          onClose={() => setBulkOpen(false)}
          onImported={load}
        />
      )}

      <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black">Fee Structures</h1>
          <p className="mt-1 text-sm text-zinc-500">
            Create named fee structures and assign them to individual students.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {user?.permissions?.includes("fees.update") && <button type="button" onClick={() => { setEditing(null); setCustomCharges([]); setMonthlyTotal(0); setPolicy({ model: "DISABLED", type: "FIXED", amount: 0, dailyRate: 0, graceDays: 0, maxFineCap: 0, stages: [] }); setEarly({ enabled: false, type: "FIXED", amount: 0, cutoffDaysBeforeDue: 0 }); setClassScope("SPECIFIC"); setFormDirty(false); setModalOpen(true); }} className="inline-flex items-center gap-2 rounded-xl bg-school-primary px-4 py-2.5 text-sm font-bold text-white shadow-sm hover:opacity-90"><Plus size={16} />Create Fee Structure</button>}
          <button type="button" onClick={() => setBulkOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 shadow-sm hover:bg-zinc-50"><FileSpreadsheet size={15} className="text-emerald-600" />Bulk Upload Structures</button>
        </div>
      </header>
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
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
      {modalOpen && user?.permissions?.includes("fees.update") && <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); if (!formDirty || window.confirm("Discard unsaved fee structure changes?")) { setModalOpen(false); setEditing(null); setFormDirty(false); } } }} onMouseDown={(e) => { if (e.target === e.currentTarget && (!formDirty || window.confirm("Discard unsaved fee structure changes?"))) { setModalOpen(false); setEditing(null); setFormDirty(false); } }}>
      <section role="dialog" aria-modal="true" aria-labelledby="fee-structure-modal-title" className="flex max-h-[95dvh] min-h-0 w-full max-w-5xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl">
      <header className="flex shrink-0 items-start justify-between border-b px-5 py-4 sm:px-7"><div><h2 id="fee-structure-modal-title" className="text-lg font-bold text-zinc-900">{editing ? "Edit Fee Structure" : "Create Fee Structure"}</h2><p className="mt-1 text-sm text-zinc-500">Set monthly fees, one-time charges, and payment policies for this structure.</p></div><button type="button" aria-label="Close dialog" onClick={() => { if (!formDirty || window.confirm("Discard unsaved fee structure changes?")) { setModalOpen(false); setEditing(null); setFormDirty(false); } }} className="rounded-lg p-2 text-zinc-500 hover:bg-zinc-100"><X size={18} /></button></header>
      {editing && <p className="border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900 sm:px-7">Changes apply to future assignments and challans. Previously issued challans and collection records keep their saved amounts and details.</p>}
      <form
        id="fee-structure-form"
        key={editing?._id || "new"}
        onSubmit={create}
        onChange={(event) => {
          setFormDirty(true);
          const values = new FormData(event.currentTarget);
          const fixed = ["tuitionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"].reduce((sum, key) => sum + Number(values.get(key) || 0), 0);
          const custom = customCharges.reduce((sum, _charge, index) => sum + ((values.get(`customFrequency_${index}`) || "MONTHLY") === "MONTHLY" ? Number(values.get(`customAmount_${index}`) || 0) : 0), 0);
          setMonthlyTotal(Math.max(0, fixed + custom - Number(values.get("defaultDiscount") || 0)));
        }}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-7"
      >
        {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <section className="space-y-4"><div><h3 className="text-sm font-bold text-zinc-900">Basic Information</h3><p className="mt-1 text-xs text-zinc-500">Name this structure and choose where it can be assigned.</p></div><div className="grid gap-4 md:grid-cols-2">
        <label className="grid gap-1 text-sm font-semibold">
          Fee Structure Name *
          <input
            defaultValue={editing?.title || ""}
            name="title"
            required
            placeholder="e.g., Standard Fee, Concession Fee"
            className="h-10 w-full rounded-lg border border-zinc-300 px-3 font-normal outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
          />
        </label>
        <label className="grid gap-1 text-sm font-semibold">
          Academic Session *
          <select
            defaultValue={editing?.academicSession || ""}
            name="academicSession"
            required
            className="h-10 w-full rounded-lg border border-zinc-300 px-3 font-normal outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
          >
            <option value="">Select academic session</option>
            {sessions.map((s) => <option key={s._id} value={s.name}>{s.name}{s.isCurrent ? " · Current" : ""}</option>)}
          </select>
        </label>
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-4"><h4 className="text-sm font-semibold text-zinc-800">Class Applicability</h4><p className="mt-1 text-xs text-zinc-500">Choose which classes can use this structure. Student assignments remain explicit.</p><div className="mt-3 flex flex-wrap gap-x-6 gap-y-3 text-sm"><label className="flex items-center gap-2"><input type="radio" name="classScope" checked={classScope === "SPECIFIC"} onChange={() => { setClassScope("SPECIFIC"); setFormDirty(true); }} />Specific class</label><label className="flex items-center gap-2"><input type="radio" name="classScope" checked={classScope === "ALL"} onChange={() => { setClassScope("ALL"); setFormDirty(true); }} />All classes</label></div>{classScope === "ALL" ? <p className="mt-3 text-xs text-red-800">Available to students across this school.</p> : <label className="mt-3 grid gap-1 text-sm font-semibold">Class *<select required defaultValue={editing?.classScope === "ALL" ? "" : editing?.classId || ""} name="classId" className="h-10 w-full rounded-lg border border-zinc-300 bg-white px-3 font-normal"><option value="">Select class</option>{classes.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}</select></label>}</div></div></section>
        <section className="space-y-4"><div><h3 className="text-sm font-bold text-zinc-900">Monthly Fee Components <span className="font-normal text-zinc-500">(PKR)</span></h3><p className="mt-1 text-xs text-zinc-500">Annual and admission charges are kept separate from the recurring total.</p></div><div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["tuitionFee", "Tuition fee *", true],
          ["examFee", "Exam fee"],
          ["transportFee", "Transport"],
          ["libraryFee", "Library"],
          ["computerFee", "Computer"],
          ["otherCharges", "Other charges"],
        ].map(([name, label, required]) => (
          <label
            key={String(name)}
            className="grid gap-1.5 text-sm font-semibold"
          >
            {String(label)}
            <input
              name={String(name)}
              type="number"
              min="0"
              step="0.01"
              required={Boolean(required)}
              defaultValue={editing?.[String(name)] ?? (required ? undefined : 0)}
              placeholder={String(name) === "tuitionFee" ? "Enter monthly tuition fee" : "0.00"}
              className="h-10 w-full rounded-lg border border-zinc-300 px-3 text-sm font-normal outline-none focus:border-red-500 focus:ring-2 focus:ring-red-100"
            />
          </label>
        ))}
        </div><div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-100 bg-red-50/60 px-4 py-3"><div><p className="text-xs font-semibold uppercase tracking-wide text-zinc-600">Calculated monthly fee total</p><p className="mt-1 text-lg font-bold tabular-nums text-zinc-900">PKR {monthlyTotal.toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p></div><p className="max-w-md text-xs text-zinc-600">Includes recurring components and monthly custom charges after the standard discount.</p></div></section>
        <section className="space-y-4"><div><h3 className="text-sm font-bold text-zinc-900">Annual &amp; One-Time Charges</h3><p className="mt-1 text-xs text-zinc-500">These charges are separate from the monthly total. Existing custom components remain attached to this structure.</p></div><div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-sm font-semibold">Admission fee (first challan)<input name="admissionFee" type="number" min="0" step="0.01" defaultValue={editing?.admissionFee ?? 0} className="h-10 w-full rounded-lg border border-zinc-300 px-3 font-normal" /><span className="text-xs font-normal text-zinc-500">Saved as the structure’s current first-challan amount.</span></label><label className="grid gap-1.5 text-sm font-semibold">Standard monthly discount<input name="defaultDiscount" type="number" min="0" step="0.01" defaultValue={editing?.defaultDiscount ?? 0} className="h-10 w-full rounded-lg border border-zinc-300 px-3 font-normal" /></label></div>
        <fieldset className="space-y-3 rounded-xl border border-zinc-200 p-4"><legend className="px-1 text-sm font-semibold text-zinc-800">Annual, one-time, and custom components</legend>{customCharges.map((c, i) => <div key={i} className="grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-zinc-200 bg-zinc-50/60 p-3 sm:grid-cols-2 xl:grid-cols-4"><input aria-label="Charge name" className="h-10 min-w-0 rounded-md border border-zinc-300 bg-white px-3" placeholder="Component name" required maxLength={60} value={c.label} name={`customName_${i}`} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, label: e.target.value } : x))} /><input aria-label="Charge amount" className="h-10 min-w-0 rounded-md border border-zinc-300 bg-white px-3" placeholder="Amount" required type="number" min={0} step="0.01" value={c.amount} name={`customAmount_${i}`} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, amount: Number(e.target.value) } : x))} /><select aria-label="Billing frequency" className="h-10 min-w-0 rounded-md border border-zinc-300 bg-white px-3" value={c.billingFrequency || "MONTHLY"} name={`customFrequency_${i}`} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, billingFrequency: e.target.value as FeeBillingFrequency, billingMonth: undefined, billingMonths: [] } : x))}>{FEE_BILLING_FREQUENCIES.map(f => <option key={f} value={f}>{f.replaceAll("_", " ")}</option>)}</select><select aria-label="Fee report component type" className="h-10 min-w-0 rounded-md border border-zinc-300 bg-white px-3" value={c.componentType || "OTHER"} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, componentType: e.target.value as "LAB_FEE" | "ANNUAL_CHARGE" | "OTHER" } : x))}><option value="OTHER">Other component</option><option value="LAB_FEE">Lab fee</option><option value="ANNUAL_CHARGE">Annual charges</option></select>{["QUARTERLY", "HALF_YEARLY", "ANNUALLY"].includes(c.billingFrequency || "MONTHLY") && <label className="grid gap-1 text-xs font-semibold">First billing month<select aria-label="First billing month" className="h-10 min-w-0 rounded-md border border-zinc-300 bg-white px-3" value={c.billingMonth || ""} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, billingMonth: Number(e.target.value) || undefined } : x))}><option value="">Choose month</option>{billingMonths.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select></label>}{["PER_EXAMINATION", "CUSTOM_SCHEDULE"].includes(c.billingFrequency || "MONTHLY") && <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs sm:col-span-2 xl:col-span-4">{billingMonths.map((month, index) => <label key={month} className="inline-flex items-center gap-1.5"><input type="checkbox" checked={Boolean(c.billingMonths?.includes(index + 1))} onChange={e => setCustomCharges(v => v.map((x,j) => j === i ? { ...x, billingMonths: e.target.checked ? [...new Set([...(x.billingMonths || []), index + 1])] : (x.billingMonths || []).filter(m => m !== index + 1) } : x))} />{month}</label>)}</div>}<button className="justify-self-start rounded-md px-2 py-1 text-sm font-semibold text-red-700 hover:bg-red-50" type="button" onClick={() => setCustomCharges(v => v.filter((_,j) => j !== i))}>Remove component</button></div>)}<button type="button" disabled={customCharges.length >= 12} onClick={() => setCustomCharges(v => [...v, { label: "", amount: 0, billingFrequency: "MONTHLY", componentType: "OTHER" }])} className="rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm font-semibold hover:bg-zinc-50">+ Add custom component</button><p className="text-xs text-zinc-500">Legacy components without a frequency remain monthly. Zero is a valid configured amount. Scheduled charges appear only in their configured billing month.</p></fieldset></section>
        <section className="space-y-4"><div><h3 className="text-sm font-bold text-zinc-900">Discounts and Due Dates</h3><p className="mt-1 text-xs text-zinc-500">Set collection timing and optional payment policies.</p></div><div className="grid gap-4 sm:grid-cols-2"><label className="grid gap-1.5 text-sm font-semibold">Monthly due day<input name="dueDateDay" type="number" min="1" max="31" defaultValue={editing?.dueDateDay ?? ""} placeholder="Uses school policy" className="h-10 w-full rounded-lg border border-zinc-300 px-3 font-normal" /><span className="text-xs font-normal text-zinc-500">Leave blank to use the school’s configured due date.</span></label><div className="flex items-center gap-2 self-end pb-2 text-xs text-zinc-500">Standard discount is applied to the recurring monthly fee components.</div></div>
        <div className="grid gap-4 xl:grid-cols-2"><fieldset className="space-y-3 rounded-xl border border-zinc-200 p-4"><legend className="px-1 text-sm font-semibold">Early payment discount</legend><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={early.enabled} onChange={e => setEarly({ ...early, enabled: e.target.checked })} />Enable early payment discount</label>{early.enabled && <><div className="grid grid-cols-2 gap-3"><label className="grid gap-1 text-xs font-semibold">Discount type<select aria-label="Early discount type" value={early.type} onChange={e => setEarly({ ...early, type: e.target.value })} className="h-10 rounded-md border px-3 text-sm"><option>FIXED</option><option>PERCENTAGE</option></select></label>{[["amount", "Amount"], ["cutoffDaysBeforeDue", "Days before due date"]].map(([key,label]) => <label key={key} className="grid gap-1 text-xs font-semibold">{label}<input className="h-10 rounded-md border px-3 text-sm" type="number" min={0} value={early[key]} onChange={e => setEarly({ ...early, [key]: Number(e.target.value) })} /></label>)}</div></>}</fieldset>
        <fieldset className="space-y-3 rounded-xl border border-zinc-200 p-4"><legend className="px-1 text-sm font-semibold">Late payment policy</legend><label className="grid gap-1 text-xs font-semibold">Policy<select aria-label="Late fine model" value={policy.model} onChange={e => setPolicy({ ...policy, model: e.target.value })} className="h-10 rounded-md border px-3 text-sm">{["DISABLED", "ONE_TIME", "RECURRING", "STAGES"].map(v => <option key={v}>{v}</option>)}</select></label>{policy.model !== "DISABLED" && <><div className="grid grid-cols-2 gap-3"><label className="grid gap-1 text-xs font-semibold">Fine type<select aria-label="Late fine type" value={policy.type} onChange={e => setPolicy({ ...policy, type: e.target.value })} className="h-10 rounded-md border px-3 text-sm"><option>FIXED</option><option>PERCENTAGE</option></select></label>{[["amount", "One-time amount"], ["dailyRate", "Daily rate"], ["graceDays", "Grace days"], ["maxFineCap", "Maximum fine (PKR)"]].map(([key,label]) => <label key={key} className="grid gap-1 text-xs font-semibold">{label}<input className="h-10 rounded-md border px-3 text-sm" type="number" min={0} value={policy[key] || 0} onChange={e => setPolicy({ ...policy, [key]: Number(e.target.value) })} /></label>)}</div>{policy.model === "STAGES" && <><p className="text-xs text-zinc-500">Each fine applies through the specified number of days after due; the final fine continues thereafter.</p>{(policy.stages || []).map((st:any,i:number) => <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2"><input aria-label="Stage through days" type="number" min={1} value={st.daysAfterDue} onChange={e => setPolicy({ ...policy, stages: policy.stages.map((v:any,j:number) => i === j ? { ...v, daysAfterDue: Number(e.target.value) } : v) })} className="h-10 min-w-0 rounded-md border px-3" /><input aria-label="Stage fine PKR" type="number" min={0} value={st.fineAmount} onChange={e => setPolicy({ ...policy, stages: policy.stages.map((v:any,j:number) => i === j ? { ...v, fineAmount: Number(e.target.value) } : v) })} className="h-10 min-w-0 rounded-md border px-3" /><button type="button" onClick={() => setPolicy({ ...policy, stages: policy.stages.filter((_:any,j:number) => i !== j) })} className="text-sm text-red-700">Remove</button></div>)}<button type="button" onClick={() => setPolicy({ ...policy, stages: [...(policy.stages || []), { daysAfterDue: 5, fineAmount: 0 }] })} className="text-sm font-semibold text-red-700">Add stage</button></>}</>}</fieldset></div></section>
      </form>
      <footer className="flex shrink-0 justify-end gap-2 border-t bg-white px-5 py-4 sm:px-7"><button type="button" disabled={saving} onClick={() => { if (!formDirty || window.confirm("Discard unsaved fee structure changes?")) { setModalOpen(false); setEditing(null); setFormDirty(false); } }} className="h-10 rounded-lg border px-4 text-sm font-semibold">Cancel</button><button type="submit" form="fee-structure-form" disabled={saving || (classScope === "SPECIFIC" && !classes.length)} className="inline-flex h-10 min-w-32 items-center justify-center rounded-lg bg-school-primary px-4 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Saving…" : editing ? "Save Changes" : "Create Fee Structure"}</button></footer>
      </section></div>}
      <RecordFilters search={search} onSearch={setSearch} placeholder="Search structure, class or session" count={filteredStructures.length} total={structures.length} filters={[{label:"Class",value:filterClass,onChange:setFilterClass,options:Array.from(new Set(structures.map(s=>s.className).filter(Boolean)))},{label:"Session",value:filterSession,onChange:setFilterSession,options:Array.from(new Set(structures.map(s=>s.academicSession).filter(Boolean)))}]} onReset={()=>{setSearch("");setFilterClass("");setFilterSession("")}}/>
      {loading ? (
        <p
          role="status"
          className="rounded-xl bg-white p-6 text-sm text-zinc-500"
        >
          Loading fee structures…
        </p>
      ) : filteredStructures.length ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {filteredStructures.map((item) => (
            <article
              key={item._id}
              className="rounded-2xl border border-zinc-200 bg-white p-5"
            >
              <div className="flex justify-between gap-2">
                <h2 className="font-bold">{item.title}</h2>{user?.permissions?.includes("fees.update") && <button className="text-sm underline" onClick={() => { setEditing(item); setClassScope(item.classScope === "ALL" ? "ALL" : "SPECIFIC"); setCustomCharges(item.customCharges || []); setMonthlyTotal(monthlyTotalOf(item, item.customCharges || [])); setPolicy(item.lateFeeFinePolicy || { model: "DISABLED", type: "FIXED", amount: 0, stages: [] }); setEarly(item.earlyPaymentDiscount || { enabled: false, type: "FIXED", amount: 0, cutoffDaysBeforeDue: 0 }); setFormDirty(false); setModalOpen(true); }}>Edit</button>}
                <span className="text-right text-sm font-semibold text-school-primary">
                  {item.classScope === "ALL" ? "All Classes" : item.className}
                  <span className="block text-xs font-normal text-zinc-500">{item.academicSession || "Current session"}</span>
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-2 text-sm">
                {[
                  ["Tuition", item.tuitionFee],
                  ["Exam", item.examFee],
                  ["Transport", item.transportFee],
                  ["Library", item.libraryFee],
                  ["Computer", item.computerFee],
                  ["Other", item.otherCharges],
                ].map(([label, value]) => (
                  <div
                    key={String(label)}
                    className="flex justify-between gap-2"
                  >
                    <dt className="text-zinc-500">{label}</dt>
                    <dd>PKR {Number(value || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 border-t pt-3 text-right font-bold">
                Monthly total PKR{" "}
                {Number(item.totalMonthlyFee || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-10 text-center">
          <h2 className="font-bold">No fee structures yet</h2>
          <p className="mt-1 text-sm text-zinc-500">
            Add a structure before generating challans.
          </p>
        </div>
      )}
    </div>
  );
}
