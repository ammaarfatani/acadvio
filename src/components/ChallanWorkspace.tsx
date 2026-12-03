"use client";
import {RecordFilters,matchesRecordSearch} from "./RecordFilters";
import { challanPrintGroups } from "@/lib/fee-math";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { financeApi } from "@/lib/financeApi";
import { useAuth } from "@/lib/auth-context";
import { confirmAction } from "./ConfirmationHost";
import { StudentAvatar } from "./StudentAvatar";
import { PhotoRecordPicker } from "./PhotoRecordPicker";
import { BulkImportModal } from "./BulkImportModal";
import { Download, Eye, FileSpreadsheet, Printer } from "lucide-react";
import { filterOptionsByParent } from "@/lib/record-filter-options";
import { TableScroll } from "@/components/TableScroll";
export default function ChallanWorkspace() {
  const [pdfUrl, setPdfUrl] = useState("");
  const [pdfReady, setPdfReady] = useState(false);
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [activeTab,setActiveTab]=useState<"generated"|"generate">("generated");
  const [directoryOptionsReady,setDirectoryOptionsReady]=useState(false);
  const [directoryFilters,setDirectoryFilters]=useState({academicSession:"ALL",month:"ALL",classCategoryId:"ALL",classId:"ALL",sectionId:"ALL",status:"ALL",search:""});
  const [directoryRows,setDirectoryRows]=useState<any[]>([]);
  const [directoryTotal,setDirectoryTotal]=useState(0);
  const [directoryPage,setDirectoryPage]=useState(0);
  const [directoryLoading,setDirectoryLoading]=useState(false);
  const [selectedGenerated,setSelectedGenerated]=useState<string[]>([]);
  const [printAfterLoad,setPrintAfterLoad]=useState(false);
  const [renderFailures, setRenderFailures] = useState<any[]>([]);
  const [generatedViewAction,setGeneratedViewAction]=useState(false);
  const [copyLabels, setCopyLabels] = useState<string[]>([]);
  const [lastPrintBatch, setLastPrintBatch] = useState<any[]>([]);
  const { user } = useAuth();
  const [search,setSearch]=useState("");
  const [options, setOptions] = useState<any>({
      classes: [],
      sessions: [],
      sections: [],
    }),
    [form, setForm] = useState({
      classId: "",
      academicSessionId: "",
      sectionId: "",
      month: new Date()
        .toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" })
        .slice(0, 7),
    }),
    [rows, setRows] = useState<any[]>([]),
    [bills, setBills] = useState<any[]>([]),
    [checked, setChecked] = useState<string[]>([]),
    [student, setStudent] = useState(""),
    [documents, setDocuments] = useState<any[]>([]),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(""),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const challanPreviewRoot = useRef<HTMLIFrameElement>(null);
  const visibleRows=rows.filter(s=>matchesRecordSearch([s.name,s.admissionNumber,s.studentId,s.rollNumber,s.className,s.sectionName],search));
  const canGenerate = user?.permissions?.includes("fees.update");
  useEffect(() => {
    let live = true;
    apiFetch("/finance/ledger-print/options")
      .then((r) => {
        if (live) {
          setOptions(r.data);
          setForm((f) => ({
            ...f,
            academicSessionId:
              r.data.sessions.find((s: any) => s.isCurrent)?._id || "",
          }));
          setDirectoryOptionsReady(true);
        }
      })
      .catch((e) => {
        if (live) { setError(e.message); setDirectoryOptionsReady(true); }
      });
    return () => {
      live = false;
    };
  }, [user?.branchId]);

  const loadGenerated = useCallback(async () => {
    setDirectoryLoading(true);setError("");
    try {
      const response=await financeApi.getChallanDirectory({...directoryFilters,limit:50,skip:directoryPage*50});
      setDirectoryRows(response.data?.items||[]);setDirectoryTotal(Number(response.data?.total||0));
      if(directoryPage===0)setSelectedGenerated([]);
    } catch(error:any){setError(error?.message||"Unable to retrieve saved challans.");setDirectoryRows([]);setDirectoryTotal(0);}
    finally{setDirectoryLoading(false);}
  },[directoryFilters,directoryPage,user?.branchId]);
  useEffect(()=>{if(!directoryOptionsReady||activeTab!=="generated")return;const timeout=setTimeout(()=>void loadGenerated(),250);return()=>clearTimeout(timeout);},[directoryOptionsReady,activeTab,loadGenerated]);
  function changeDirectoryFilter(key:string,value:string){setDirectoryFilters(current=>({...current,[key]:value}));setDirectoryPage(0);setSelectedGenerated([]);}
  function change(k: string, v: string) {
    setForm({ ...form, [k]: v, ...(k === "classId" ? { sectionId: "" } : {}) });
    setRows([]);
    setBills([]);
    setChecked([]);
    setStudent("");
    setDocuments([]);
    setNotice("");
  }
  async function load() {
    setBusy(true);
    setError("");
    setDocuments([]);
    setPdfUrl("");
    try {
      const targets = form.classId === "ALL" ? options.classes : options.classes.filter((item: any) => String(item._id) === form.classId);
      if (!targets.length) throw new Error("Choose a class or select the entire school.");
      let all: any[] = [], saved: any[] = [];
      for (const target of targets) {
        let after = "";
        do {
          const q = new URLSearchParams({ academicSessionId: form.academicSessionId, classId: String(target._id), month: form.month });
          if (form.classId !== "ALL" && form.sectionId) q.set("sectionId", form.sectionId);
          if (after) q.set("after", after);
          const r = await apiFetch("/finance/challan-candidates?" + q);
          all.push(...r.data.students.map((student: any) => ({ ...student, classId: String(student.classId || target._id) })));
          saved.push(...r.data.challans);
          after = r.data.next || "";
          setProgress(`Loaded ${all.length} students across ${targets.length} class(es)…`);
        } while (after);
      }
      setRows(all);
      setBills(saved);
      setDocuments([]);
      setChecked(all.map((s) => s._id));
      if (!all.length)
        setNotice("No eligible active students match these filters.");
      return { students: all, challans: saved };
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }
  async function generate(individual = false) {
    const ids = individual ? [student] : checked;
    if (busy || !ids.length) return;
    const existingSelected = selectedBills(ids);
    if (existingSelected.length === ids.length) {
      setNotice("Challans already exist for all selected students. Existing challans and payments were preserved.");
      return;
    }
    const selectedRows = ids.map((id) => rows.find((item) => String(item._id) === id)).filter(Boolean);
    const grouped = new Map<string, any[]>();
    for (const row of selectedRows) grouped.set(String(row.classId), [...(grouped.get(String(row.classId)) || []), row]);
    const previewSummaries:any[]=[];
    setBusy(true); setError("");
    try {
      for(const [classId,classRows] of grouped){
        for(let offset=0;offset<classRows.length;offset+=5000){
          const classInfo=options.classes.find((item:any)=>String(item._id)===classId);
          setProgress(`Calculating fee preview for ${classInfo?.name||"class"}…`);
          const result=await financeApi.previewBulkChallans({academicSessionId:form.academicSessionId,classId,month:form.month,sectionId:form.classId==="ALL"?undefined:form.sectionId||undefined,studentIds:classRows.slice(offset,offset+5000).map((item:any)=>String(item._id))});
          previewSummaries.push(result.data);
        }
      }
    } catch(e:any) { setError(e.message||"Unable to calculate the challan preview."); return; }
    finally { setBusy(false); setProgress(""); }
    const preview={eligible:previewSummaries.reduce((n,x)=>n+Number(x.totalEligibleStudents||0),0),create:previewSummaries.reduce((n,x)=>n+Number(x.challansToBeGenerated||0),0),existing:previewSummaries.reduce((n,x)=>n+Number(x.existingDuplicateChallans||0),0),zero:previewSummaries.reduce((n,x)=>n+Number(x.freeOrZeroFeeStudents||0),0),payable:previewSummaries.reduce((n,x)=>n+Number(x.expectedPayablePKR||0),0),missing:previewSummaries.flatMap(x=>x.missingFeeStructures||[])};
    const missingText=preview.missing.length?` Missing fee structures (${preview.missing.length}): ${preview.missing.slice(0,5).map((x:any)=>x.name).join(", ")}${preview.missing.length>5?", …":""}.`:"";
    const missingIds=new Set(preview.missing.map((x:any)=>String(x.studentId)));
    for(const [classId,classRows] of grouped) grouped.set(classId,classRows.filter((item:any)=>!missingIds.has(String(item._id))));
    const generationIds=ids.filter(id=>!missingIds.has(id));
    if(!generationIds.length){setNotice(`No challans were generated because all selected students need eligible fee structures.${missingText}`);return;}
    if (!(await confirmAction(`Pre-generation preview: ${preview.eligible} eligible student(s), ${preview.create} new challan(s), ${preview.existing} existing duplicate(s), ${preview.zero} free / zero-fee student(s), expected current-period payable PKR ${preview.payable.toLocaleString("en-PK",{minimumFractionDigits:2})}.${missingText} Existing invoices and payments are preserved.`,{title:"Review challan generation",confirmLabel:"Generate challans"}))) return;
    setBusy(true);
    try {
      const summaries: any[] = []; const failures: string[] = [];
      for (const [classId, classRows] of grouped) {
        const classInfo = options.classes.find((item: any) => String(item._id) === classId);
        for (let offset = 0; offset < classRows.length; offset += 5000) {
          const studentIds = classRows.slice(offset, offset + 5000).map((item) => String(item._id));
          setProgress(`Generating ${studentIds.length} challans for ${classInfo?.name || "class"}…`);
          try {
            const result = await financeApi.generateBulkChallans({ academicSessionId: form.academicSessionId, classId, month: form.month, sectionId: form.classId === "ALL" ? undefined : form.sectionId || undefined, studentIds });
            summaries.push(result.data);
          } catch (cause: any) { failures.push(`${classInfo?.name || classId}: ${cause?.message || "generation failed"}`); }
        }
      }
      const refreshed = await load();
      const created = summaries.reduce((sum, item) => sum + Number(item.createdCount || 0), 0);
      const duplicates = summaries.reduce((sum, item) => sum + Number(item.existingCount || 0), 0);
      setNotice(`Generated ${created} challan(s); ${duplicates} already existed. Printing uses saved invoices and creates no payments.${failures.length ? ` ${failures.length} class batch(es) need retry.` : ""}`);
      setGeneratedViewAction(created>0);
      if (failures.length) setError(failures.join(" · "));
      const printable = generationIds.map((id) => refreshed?.challans.find((item: any) => String(item.studentId) === id)).filter(Boolean);
      if (printable.length) await createPrintPreview(printable);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
      setProgress("");
    }
  }
  const selectedBills = (ids: string[]) =>
    ids
      .map((id) => bills.find((b) => String(b.studentId) === id))
      .filter(Boolean);
  async function createPrintPreview(chosen: any[], template?: any) {
    // Archive bulk selection can contain IDs only. The server performs the
    // authoritative duplicate check against stored student/session/month data.
    if (chosen.every((item) => item.studentId)) challanPrintGroups(chosen);
    setLastPrintBatch(chosen);
    const response = await financeApi.downloadBulkChallansPdf({ challanIds: chosen.map((item) => item._id), template });
    const nextUrl = URL.createObjectURL(new Blob([Uint8Array.from(atob(response.data.file), (char) => char.charCodeAt(0))], { type: "application/pdf" }));
    setPdfReady(false);
    setPdfUrl((current) => { if (current) URL.revokeObjectURL(current); return nextUrl; });
    const failures = response.data.failures || [];
    const rendered = new Set((response.data.renderedChallanIds || chosen.map((item:any)=>String(item._id))).map(String));
    setDocuments(chosen.filter((item:any)=>rendered.has(String(item._id))));
    if(!rendered.size)setPrintAfterLoad(false);
    setRenderFailures(failures);
    setCopyLabels(response.data.copyLabels || []);
    if (failures.length) setNotice(`${chosen.length - failures.length} challan(s) rendered. ${failures.length} could not fit this layout; their records and retry layouts are shown below and in the PDF.`);
    else setNotice("");
  }
  async function retryWithSuggestedLayout(failure: any) {
    const challan = lastPrintBatch.find(item => String(item._id) === String(failure.challanId));
    if (!challan) return setError("That challan is no longer in the current print selection. Refresh the list and retry.");
    setBusy(true); setError("");
    try { await createPrintPreview([challan], failure.suggestedTemplate); }
    catch (cause:any) { setError(cause?.message || "Could not retry the selected challan."); }
    finally { setBusy(false); }
  }
  async function prepare(individual = false) {
    setError("");
    const ids = individual ? [student] : checked;
    const chosen = selectedBills(ids);
    if (!ids.length || chosen.length !== ids.length) {
      setError(
        "Some selected students have no saved challan for this month/session. Generate missing challans before printing.",
      );
      return;
    }
    setBusy(true);
    setPdfUrl("");
    try {
      await createPrintPreview(chosen);
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  }
  async function print() {
    if (busy || !pdfUrl || !pdfReady) return;
    setError("");
    try {
      const frame = challanPreviewRoot.current;
      if (!frame?.contentWindow) throw new Error("The PDF preview is still loading. Wait a moment and try again.");
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch (e: any) {
      setError(e.message);
    }
  }
  async function downloadGeneratedChallan(row:any){
    setError("");setBusy(true);
    try{const response=await financeApi.downloadBulkChallansPdf({challanIds:[String(row._id)]});const bytes=Uint8Array.from(atob(response.data.file),(char)=>char.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));const anchor=document.createElement("a");anchor.href=url;anchor.download=`challan-${row.challanNumber||row._id}.pdf`;anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    catch(error:any){setError(error?.message||"Unable to download this challan.");}finally{setBusy(false);}
  }
  async function downloadGeneratedSelection(){
    if(!selectedGenerated.length||busy)return;
    setBusy(true);setError("");
    try{const response=await financeApi.downloadBulkChallansPdf({challanIds:selectedGenerated});const bytes=Uint8Array.from(atob(response.data.file),(char)=>char.charCodeAt(0));const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));const anchor=document.createElement("a");anchor.href=url;anchor.download="selected-fee-challans.pdf";anchor.click();setTimeout(()=>URL.revokeObjectURL(url),1000);const failures=response.data.failures||[];setLastPrintBatch(selectedGenerated.map(_id=>directoryRows.find(row=>String(row._id)===_id)||({_id})));setRenderFailures(failures);if(failures.length)setNotice(`${failures.length} challan(s) could not fit the selected print layout; retry options are listed below.`);}
    catch(error:any){setError(error?.message||"Unable to download selected challans.");}finally{setBusy(false);}
  }
  async function selectAllMatchingGenerated(){
    setDirectoryLoading(true);setError("");
    try{const response=await financeApi.getChallanDirectoryIds(directoryFilters);setSelectedGenerated((response.data||[]).map(String));}
    catch(error:any){setError(error?.message||"Unable to select all challans matching these filters.");}finally{setDirectoryLoading(false);}
  }
  async function viewGeneratedRow(row:any){setPrintAfterLoad(false);setActiveTab("generated");setError("");setDocuments([]);setPdfUrl("");setPdfReady(false);setBusy(true);try{await createPrintPreview([row]);setTimeout(()=>challanPreviewRoot.current?.scrollIntoView({behavior:"smooth",block:"start"}),100);}catch(error:any){setError(error?.message||"Unable to preview this challan.");}finally{setBusy(false);}}
  async function printGeneratedRow(row:any){setPrintAfterLoad(true);setActiveTab("generated");setError("");setDocuments([]);setPdfUrl("");setPdfReady(false);setBusy(true);try{await createPrintPreview([row]);}catch(error:any){setPrintAfterLoad(false);setError(error?.message||"Unable to print this challan.");}finally{setBusy(false);}}
  async function printGeneratedSelection(){if(!selectedGenerated.length||busy)return;setPrintAfterLoad(true);setActiveTab("generated");setDocuments([]);setPdfUrl("");setPdfReady(false);setBusy(true);setError("");try{await createPrintPreview(selectedGenerated.map(_id=>directoryRows.find(row=>String(row._id)===_id)||({_id})));}catch(error:any){setPrintAfterLoad(false);setError(error?.message||"Unable to print selected challans.");}finally{setBusy(false);}}
  const categoryOptions: Array<{id:string;name:string}>=Array.from(new Map<string,{id:string;name:string}>((options.classes||[]).filter((item:any)=>item.classCategoryId||item.classCategoryName).map((item:any)=>[String(item.classCategoryId||item.classCategoryName),{id:String(item.classCategoryId||"ALL"),name:item.classCategoryName||item.categoryName||"Category"}])).values());
  const categoryNameCounts=new Map<string,number>();for(const item of categoryOptions)categoryNameCounts.set(item.name,(categoryNameCounts.get(item.name)||0)+1);
  const filteredClasses=(options.classes||[]).filter((item:any)=>directoryFilters.classCategoryId==="ALL"||String(item.classCategoryId)===directoryFilters.classCategoryId);
  const classNameCounts=new Map<string,number>();for(const item of filteredClasses)classNameCounts.set(String(item.name),(classNameCounts.get(String(item.name))||0)+1);
  const generatedClassOptions=filteredClasses.map((item:any)=>({id:String(item._id),name:classNameCounts.get(String(item.name))!>1?`${item.name} · ${item.classCategoryName||String(item._id).slice(-4)}`:item.name}));
  const filteredDirectorySections=filterOptionsByParent(options.sections||[],directoryFilters.classId==="ALL"?"":directoryFilters.classId).filter((item:any)=>directoryFilters.classCategoryId==="ALL"||filteredClasses.some((klass:any)=>String(klass._id)===String(item.classId)));
  const duplicateDirectorySections=new Map<string,number>();for(const item of filteredDirectorySections){const key=`${item.classId}:${item.name}`;duplicateDirectorySections.set(key,(duplicateDirectorySections.get(key)||0)+1);}
  const sectionOptions=filteredDirectorySections.map((item:any)=>{const klass=(options.classes||[]).find((row:any)=>String(row._id)===String(item.classId));const repeated=duplicateDirectorySections.get(`${item.classId}:${item.name}`)!>1;const label=directoryFilters.classId==="ALL"?`${klass?.name||"Class"} · ${item.name}`:item.name;return{value:String(item._id),label:repeated?`${label} · ${String(item._id).slice(-4)}`:label};});
  function viewNewlyGenerated(){const session=options.sessions.find((item:any)=>String(item._id)===form.academicSessionId)?.name||"ALL";setDirectoryFilters(current=>({...current,academicSession:session,month:form.month||"ALL",classId:form.classId==="ALL"?"ALL":form.classId,sectionId:form.sectionId||"ALL"}));setDirectoryPage(0);setSelectedGenerated([]);setGeneratedViewAction(false);setActiveTab("generated");}
  return (
    <main className="space-y-5">
      {bulkOpen && (
        <BulkImportModal
          entity="feeChallans"
          onClose={() => setBulkOpen(false)}
          onImported={() => {}}
        />
      )}
      <header className="border-l-4 border-red-600 bg-[#f2f0ed] px-5 py-6 sm:px-7 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <p className="mb-2 text-xs font-semibold uppercase tracking-widest text-red-700">
          Finance  -  Fee collection
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Fee challans</h1>
        <div>
          <p className="mt-1 text-sm text-zinc-500">
            Individual and class printing · Uses the active School Document Template
          </p>
        </div>
        <button
          type="button"
          onClick={() => setBulkOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-bold text-zinc-800 shadow-sm hover:bg-zinc-50"
        >
          <FileSpreadsheet size={15} className="text-emerald-600" />
          Bulk Upload Challans
        </button>
      </header>
      <div role="tablist" aria-label="Fee challan workspaces" className="flex flex-wrap gap-2 border-b border-zinc-200">
        <button role="tab" aria-selected={activeTab==="generated"} onClick={()=>setActiveTab("generated")} className={`border-b-2 px-4 py-3 text-sm font-semibold ${activeTab==="generated"?"border-red-600 text-red-700":"border-transparent text-zinc-500 hover:text-zinc-900"}`}>Generated Challans</button>
        <button role="tab" aria-selected={activeTab==="generate"} onClick={()=>setActiveTab("generate")} className={`border-b-2 px-4 py-3 text-sm font-semibold ${activeTab==="generate"?"border-red-600 text-red-700":"border-transparent text-zinc-500 hover:text-zinc-900"}`}>Generate New Challans</button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}
      {notice && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 p-3 text-sm"><span>{notice}</span>{generatedViewAction&&<button type="button" onClick={viewNewlyGenerated} className="rounded border border-emerald-700 px-3 py-1.5 font-semibold text-emerald-900">View Generated Challans</button>}</div>
      )}
      {activeTab==="generated"&&<section className="space-y-4 rounded-lg border border-zinc-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Saved challans</h2><p className="text-sm text-zinc-500">Historical records are loaded from your school’s database. Reprinting does not generate new financial obligations.</p></div><span className="text-sm text-zinc-500">{directoryTotal.toLocaleString()} records</span></div>
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="finance-filter-field">Academic session<select value={directoryFilters.academicSession} onChange={e=>changeDirectoryFilter("academicSession",e.target.value)} className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm"><option value="ALL">All sessions</option>{(options.sessions||[]).map((item:any)=><option value={item.name} key={item._id}>{item.name}</option>)}</select></label>
          <label className="finance-filter-field">Fee month<div className="flex min-w-0 gap-2"><input type="month" value={directoryFilters.month==="ALL"?"":directoryFilters.month} onChange={e=>changeDirectoryFilter("month",e.target.value||"ALL")} className="finance-filter-control min-w-0 flex-1 rounded-md border border-zinc-300 bg-white px-3 text-sm"/><button type="button" className="h-11 shrink-0 rounded-md border border-zinc-300 bg-white px-3 text-xs font-semibold text-zinc-700 hover:bg-zinc-50" onClick={()=>changeDirectoryFilter("month","ALL")}>All Months</button></div></label>
          <label className="finance-filter-field">Class category<select value={directoryFilters.classCategoryId} onChange={e=>{setDirectoryFilters(current=>({...current,classCategoryId:e.target.value,classId:"ALL",sectionId:"ALL"}));setDirectoryPage(0);setSelectedGenerated([]);}} className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm"><option value="ALL">All categories</option>{categoryOptions.filter((item:any)=>item.id!=="ALL").map((item:any)=><option key={item.id} value={item.id}>{categoryNameCounts.get(item.name)!>1?`${item.name} · ${item.id.slice(-4)}`:item.name}</option>)}</select></label>
          <label className="finance-filter-field">Class<select value={directoryFilters.classId} onChange={e=>{setDirectoryFilters(current=>({...current,classId:e.target.value,sectionId:"ALL"}));setDirectoryPage(0);setSelectedGenerated([]);}} className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm"><option value="ALL">All classes</option>{generatedClassOptions.map((item:any)=><option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
          <label className="finance-filter-field">Section<select value={directoryFilters.sectionId} onChange={e=>changeDirectoryFilter("sectionId",e.target.value)} className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm"><option value="ALL">All sections</option>{sectionOptions.map((item:any)=><option value={item.value} key={item.value}>{item.label}</option>)}</select></label>
          <label className="finance-filter-field">Payment status<select value={directoryFilters.status} onChange={e=>changeDirectoryFilter("status",e.target.value)} className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm">{[["ALL","All statuses"],["PAID","Paid"],["UNPAID","Unpaid"],["PARTIALLY_PAID","Partially paid"],["OVERDUE","Overdue"],["FREE_ZERO_PAYABLE","Free / zero payable"],["CANCELLED","Cancelled"]].map(([value,label])=><option value={value} key={value}>{label}</option>)}</select></label>
          <label className="finance-filter-field sm:col-span-2">Search challans<input value={directoryFilters.search} onChange={e=>changeDirectoryFilter("search",e.target.value)} placeholder="Roll number, student, student ID, father, challan number" className="finance-filter-control w-full min-w-0 rounded-md border border-zinc-300 bg-white px-3 text-sm"/></label>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-y py-3 text-xs">
          <button type="button" disabled={directoryLoading||!directoryRows.length} onClick={()=>setSelectedGenerated(current=>Array.from(new Set([...current,...directoryRows.map(row=>String(row._id))])))} className="rounded border px-3 py-2 disabled:opacity-50">Select this page</button>
          <button type="button" disabled={directoryLoading||!directoryTotal} onClick={()=>void selectAllMatchingGenerated()} className="rounded border px-3 py-2 disabled:opacity-50">Select all matching filters ({directoryTotal})</button>
          <button type="button" disabled={directoryLoading||!selectedGenerated.length} onClick={()=>setSelectedGenerated([])} className="rounded border px-3 py-2 disabled:opacity-50">Clear selection</button>
          <button type="button" disabled={busy||!selectedGenerated.length} onClick={()=>void printGeneratedSelection()} className="inline-flex items-center gap-2 rounded bg-school-primary px-3 py-2 font-semibold text-white disabled:opacity-50"><Printer size={15}/>Print {selectedGenerated.length} selected</button>
          <button type="button" disabled={busy||!selectedGenerated.length} onClick={()=>void downloadGeneratedSelection()} className="inline-flex items-center gap-2 rounded border bg-white px-3 py-2 font-semibold disabled:opacity-50"><Download size={15}/>Download selected PDF</button>
          <span className="ml-auto text-zinc-500">Selected: {selectedGenerated.length}</span>
        </div>
        <div className="finance-challan-scroll min-w-0 max-w-full overflow-hidden rounded-lg border">
          <TableScroll label="Generated fee challans">
            <table className="finance-challan-table table-fixed w-full min-w-[1720px] text-left text-xs">
              <colgroup><col style={{width:48}}/><col style={{width:230}}/><col style={{width:110}}/><col style={{width:250}}/><col style={{width:130}}/><col style={{width:120}}/><col style={{width:140}}/><col style={{width:140}}/><col style={{width:150}}/><col style={{width:170}}/><col style={{width:232}}/></colgroup>
              <thead className="bg-zinc-900 text-white"><tr><th className="p-2.5 align-middle"><input className="align-middle" aria-label="Select all challans on this page" type="checkbox" checked={directoryRows.length>0&&directoryRows.every(row=>selectedGenerated.includes(String(row._id)))} onChange={e=>setSelectedGenerated(current=>e.target.checked?Array.from(new Set([...current,...directoryRows.map(row=>String(row._id))])):current.filter(id=>!directoryRows.some(row=>String(row._id)===id)))} /></th>{["Challan number","Roll number","Student","Class / section","Fee month","Payable PKR","Paid PKR","Remaining PKR","Status","Actions"].map(label=><th className="p-2.5 align-middle" key={label}>{label}</th>)}</tr></thead>
              <tbody className="divide-y">{directoryLoading?<tr><td colSpan={11} className="p-8 text-center text-zinc-500">Loading saved challans…</td></tr>:directoryRows.length===0?<tr><td colSpan={11} className="p-8 text-center text-zinc-500">No generated challans match these filters.</td></tr>:directoryRows.map(row=><tr key={row._id} className="hover:bg-zinc-50"><td className="p-2.5 align-middle"><input className="align-middle" aria-label={`Select challan ${row.challanNumber}`} type="checkbox" checked={selectedGenerated.includes(String(row._id))} onChange={e=>setSelectedGenerated(current=>e.target.checked?[...current,String(row._id)]:current.filter(id=>id!==String(row._id)))}/></td><td className="p-2.5 align-middle font-mono font-semibold">{row.challanNumber}</td><td className="p-2.5 align-middle whitespace-nowrap">{row.rollNumber||"—"}</td><td className="p-2.5 align-middle"><strong className="block break-words">{row.studentName}</strong><small className="mt-1 block break-words text-zinc-500">Student ID: {row.studentIdLabel||row.admissionNumber||"—"}</small><small className="block break-words text-zinc-500">Father: {row.fatherName||"—"}</small></td><td className="p-2.5 align-middle">{row.className}{row.sectionName?` / ${row.sectionName}`:""}<small className="block text-zinc-500">{row.academicSession||"—"}</small></td><td className="p-2.5 align-middle whitespace-nowrap">{row.month}</td><td className="p-2.5 text-right align-middle font-mono tabular-nums">PKR {Number(row.payableAmountPKR||0).toLocaleString("en-PK",{minimumFractionDigits:2})}</td><td className="p-2.5 text-right align-middle font-mono tabular-nums">PKR {Number(row.paidAmountPKR||0).toLocaleString("en-PK",{minimumFractionDigits:2})}</td><td className="p-2.5 text-right align-middle font-mono font-semibold tabular-nums">PKR {Number(row.remainingAmountPKR||0).toLocaleString("en-PK",{minimumFractionDigits:2})}</td><td className="p-2.5 align-middle"><span className="inline-flex rounded-full bg-zinc-100 px-2.5 py-1 text-[10px] font-semibold text-zinc-700">{String(row.directoryStatus||row.status).replaceAll("_"," ")}</span></td><td className="p-2.5 align-middle whitespace-nowrap"><div className="flex flex-nowrap items-center gap-1"><button type="button" title="View challan" aria-label={`View challan ${row.challanNumber}`} disabled={busy} onClick={()=>void viewGeneratedRow(row)} className="inline-flex items-center gap-1 rounded border px-2 py-1.5 font-semibold disabled:opacity-50"><Eye size={14}/>View</button><button type="button" title="Print challan" aria-label={`Print challan ${row.challanNumber}`} disabled={busy} onClick={()=>void printGeneratedRow(row)} className="inline-flex items-center gap-1 rounded border border-red-200 bg-red-50 px-2 py-1.5 font-semibold text-red-800 disabled:opacity-50"><Printer size={14}/>Print</button><button type="button" title="Download challan PDF" aria-label={`Download challan ${row.challanNumber}`} disabled={busy} onClick={()=>void downloadGeneratedChallan(row)} className="inline-flex items-center gap-1 rounded border px-2 py-1.5 font-semibold disabled:opacity-50"><Download size={14}/>Download</button></div></td></tr>)}</tbody>
            </table>
          </TableScroll>
        </div>
        <div className="flex items-center justify-between"><span className="text-xs text-zinc-500">Page {directoryPage+1} of {Math.max(1,Math.ceil(directoryTotal/50))}</span><div className="flex gap-2"><button type="button" disabled={directoryPage===0||directoryLoading} onClick={()=>setDirectoryPage(page=>Math.max(0,page-1))} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Previous</button><button type="button" disabled={(directoryPage+1)*50>=directoryTotal||directoryLoading} onClick={()=>setDirectoryPage(page=>page+1)} className="rounded border px-3 py-2 text-sm disabled:opacity-40">Next</button></div></div>
      </section>}
      {renderFailures.length > 0 && <section aria-label="Challans needing another layout" className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"><h2 className="font-semibold">Some challans need a larger print cell</h2><p>The valid records remain available in the PDF. Retry an affected challan using one copy per A4 page; this is a preview-only layout and does not change saved templates.</p>{renderFailures.map((failure:any)=><div key={failure.challanId} className="flex flex-wrap items-center justify-between gap-2 border-t border-amber-200 pt-2"><span>{failure.challanNumber} · {failure.field}</span><button type="button" disabled={busy} onClick={()=>void retryWithSuggestedLayout(failure)} className="rounded border border-amber-700 px-3 py-1.5 font-medium disabled:opacity-50">Retry on one copy per page</button></div>)}</section>}
      {activeTab==="generate"&&<section className="space-y-5 rounded-lg border border-zinc-200 bg-white p-5 sm:p-6">
        <div className="border-b border-zinc-100 pb-4">
          <h2 className="font-semibold text-zinc-900">
            01  -  Choose the billing group
          </h2>
          <p className="mt-1 text-sm text-zinc-500">
            Load a class and month to select students, generate challans or
            print saved invoices.
          </p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["academicSessionId", "Academic session", options.sessions],
            ["classId", "Class", options.classes],
            [
              "sectionId",
              "Section",
              options.sections.filter((s: any) => s.classId === form.classId),
            ],
          ].map(([k, label, list]: any) => (
            <label key={k} className="grid gap-1 text-xs font-semibold">
              {label}
              <select
                disabled={busy || (k === "sectionId" && form.classId === "ALL")}
                value={(form as any)[k]}
                onChange={(e) => change(k, e.target.value)}
                className="min-h-11 min-w-0 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100"
              >
                <option value="">
                  {k === "sectionId" ? "All sections" : "Choose " + label}
                </option>
                {k === "classId" && <option value="ALL">Entire school · all classes</option>}
                {list.map((r: any) => (
                  <option key={r._id} value={r._id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <label className="grid gap-1 text-xs font-semibold">
            Fee month
            <input
              type="month"
              disabled={busy}
              value={form.month}
              onChange={(e) => change("month", e.target.value)}
              className="min-h-11 min-w-0 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-100"
            />
          </label>
        </div>
        <button
          disabled={busy || !form.classId || !form.academicSessionId}
          onClick={() => void load()}
          className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
        >
          Load class students & saved challans
        </button>
        {progress && (
          <p role="status" className="text-sm">
            {progress}
          </p>
        )}
        {!!rows.length && (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <PhotoRecordPicker
                records={rows}
                value={student}
                onChange={setStudent}
              />
              <p className="self-center text-xs text-zinc-600 sm:col-span-2 xl:col-span-3">
                Due dates, discounts, concessions, and late fine rules are taken from each student’s assigned fee structure for the selected fee month.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              {canGenerate && (
                <button
                  disabled={busy || !student}
                  onClick={() => void generate(true)}
                  className="rounded border px-3 py-2 text-sm disabled:opacity-50"
                >
                  Generate individual challan
                </button>
              )}
              <button
                disabled={busy || !student}
                onClick={() => prepare(true)}
                className="rounded border px-3 py-2 text-sm disabled:opacity-50"
              >
                Preview individual challan
              </button>
              <button
                disabled={busy}
                onClick={() => setChecked(v=>Array.from(new Set([...v,...visibleRows.map(s=>s._id)])))}
                className="text-sm underline"
              >
                Select visible
              </button>
              <button
                disabled={busy}
                onClick={() => setChecked([])}
                className="text-sm underline"
              >
                Clear selection
              </button>
            </div>
            <RecordFilters search={search} onSearch={setSearch} placeholder="Search student, admission or roll number" count={visibleRows.length} total={rows.length} onReset={()=>setSearch("")}/>
            <div className="max-h-80 overflow-auto rounded-lg border">
              {visibleRows.map((s) => (
                <label
                  key={s._id}
                  className="flex items-center gap-3 border-b p-3 text-sm"
                >
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={checked.includes(s._id)}
                    onChange={(e) =>
                      setChecked((v) =>
                        e.target.checked
                          ? [...v, s._id]
                          : v.filter((id) => id !== s._id),
                      )
                    }
                  />
                  <StudentAvatar student={s} />
                  <span className="flex-1">
                    {s.name}
                    <small className="block text-zinc-500">
                      {s.admissionNumber || s.studentId} · {s.className} /{" "}
                      {s.sectionName}
                    </small>
                  </span>
                  <span className="text-xs">
                    {bills.some((b) => String(b.studentId) === s._id)
                      ? "Saved challan"
                      : "Not generated"}
                  </span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap gap-3">
              {canGenerate && (
                <button
                  disabled={busy || !checked.length}
                  onClick={() => void generate()}
                  className="rounded-lg border px-4 py-2 text-sm disabled:opacity-50"
                >
                  Generate selected ({checked.length})
                </button>
              )}
              <button
                disabled={busy || !checked.length}
                onClick={() => prepare()}
                className="rounded-lg bg-school-primary px-4 py-2 text-sm text-white disabled:opacity-50"
              >
                Prepare bulk print ({checked.length} students)
              </button>
            </div>
          </>
        )}
      </section>}
      {!!documents.length && (
        <section className="space-y-3">
          <div className="flex items-center gap-3">
            <strong>
              {documents.length} challan record(s) rendered{copyLabels.length ? ` · ${documents.length * copyLabels.length} selected copies` : ""}
            </strong>
            <button disabled={busy||!pdfReady} onClick={() => void print()} className="inline-flex items-center gap-2 rounded-lg border bg-white px-4 py-2 text-sm disabled:opacity-50"><Printer size={16}/>{pdfReady?"Print Challan":"Loading PDF…"}</button>
          </div>
          {pdfUrl && <a className="inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm" href={pdfUrl} download="fee-challans.pdf"><Download size={16}/>Download PDF</a>}
          <iframe ref={challanPreviewRoot} title="Active-template fee challan PDF preview" src={pdfUrl} onLoad={()=>{setPdfReady(true);if(printAfterLoad){setPrintAfterLoad(false);setTimeout(()=>{challanPreviewRoot.current?.contentWindow?.focus();challanPreviewRoot.current?.contentWindow?.print();},250);}}} className="h-[75vh] w-full rounded border bg-zinc-100" />

        </section>
      )}
    </main>
  );
}
