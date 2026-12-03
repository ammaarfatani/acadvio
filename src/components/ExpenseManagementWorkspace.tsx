"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, Pencil, Plus, Receipt, Search, Trash2, X } from "lucide-react";
import { financeApi } from "@/lib/financeApi";
import { useAuth } from "@/lib/auth-context";
import { confirmAction, requestReason } from "@/components/ConfirmationHost";
import { BulkImportModal } from "@/components/BulkImportModal";
import { FinanceMetricCard } from "@/components/FinanceMetricCard";
import { CalendarDays, CalendarRange, CalendarClock, ReceiptText } from "lucide-react";

const categories = ["Water", "Rent", "Electricity", "Stationery", "Maintenance", "Transport", "Other"] as const;
const methods = ["Cash", "Bank Transfer", "Cheque", "Online", "Other"] as const;
const money = (value: number) => Number(value || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dateKey = (value = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
const keyOf = (value: string | Date) => dateKey(new Date(value));
const monthKey = (value: string | Date) => keyOf(value).slice(0, 7);

type ExpenseForm = { title: string; category: string; amountPKR: number; expenseDate: string; paymentMethod: string; vendorName: string; receiptRef: string; description: string };
const emptyForm = (): ExpenseForm => ({ title: "", category: "Stationery", amountPKR: 0, expenseDate: dateKey(), paymentMethod: "Cash", vendorName: "", receiptRef: "", description: "" });

export default function ExpenseManagementWorkspace() {
  const { user } = useAuth();
  const [expenses, setExpenses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("ALL");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<any>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ExpenseForm>(emptyForm());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const pageSize = 50;
  const canManage = user?.permissions?.includes("fees.update");
  const canVoid = user?.permissions?.includes("fees.delete");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try { const response = await financeApi.getExpenses(); setExpenses(response.data || []); }
    catch (cause: any) { setError(cause?.message || "Unable to load expenses."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const active = useMemo(() => expenses.filter((item) => !item.isVoided && item.status !== "VOIDED"), [expenses]);
  const today = dateKey(); const thisMonth = today.slice(0, 7); const thisYear = today.slice(0, 4);
  const totals = [
    { label: "Today’s expenses", amount: active.filter((item) => keyOf(item.expenseDate) === today).reduce((sum, item) => sum + Number(item.amountPKR || 0), 0) },
    { label: "This month", amount: active.filter((item) => monthKey(item.expenseDate) === thisMonth).reduce((sum, item) => sum + Number(item.amountPKR || 0), 0) },
    { label: "This year", amount: active.filter((item) => keyOf(item.expenseDate).startsWith(thisYear)).reduce((sum, item) => sum + Number(item.amountPKR || 0), 0) },
    { label: "Total expenses", amount: active.reduce((sum, item) => sum + Number(item.amountPKR || 0), 0) },
  ];
  const filtered = expenses.filter((item) => {
    const matchesCategory = categoryFilter === "ALL" || item.category === categoryFilter;
    const itemDate = keyOf(item.expenseDate);
    const matchesFrom = !from || itemDate >= from; const matchesTo = !to || itemDate <= to;
    const q = search.trim().toLocaleLowerCase();
    const matchesSearch = !q || [item.title, item.category, item.description, item.vendorName, item.receiptRef, item.paymentMethod, item._id].some((value) => String(value || "").toLocaleLowerCase().includes(q));
    return matchesCategory && matchesFrom && matchesTo && matchesSearch;
  });
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  function openCreate() { setEditing(null); setAttachmentFile(null); setForm(emptyForm()); setError(""); setFormOpen(true); }
  function openEdit(item: any) {
    setEditing(item); setAttachmentFile(null); setFormOpen(true); setError(""); setForm({ title: item.title, category: item.category, amountPKR: Number(item.amountPKR), expenseDate: keyOf(item.expenseDate), paymentMethod: item.paymentMethod, vendorName: item.vendorName || "", receiptRef: item.receiptRef || "", description: item.description || "" });
  }
  async function save(event: React.FormEvent) {
    event.preventDefault(); if (saving) return;
    if (!form.title.trim() || !Number.isFinite(Number(form.amountPKR)) || Number(form.amountPKR) <= 0) { setError("Enter an expense title and a positive amount."); return; }
    setSaving(true); setError("");
    const data = { ...form, title: form.title.trim(), amountPKR: Number(form.amountPKR), vendorName: form.vendorName.trim() || undefined, receiptRef: form.receiptRef.trim() || undefined, description: form.description.trim() || undefined };
    try {
      const saved = editing ? await financeApi.updateExpense(String(editing._id), data) : await financeApi.createExpense(data);
      const expenseId = String(editing?._id || saved.data?._id || "");
      if (attachmentFile && expenseId) {
        const dataUrl = await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error("Unable to read the selected file."));reader.readAsDataURL(attachmentFile);});
        await financeApi.uploadExpenseAttachment(expenseId,{filename:attachmentFile.name,mime:attachmentFile.type,data:dataUrl});
      }
      await load(); setEditing(null); setFormOpen(false); setForm(emptyForm()); setNotice(editing ? "Expense updated and audit logged." : "Expense added successfully.");
    } catch (cause: any) { setError(cause?.message || "Unable to save the expense."); }
    finally { setSaving(false); }
  }
  async function openAttachment(item:any) {
    setAttachmentBusy(true); setError("");
    try { const response=await financeApi.getExpenseAttachment(String(item._id)); const value=response.data; const bytes=Uint8Array.from(atob(value.data),c=>c.charCodeAt(0)); const url=URL.createObjectURL(new Blob([bytes],{type:value.mime})); const anchor=document.createElement("a");anchor.href=url;anchor.target="_blank";anchor.rel="noopener";anchor.download=value.filename;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),60000); }
    catch(cause:any){setError(cause?.message||"Unable to open attachment.");} finally{setAttachmentBusy(false);}
  }
  async function removeAttachment(item:any) {
    if (!(await confirmAction(`Remove the receipt attachment from “${item.title}”?`))) return;
    try { await financeApi.removeExpenseAttachment(String(item._id)); await load(); setNotice("Attachment removed and audited."); } catch(cause:any){setError(cause?.message||"Unable to remove attachment.");}
  }
  async function voidExpense(item: any) {
    if (!(await confirmAction(`Void expense “${item.title}” for PKR ${money(item.amountPKR)}?`))) return;
    const reason = await requestReason("Enter a reason. The record will remain in the audit history.", "Void expense");
    if (!reason) return;
    try { await financeApi.voidExpense(String(item._id), reason); await load(); setNotice("Expense voided; its history is retained."); }
    catch (cause: any) { setError(cause?.message || "Unable to void this expense."); }
  }
  async function download(format: "pdf" | "xlsx") {
    if (!from || !to || from > to) { setError("Choose a valid From and To date before exporting."); return; }
    setExporting(true); setError("");
    try {
      const response = await financeApi.exportExpenses({ from, to, category: categoryFilter, format });
      const data = response.data; const bytes = Uint8Array.from(atob(data.base64), (char) => char.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: data.contentType }));
      const anchor = document.createElement("a"); anchor.href = url; anchor.download = data.filename; anchor.click(); URL.revokeObjectURL(url);
    } catch (cause: any) { setError(cause?.message || "Unable to export expense report."); }
    finally { setExporting(false); }
  }
  function choosePeriod(period: "TODAY" | "WEEK" | "MONTH" | "YEAR" | "CUSTOM") {
    const todayDate = new Date(`${today}T12:00:00+05:00`); let start = today;
    if (period === "WEEK") { const day = (todayDate.getUTCDay() + 6) % 7; todayDate.setUTCDate(todayDate.getUTCDate() - day); start = dateKey(todayDate); }
    if (period === "MONTH") start = `${today.slice(0, 7)}-01`;
    if (period === "YEAR") start = `${today.slice(0, 4)}-01-01`;
    if (period !== "CUSTOM") { setFrom(start); setTo(today); }
  }

  return <main className="mx-auto max-w-7xl space-y-5 pb-12">
    {bulkOpen && <BulkImportModal entity="expenses" onClose={() => setBulkOpen(false)} onImported={load} />}
    <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-4"><div><p className="text-xs font-semibold uppercase tracking-widest text-red-700">Finance · Expenses</p><h1 className="mt-1 flex items-center gap-2 text-2xl font-black"><Receipt className="h-6 w-6 text-red-600"/>Expense management</h1><p className="mt-1 text-sm text-zinc-500">Shared school finance records with an auditable correction history.</p></div><div className="flex flex-wrap gap-2">{user?.userType === "SCHOOL_ADMIN" && <button onClick={() => setBulkOpen(true)} className="rounded-lg border px-3 py-2 text-sm">Bulk upload</button>}{canManage && <button onClick={openCreate} className="inline-flex items-center gap-2 rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white"><Plus size={16}/>Add new expense</button>}</div></header>
    {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <section className="finance-metric-grid">{totals.map((item,index) => <FinanceMetricCard key={item.label} label={item.label} value={loading?"Loading…":`PKR ${money(item.amount)}`} icon={[CalendarDays,CalendarRange,CalendarClock,ReceiptText][index]} tone={index===0?"neutral":index===3?"brand":"neutral"} />)}</section>
    <section className="space-y-3 rounded-xl border bg-white p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div className="flex flex-wrap gap-2">{["TODAY", "WEEK", "MONTH", "YEAR", "CUSTOM"].map((period) => <button key={period} onClick={() => choosePeriod(period as any)} className="rounded-lg border px-3 py-1.5 text-xs font-semibold">{period === "CUSTOM" ? "Custom range" : period[0] + period.slice(1).toLowerCase()}</button>)}</div><div className="flex flex-wrap gap-2"><button disabled={exporting} onClick={() => void download("pdf")} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs"><Download size={14}/>PDF</button><button disabled={exporting} onClick={() => void download("xlsx")} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-xs"><Download size={14}/>Excel</button></div></div><div className="grid gap-3 sm:grid-cols-4"><label className="grid gap-1 text-xs">From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Category<select value={categoryFilter} onChange={(event) => {setCategoryFilter(event.target.value);setPage(1);}} className="rounded border px-3 py-2 text-sm"><option value="ALL">All categories</option>{categories.map((value) => <option key={value}>{value}</option>)}</select></label><label className="grid gap-1 text-xs">Search<input value={search} onChange={(event) => {setSearch(event.target.value);setPage(1);}} placeholder="Title, vendor, reference…" className="rounded border px-3 py-2 text-sm"/></label></div></section>
    {loading ? <p role="status" className="rounded-xl border bg-white p-8 text-center text-sm text-zinc-500">Loading expense records…</p> : <section className="overflow-hidden rounded-xl border bg-white"><div className="flex items-center justify-between border-b bg-zinc-50 px-4 py-3 text-sm"><strong>Expense records</strong><span className="text-zinc-500">{filtered.length} records · page {page} of {pages}</span></div><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead className="bg-zinc-900 text-xs text-white"><tr>{["Expense ID", "Title / Vendor", "Category", "Date", "Payment", "Amount (PKR)", "Status", "Actions"].map((label) => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody className="divide-y">{visible.map((item) => <tr key={item._id} className="hover:bg-zinc-50"><td className="p-3 font-mono text-xs">{String(item._id).slice(-8)}</td><td className="p-3"><strong>{item.title}</strong><span className="block text-xs text-zinc-500">{item.vendorName || "—"}{item.receiptRef ? ` · Ref ${item.receiptRef}` : ""}{item.description ? ` · ${item.description}` : ""}</span></td><td className="p-3">{item.category}</td><td className="p-3">{new Date(item.expenseDate).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })}</td><td className="p-3">{item.paymentMethod}</td><td className="p-3 text-right font-semibold">{money(item.amountPKR)}</td><td className="p-3">{item.isVoided ? <span className="text-zinc-500">Voided</span> : <span className="text-emerald-700">Active</span>}</td><td className="p-3"><div className="flex gap-1">{canManage && !item.isVoided && <button aria-label={`Edit ${item.title}`} onClick={() => openEdit(item)} className="rounded border p-2"><Pencil size={14}/></button>}{canVoid && !item.isVoided && <button aria-label={`Void ${item.title}`} onClick={() => void voidExpense(item)} className="rounded border p-2 text-red-700"><Trash2 size={14}/></button>}</div></td></tr>)}{!visible.length && <tr><td colSpan={8} className="p-10 text-center text-zinc-500">No expense records match these filters.</td></tr>}</tbody></table></div><div className="flex justify-end gap-2 border-t p-3"><button disabled={page <= 1} onClick={() => setPage((value) => value - 1)} className="rounded border px-3 py-1.5 text-sm disabled:opacity-40">Previous</button><button disabled={page >= pages} onClick={() => setPage((value) => value + 1)} className="rounded border px-3 py-1.5 text-sm disabled:opacity-40">Next</button></div></section>}
    {formOpen && <div role="dialog" aria-modal="true" aria-label={editing?._id ? "Edit expense" : "Add expense"} className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4"><form onSubmit={(event) => void save(event)} className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-auto rounded-2xl bg-white p-5 shadow-xl"><div className="flex items-center justify-between"><h2 className="text-lg font-bold">{editing?._id ? "Edit expense" : "Add new expense"}</h2><button type="button" onClick={() => setFormOpen(false)} aria-label="Close expense form"><X size={20}/></button></div><div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1 text-xs">Expense title<input required maxLength={160} value={form.title} onChange={(e) => setForm({...form,title:e.target.value})} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Category<select value={form.category} onChange={(e) => setForm({...form,category:e.target.value})} className="rounded border px-3 py-2 text-sm">{categories.map((value)=><option key={value}>{value}</option>)}</select></label><label className="grid gap-1 text-xs">Amount PKR<input type="number" min="0.01" step="0.01" required value={form.amountPKR || ""} onChange={(e)=>setForm({...form,amountPKR:Number(e.target.value)})} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Expense date<input type="date" required value={form.expenseDate} onChange={(e)=>setForm({...form,expenseDate:e.target.value})} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Payment method<select value={form.paymentMethod} onChange={(e)=>setForm({...form,paymentMethod:e.target.value})} className="rounded border px-3 py-2 text-sm">{methods.map((value)=><option key={value}>{value}</option>)}</select></label><label className="grid gap-1 text-xs">Paid to / vendor<input maxLength={160} value={form.vendorName} onChange={(e)=>setForm({...form,vendorName:e.target.value})} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs">Reference number<input maxLength={120} value={form.receiptRef} onChange={(e)=>setForm({...form,receiptRef:e.target.value})} className="rounded border px-3 py-2 text-sm"/></label><label className="grid gap-1 text-xs sm:col-span-2">Description / notes<textarea rows={3} maxLength={2000} value={form.description} onChange={(e)=>setForm({...form,description:e.target.value})} className="rounded border px-3 py-2 text-sm"/></label></div><label className="grid gap-1 text-xs">Receipt attachment (PDF, JPG, PNG, WebP; max 5 MB)<input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={e=>{const f=e.target.files?.[0]||null;if(f&&(f.size>5*1024*1024||!['application/pdf','image/jpeg','image/png','image/webp'].includes(f.type))){setError("Choose a PDF, JPG, PNG or WebP file no larger than 5 MB.");e.target.value="";setAttachmentFile(null);}else{setError("");setAttachmentFile(f);}}} className="rounded border p-2 text-sm"/>{attachmentFile&&<span>{attachmentFile.name} uploads when you save.</span>}</label>{editing?.attachment?.filename&&<div className="flex items-center gap-2 text-sm"><span>Current: {editing.attachment.filename}</span><button type="button" disabled={attachmentBusy} onClick={()=>void openAttachment(editing)} className="rounded border px-2 py-1">Preview / download</button><button type="button" onClick={()=>void removeAttachment(editing)} className="rounded border px-2 py-1 text-red-700">Remove</button></div>}<div className="flex justify-end gap-2 border-t pt-3"><button type="button" onClick={()=>setFormOpen(false)} className="rounded border px-4 py-2 text-sm">Cancel</button><button disabled={saving} className="rounded bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving?"Saving…":editing?._id?"Save changes":"Add expense"}</button></div></form></div>}
  </main>;
}
