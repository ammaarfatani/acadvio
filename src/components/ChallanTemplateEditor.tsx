"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch } from "@/lib/api";
import { ChallanTemplate, ReceiptSettings, challanTemplateSchema, defaultChallanTemplate, defaultReceiptSettings, receiptSettingsSchema } from "@/lib/challan-template";
import { Download, Printer, RotateCcw, Save } from "lucide-react";
import { FeeDocument } from "./SchoolDocuments";
import { printSchoolDocument } from "@/lib/print-school-document";

const COPY_OPTIONS = ["SCHOOL COPY", "BANK COPY", "STUDENT COPY", "PARENT COPY", "OFFICE COPY"];
const fieldNames: Record<string, string> = { schoolLogo:"School logo", schoolAddress:"School address", schoolContact:"School contact details", guardianName:"Guardian name", rollNumber:"Roll number", issueDate:"Issue date", previousDues:"Previous dues", scholarship:"Scholarship / concession", bankDetails:"Bank details", paymentInstructions:"Payment instructions", signatures:"Signatures", stamp:"School stamp" };

export default function ChallanTemplateEditor({ onBack, initialTab = "challan" }: { onBack?: () => void; initialTab?: "challan" | "receipt" }) {
  const [style, setStyle] = useState<ChallanTemplate>(defaultChallanTemplate());
  const [receipt, setReceipt] = useState<ReceiptSettings>(defaultReceiptSettings());
  const [paymentInstructions, setPaymentInstructions] = useState("");
  const [revision, setRevision] = useState<number | null>(null);
  const [preview, setPreview] = useState("");
  const [previewReady, setPreviewReady] = useState(false);
  const [previewFailures, setPreviewFailures] = useState<any[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const tab = initialTab;
  const frame = useRef<HTMLIFrameElement>(null);
  const receiptPreviewRoot = useRef<HTMLDivElement>(null);
  const valid = useMemo(() => challanTemplateSchema.safeParse(style).success && receiptSettingsSchema.safeParse(receipt).success, [style, receipt]);
  useEffect(() => { apiFetch("/school-documents/fee-settings").then(r => { setStyle(challanTemplateSchema.parse(r.data.challanTemplate)); setReceipt(receiptSettingsSchema.parse(r.data.receiptSettings || {})); setPaymentInstructions(r.data.paymentInstructions || ""); setRevision(r.data.revision); }).catch(e => setError(e.message)); }, []);
  useEffect(() => {
    if (revision === null) return;
    setPreviewReady(false);
    setPreview("");
    let active = true, url = "";
    const timer = setTimeout(async () => {
      const parsed = challanTemplateSchema.safeParse(style);
      if (!parsed.success) return;
      try {
        const r = await apiFetch("/school-documents/challan-preview", { method:"POST", body:JSON.stringify(parsed.data) });
        if (!active) return;
        url = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.data.file), c => c.charCodeAt(0))], {type:"application/pdf"}));
        setPreviewReady(false); setPreview(url); setPreviewFailures(r.data.failures || []); setError("");
      } catch (e:any) { if (active) setError(e.message); }
    }, 350);
    return () => { active = false; clearTimeout(timer); if (url) URL.revokeObjectURL(url); };
  }, [style, revision]);
  async function save() {
    setBusy(true); setError(""); setNotice("");
    try {
      const r = await apiFetch("/school-documents/fee-settings", {method:"PUT", body:JSON.stringify({revision, challanTemplate:challanTemplateSchema.parse(style), receiptSettings:receiptSettingsSchema.parse(receipt), paymentInstructions})});
      setRevision(r.data.revision); setStyle(challanTemplateSchema.parse(r.data.challanTemplate)); setNotice("Template saved and confirmed as this school's active challan layout. Preview, print, downloads, and existing challans now use it.");
    } catch(e:any) { setError(e.message); } finally { setBusy(false); }
  }
  async function reset() {
    setStyle(defaultChallanTemplate()); setReceipt(defaultReceiptSettings()); setPaymentInstructions("");
    setNotice("Defaults loaded into the editor. Save Settings to apply them.");
  }
  const set = (key:keyof ChallanTemplate, value:any) => setStyle(s => ({...s,[key]:value}));
  const setReceiptValue = (key:keyof ReceiptSettings, value:any) => setReceipt(s => ({...s,[key]:value}));
  const copiesCount = style.copyLabels.length;
  function setPageGrid(rows:number,columns:number) {
    setStyle(s=>({...s,copiesPerPage:(rows*columns) as any,rows,columns}));
  }
  function setReceiptPageCopies(count:number) {
    const candidates = [[count,1],[2,Math.ceil(count/2)],[1,count]];
    const [rows,columns] = candidates.find(([r,c])=>r*c===count) || [count,1];
    setReceipt(s=>({...s,copiesPerPage:count as any,rows,columns}));
  }
  return <main className="space-y-5">
    {onBack && <button onClick={onBack} className="text-sm underline">← All document templates</button>}
    <header><p className="text-xs font-semibold uppercase tracking-wide text-red-700">School Document Templates · Finance</p><h1 className="mt-1 text-2xl font-semibold">{tab === "challan" ? "Fee Challan Template" : "Fee Payment Receipt Template"}</h1><p className="mt-1 text-sm text-zinc-600">Choose the school’s active document design, copy set and print layout.</p></header>
    {error && <p role="alert" className="rounded border border-red-300 p-3 text-red-700">{error}</p>}{notice && <p role="status" className="rounded border border-green-300 p-3">{notice}</p>}
    {tab==="challan" ? <div className="grid gap-5 xl:grid-cols-[380px_1fr]">
      <fieldset disabled={busy||revision===null} className="max-h-[75vh] space-y-4 overflow-auto rounded border bg-white p-4">
        <h2 className="font-semibold">Template selection</h2>
        <div className="grid gap-2 sm:grid-cols-3">{([{id:"classic",name:"Acadivo Default",desc:"Professional Acadivo challan"},{id:"traditional",name:"Traditional School Challan",desc:"Compact ruled portrait voucher"},{id:"modern",name:"Modern Custom",desc:"School-colored custom style"}] as const).map(p=><button key={p.id} type="button" aria-pressed={style.design===p.id} onClick={()=>set("design",p.id)} className={`rounded border p-3 text-left ${style.design===p.id?"border-red-600 bg-red-50":""}`}><strong className="block text-sm">{p.name}</strong><span className="text-xs text-zinc-600">{p.desc}</span></button>)}</div>
        <h2 className="pt-2 font-semibold">Copy configuration</h2>
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Copies per student</legend>{COPY_OPTIONS.map(name=><label key={name} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={style.copyLabels.includes(name)} onChange={e=>{const next=e.target.checked?[...style.copyLabels,name]:style.copyLabels.filter(v=>v!==name);set("copyLabels",next);}}/>{name}</label>)}<p className="text-xs text-zinc-500">Change copy order with the arrows below.</p>{style.copyLabels.map((name,index)=><div key={name} className="flex items-center justify-between rounded bg-zinc-50 px-2 py-1 text-sm"><span>{index+1}. {name}</span><span><button type="button" aria-label={`Move ${name} up`} disabled={!index} onClick={()=>set("copyLabels",style.copyLabels.map((x,i)=>i===index?style.copyLabels[index-1]:i===index-1?style.copyLabels[index]:x))} className="px-2 disabled:opacity-30">↑</button><button type="button" aria-label={`Move ${name} down`} disabled={index===style.copyLabels.length-1} onClick={()=>set("copyLabels",style.copyLabels.map((x,i)=>i===index?style.copyLabels[index+1]:i===index+1?style.copyLabels[index]:x))} className="px-2 disabled:opacity-30">↓</button></span></div>)}</fieldset>
        <h2 className="pt-2 font-semibold">Page and print layout</h2>
        <label className="grid gap-1 text-sm">A4 challan grid<select className="border p-2" value={`${style.rows}x${style.columns}`} onChange={e=>{const [rows,columns]=e.target.value.split("x").map(Number);setPageGrid(rows,columns);}}>{[[1,1],[1,2],[1,3],[2,1],[2,2]].map(([rows,columns])=><option key={`${rows}x${columns}`} value={`${rows}x${columns}`}>{rows} row{rows===1?"":"s"} × {columns} column{columns===1?"":"s"} · {rows*columns} challan cell{rows*columns===1?"":"s"}</option>)}</select></label>
        {copiesCount > style.copiesPerPage && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">The selected copies will span multiple A4 sheets for each student. Copy labels remain in order and no copy is omitted.</p>}
        <p className="text-xs text-zinc-600">A4 portrait · {style.rows} row{style.rows===1?"":"s"} × {style.columns} column{style.columns===1?"":"s"}. {copiesCount>style.copiesPerPage?`Each student’s ${copiesCount} selected copies span ${Math.ceil(copiesCount/style.copiesPerPage)} sheets.`:`${Math.floor(style.copiesPerPage/copiesCount)} complete student challan(s) fit on a sheet.`}</p>
        {style.copiesPerPage % copiesCount !== 0 && copiesCount <= style.copiesPerPage && <p role="status" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">A sheet may have unused cells so each student’s selected copy set stays together.</p>}
        <label className="grid gap-1 text-sm">Challan dimensions<select className="border p-2" value={style.dimensionMode} onChange={e=>set("dimensionMode",e.target.value)}><option value="AUTO">Automatic, fill available grid</option><option value="CUSTOM">Custom dimensions</option></select></label>
        {style.dimensionMode==="CUSTOM"&&<div className="grid grid-cols-2 gap-3"><label className="grid gap-1 text-sm">Width (mm)<input className="border p-2" type="number" min="45" max="210" value={style.challanWidthMm} onChange={e=>set("challanWidthMm",Number(e.target.value))}/></label><label className="grid gap-1 text-sm">Height (mm)<input className="border p-2" type="number" min="55" max="297" value={style.challanHeightMm} onChange={e=>set("challanHeightMm",Number(e.target.value))}/></label></div>}
        <div className="grid grid-cols-2 gap-3"><label className="grid gap-1 text-sm">Page margin (mm)<input className="border p-2" type="number" min="0" max="20" value={style.pageMarginMm} onChange={e=>set("pageMarginMm",Number(e.target.value))}/></label><label className="grid gap-1 text-sm">Copy spacing (mm)<input className="border p-2" type="number" min="0" max="15" value={style.copySpacingMm} onChange={e=>set("copySpacingMm",Number(e.target.value))}/></label></div>
        <label className="flex gap-2 text-sm"><input type="checkbox" checked={style.separatorLines} onChange={e=>set("separatorLines",e.target.checked)}/>Print cutting/separator lines</label>
        <label className="grid gap-1 text-sm">Existing custom style<select className="border p-2" value={style.design} onChange={e=>set("design",e.target.value)}><option value="classic">Acadivo Default</option><option value="traditional">Traditional School Challan</option><option value="modern">Modern Custom</option><option value="minimal">Minimal black and white</option></select></label>
        <label className="grid gap-1 text-sm">Brand color<input type="color" value={style.color} onChange={e=>set("color",e.target.value)}/></label>
        <h3 className="pt-2 font-medium">Document customization</h3>{Object.entries(fieldNames).map(([key,label])=><label key={key} className="flex gap-2 text-sm"><input type="checkbox" checked={(style.fieldVisibility as any)[key]} onChange={e=>setStyle(s=>({...s,fieldVisibility:{...s.fieldVisibility,[key]:e.target.checked}}))}/>{label}</label>)}<label className="grid gap-1 text-sm">Payment instructions<textarea maxLength={2000} value={paymentInstructions} onChange={e=>setPaymentInstructions(e.target.value)} className="min-h-20 rounded border p-2" placeholder="Instructions shown with the school bank details"/></label>
      </fieldset>
      <section className="min-w-0 space-y-3"><p className="text-sm text-zinc-600">Live PDF preview uses the same backend renderer as downloaded, bulk and reprinted challans.</p>{previewFailures.length>0&&<div role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950"><p>{previewFailures.length} preview record(s) need a larger print cell: {previewFailures.map((x:any)=>`${x.challanNumber} · ${x.field}`).join("; ")}.</p><button type="button" onClick={()=>{setStyle(previewFailures[0].suggestedTemplate);setNotice("Preview switched to one challan copy per A4 page. Save to make this layout active.");}} className="mt-2 rounded border border-amber-700 px-3 py-1.5 font-medium">Preview with one copy per A4 page</button></div>}{preview?<><div className="flex flex-wrap gap-2"><button type="button" disabled={!previewReady} onClick={()=>frame.current?.contentWindow?.print()} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm disabled:opacity-50"><Printer size={16}/>{previewReady?"Test Print":"Loading preview…"}</button><a href={preview} download="fee-challan-preview.pdf" className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm"><Download size={16}/>Preview / Download PDF</a></div><iframe ref={frame} title="Fee challan PDF preview" src={preview} onLoad={()=>setPreviewReady(true)} className="h-[75vh] w-full rounded border bg-zinc-100"/></>:<div className="grid h-64 place-items-center rounded border bg-zinc-50 text-sm text-zinc-500">{revision===null?"Loading school settings…":"Adjust valid settings to generate a preview."}</div>}</section>
    </div> : <div className="grid gap-5 xl:grid-cols-[380px_1fr]"><fieldset disabled={busy||revision===null} className="space-y-4 rounded border bg-white p-4"><h2 className="font-semibold">Receipt layout</h2>
      <fieldset className="space-y-2"><legend className="text-sm font-medium">Receipt copies</legend>{["PAYER COPY","SCHOOL COPY","OFFICE COPY"].map(label=><label key={label} className="flex gap-2 text-sm"><input type="checkbox" checked={receipt.copyLabels.includes(label)} onChange={e=>setReceiptValue("copyLabels",e.target.checked?[...receipt.copyLabels,label]:receipt.copyLabels.filter(v=>v!==label))}/>{label}</label>)}</fieldset>
      <label className="grid gap-1 text-sm">Paper<select className="border p-2" value={receipt.pageSize} onChange={e=>setReceiptValue("pageSize",e.target.value)}>{["A4","A5","Letter"].map(x=><option key={x}>{x}</option>)}</select></label><label className="grid gap-1 text-sm">Orientation<select className="border p-2" value={receipt.orientation} onChange={e=>setReceiptValue("orientation",e.target.value)}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
      <label className="grid gap-1 text-sm">Total receipt copies per page<select className="border p-2" value={receipt.copiesPerPage} onChange={e=>setReceiptPageCopies(Number(e.target.value))}>{[1,2,3,4,6].map(n=><option key={n}>{n}</option>)}</select></label><div className="grid grid-cols-2 gap-3"><label className="grid gap-1 text-sm">Rows<input className="border p-2" type="number" min="1" max="6" value={receipt.rows} onChange={e=>setReceiptValue("rows",Number(e.target.value))}/></label><label className="grid gap-1 text-sm">Columns<input className="border p-2" type="number" min="1" max="6" value={receipt.columns} onChange={e=>setReceiptValue("columns",Number(e.target.value))}/></label></div>
      {([["showGuardian","Guardian"],["showClass","Class and section"],["showPaymentMethod","Payment method"],["showCollector","Collected by"],["showSignatures","Signatures"]] as const).map(([key,label])=><label key={key} className="flex gap-2 text-sm"><input type="checkbox" checked={receipt[key]} onChange={e=>setReceiptValue(key,e.target.checked)}/>{label}</label>)}
      <label className="grid gap-1 text-sm">Footer<textarea className="border p-2" maxLength={300} value={receipt.footer} onChange={e=>setReceiptValue("footer",e.target.value)}/></label>
      </fieldset><section className="space-y-3 rounded border bg-white p-6"><div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">Receipt preview</h2><button type="button" onClick={()=>void printSchoolDocument(receiptPreviewRoot.current).catch((e:any)=>setError(e.message))} className="inline-flex items-center gap-2 rounded border px-3 py-2 text-sm"><Printer size={16}/>Test Print / Save as PDF</button></div><p className="text-sm text-zinc-600">This is the same saved receipt component used for collection and reprinting. It uses synthetic payment data.</p><div ref={receiptPreviewRoot}><FeeDocument challan={{studentName:"Sample Student",fatherName:"Sample Guardian",className:"Sample Class",month:"2026-11",feeBreakdown:{tuitionFee:3500},totalAmountPKR:3500,remainingAmountPKR:0,documentSnapshot:{school:{name:"Sample Acadivo School",address:"Sample address",phone:"0000"},student:{name:"Sample Student",parentInfo:{fatherName:"Sample Guardian"},className:"Sample Class"},month:"2026-11",feeBreakdown:{tuitionFee:3500}}}} payment={{amountPKR:3500,receiptNumber:"PREVIEW-001",paidAt:new Date(),paymentMethod:"Cash",balanceAfterPKR:0,collectedByUserName:"Sample finance user",studentName:"Sample Student",className:"Sample Class",documentSnapshot:{receiptSettings:receipt,school:{name:"Sample Acadivo School",address:"Sample address",phone:"0000"},student:{name:"Sample Student",parentInfo:{fatherName:"Sample Guardian"},className:"Sample Class"},month:"2026-11",feeBreakdown:{tuitionFee:3500}}}}/></div><p className="text-sm text-zinc-500">{receipt.rows} × {receipt.columns} layout · {receipt.copiesPerPage} total per page · {receipt.pageSize} {receipt.orientation}</p></section></div>}
    <footer className="flex flex-wrap gap-2 border-t pt-4"><button disabled={!valid||revision===null||busy} type="button" onClick={()=>void save()} className="inline-flex items-center gap-2 rounded bg-red-700 px-4 py-2 text-white disabled:opacity-50"><Save size={16}/>{busy?"Saving…":`Save & Set Active ${tab === "challan" ? "Template" : "Receipt"}`}</button><button disabled={busy} type="button" onClick={()=>void reset()} className="inline-flex items-center gap-2 rounded border px-4 py-2"><RotateCcw size={16}/>Reset to Default</button></footer>
  </main>;
}
