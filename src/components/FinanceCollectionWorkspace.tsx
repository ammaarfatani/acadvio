"use client";
import {TableScroll} from "@/components/TableScroll";

import {RecordFilters,matchesRecordSearch} from "@/components/RecordFilters";
import { useRecordRefresh } from "@/lib/use-record-refresh";
import { invoiceTotals } from "@/lib/fee-math";
import { StudentAvatar } from "@/components/StudentAvatar";

import { Presence } from "@/components/Motion";
import { confirmAction, requestReason } from "@/components/ConfirmationHost";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DollarSign, Search, CheckCircle2, Printer, X } from "lucide-react";
import { financeApi } from "@/lib/financeApi";
import { schoolAdminApi } from "@/lib/schoolAdminApi";
import { feeMonthFromRecord, feeMonthLabel } from "@/lib/fee-math";
import FinancialDocumentPreview from "@/components/FinancialDocumentPreview";
import { FinanceMetricCard } from "@/components/FinanceMetricCard";
import { BadgeDollarSign, CircleDollarSign, Clock3, Coins, ListChecks, ReceiptText, TriangleAlert } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { allocateOldestFirst, calculateFeeAllocation } from "@/lib/fee-collection-math";
import { filterOptionsByParent } from "@/lib/record-filter-options";

interface ChallanRecord {
  id: string;
  challanNo: string;
  studentName: string;
  studentId: string;
  rollNo: string;
  admissionNo: string;
  fatherName?: string;
  className: string;
  feeStructureTitle?: string;
  classCategoryName?: string;
  classId?: string;
  classCategoryId?: string;
  sectionId?: string;
  academicSessionId?: string;
  sectionName?: string;
  academicSession?: string;
  month: string;
  monthKey?: string;
  dueDate: string;
  previousBalance: number;
  currentCharges: number;
  discount: number;
  lateFee: number;
  totalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  status: "PAID" | "PENDING" | "PARTIAL" | "PARTIALLY_PAID" | "UNPAID" | "OVERDUE" | "ZERO_BALANCE" | "VOIDED" | "NO_FEE_GENERATED" | "FREE_ZERO_PAYABLE";
}
const formatPKR = (value: number) => Number(value || 0).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function FinanceCollectionWorkspace() {
  const { user } = useAuth();
  const canAdjustFees = Boolean(user?.permissions?.includes("fees.update"));
  const requestId = useRef("");
  const [search, setSearch] = useState("");
  const [filterClass,setFilterClass]=useState(""),[filterMonth,setFilterMonth]=useState(()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Karachi"}).format(new Date()).slice(0,7)),[filterSection,setFilterSection]=useState(""),[filterCategory,setFilterCategory]=useState(""),[filterSession,setFilterSession]=useState("");
  const [filterOptions,setFilterOptions]=useState<any>({classes:[],sections:[],categories:[],sessions:[]});
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [notice, setNotice] = useState<string | null>(null);
  const [challans, setChallans] = useState<ChallanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [receipt, setReceipt] = useState<any>(null);
  const [openingReceipt, setOpeningReceipt] = useState(false);
  const [ledger, setLedger] = useState<any>(null);
  const [openingLedger, setOpeningLedger] = useState(false);

  const loadChallans = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const selectedSession:any = filterOptions.sessions.find((row:any)=>String(row._id)===filterSession) || filterOptions.sessions.find((row:any)=>row.isCurrent || row.isActive || row.status==="ACTIVE");
      if(selectedSession?._id){
        const allStudents:any[]=[]; let skip=0;
        while(true){const response=await financeApi.getCollectionDirectory({month:filterMonth,academicSessionId:String(selectedSession._id),...(filterCategory?{classCategoryId:filterCategory}:{}),...(filterClass?{classId:filterClass}:{}),...(filterSection?{sectionId:filterSection}:{}),...(statusFilter!=="ALL"?{status:statusFilter}:{}),...(search.trim()?{search:search.trim()}:{}),skip,limit:200}); const page=response.data?.students||[];allStudents.push(...page);if(!response.data?.next)break;skip=response.data.next;}
        setChallans(allStudents.map((item:any)=>{const classId=String(item.classId?._id||item.classId||"");const klass=filterOptions.classes.find((row:any)=>String(row._id)===classId);return{id:String(item.challanIds?.[0]||item._id),studentId:String(item._id),challanNo:item.challanNumber||"—",studentName:item.name,fatherName:item.fatherName||"",rollNo:item.rollNumber||"",admissionNo:item.admissionNumber||item.studentId||"",className:item.className||"",classId,classCategoryName:item.classCategoryName||klass?.classCategoryName,classCategoryId:String(item.classCategoryId?._id||item.classCategoryId||klass?.classCategoryId||""),sectionName:item.sectionName,sectionId:String(item.sectionId?._id||item.sectionId||""),academicSession:item.academicSession,academicSessionId:String(item.academicSessionId?._id||item.academicSessionId||""),month:feeMonthLabel(item.month),monthKey:item.month,dueDate:item.dueDate||"",previousBalance:Number(item.previousBalance||0),currentCharges:Number(item.currentCharges||0),discount:Number(item.discount||0),lateFee:Number(item.lateFee||0),totalAmount:Number(item.totalPayablePKR||0),paidAmount:Number(item.paidAmountPKR||0),remainingAmount:Number(item.remainingAmountPKR||0),status:item.paymentStatus} as ChallanRecord;}));
        return;
      }
      const allRows: any[] = [];
      let skip = 0;
      while (true) {
        const response = await financeApi.getChallans({ limit: 1000, skip });
        const page = response.data || [];
        allRows.push(...page);
        if (page.length < 1000) break;
        skip += page.length;
      }
      setChallans(
        allRows.map((item: any) => ({
          id: String(item._id),
          studentId: String(item.studentId?._id || item.studentId),
          challanNo: item.challanNumber,
          studentName: item.studentName,
          rollNo: item.rollNumber,
          admissionNo: item.admissionNumber || "",
          className: item.className,
          classId: String(item.classId?._id || item.classId || ""),
          feeStructureTitle: item.feeStructureTitle,
          classCategoryName: item.classCategoryName || filterOptions.classes.find((row:any)=>String(row._id)===String(item.classId?._id||item.classId))?.classCategoryName,
          classCategoryId: String(item.classCategoryId?._id || item.classCategoryId || filterOptions.classes.find((row:any)=>String(row._id)===String(item.classId?._id||item.classId))?.classCategoryId || ""),
          sectionName: item.sectionName,
          sectionId: String(item.sectionId?._id || item.sectionId || ""),
          academicSession: item.academicSession,
          month: feeMonthFromRecord(item.month, item.dueDate) ? feeMonthLabel(feeMonthFromRecord(item.month, item.dueDate)!) : typeof item.month === "string" && /^[A-Za-z]+$/.test(item.month.trim()) ? `${item.month.trim()} (year unavailable)` : "Unrecognized billing month",
          monthKey: feeMonthFromRecord(item.month, item.dueDate),
          dueDate: item.dueDate,
          previousBalance: item.previousBalance || 0,
          currentCharges: ["admissionFee", "tuitionFee", "examFee", "transportFee", "libraryFee", "computerFee", "otherCharges"].reduce((sum: number, key) => sum + Number(item.feeBreakdown?.[key] || 0), 0) + (Array.isArray(item.feeBreakdown?.customCharges) ? item.feeBreakdown.customCharges.reduce((sum: number, charge: any) => sum + Number(charge.amount || 0), 0) : 0),
          discount:
            Number(item.feeBreakdown?.discount || 0) +
            Number(item.feeBreakdown?.scholarship || 0),
          lateFee: item.feeBreakdown?.lateFeeFine || 0,
          totalAmount: item.totalAmountPKR,
          paidAmount: item.paidAmountPKR,
          remainingAmount: item.currentPayablePKR ?? item.remainingAmountPKR,
          status: ["PAID", "VOIDED"].includes(item.status) ? item.status : (item.currentPayablePKR ?? item.remainingAmountPKR) <= 0 ? "ZERO_BALANCE" : item.paidAmountPKR > 0 ? "PARTIAL" : new Date(item.dueDate).getTime() < new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()) + "T00:00:00").getTime() ? "OVERDUE" : item.status,
        })),
      );
    } catch (error: any) {
      setLoadError(error?.message || "Unable to load fee challans.");
      setChallans([]);
    } finally {
      setLoading(false);
    }
  }, [filterMonth,filterSession,filterCategory,filterClass,filterSection,filterOptions,search,statusFilter]);
  useEffect(() => {
    void loadChallans();
  }, [loadChallans]);

  useEffect(() => {
    let live = true;
    Promise.allSettled([
      schoolAdminApi.getClasses(), schoolAdminApi.getClassCategories({ status: "ACTIVE" }), schoolAdminApi.getAcademicSessions(), schoolAdminApi.getSections(),
    ]).then(([classes, categories, sessions, sections]) => {
      if (!live) return;
      setFilterOptions({
        classes: classes.status === "fulfilled" ? classes.value.data || [] : [],
        categories: categories.status === "fulfilled" ? categories.value.data || [] : [],
        sessions: sessions.status === "fulfilled" ? sessions.value.data || [] : [],
        sections: sections.status === "fulfilled" ? sections.value.data || [] : [],
      });
      const availableSessions=sessions.status === "fulfilled" ? sessions.value.data || [] : [];
      const defaultSession=availableSessions.find((row:any)=>row.isCurrent||row.isActive||row.status==="ACTIVE")||availableSessions[0];
      if(defaultSession) setFilterSession((current:string)=>current||String(defaultSession._id));
    });
    return () => { live = false; };
  }, []);

  const eligibleSectionOptions = useMemo(() => filterOptionsByParent(filterOptions.sections, filterClass).filter((section:any) => {
    if (filterCategory) {
      const categoryClasses = filterOptions.classes.filter((item:any) => String(item.classCategoryId) === filterCategory).map((item:any) => String(item._id));
      if (!categoryClasses.includes(String(section.classId))) return false;
    }
    return true;
  }), [filterOptions.sections, filterOptions.classes, filterClass, filterCategory]);
  useEffect(() => {
    if (filterSection && !eligibleSectionOptions.some((section:any) => String(section._id) === filterSection)) setFilterSection("");
  }, [filterSection, eligibleSectionOptions]);

  useRecordRefresh(loadChallans, ["finance"]);
  // Modal Collect State
  const [selectedChallan, setSelectedChallan] = useState<ChallanRecord | null>(
    null,
  );
  const [collectionObligations, setCollectionObligations] = useState<any[]>([]);
  const [selectedObligationIds, setSelectedObligationIds] = useState<string[]>([]);
  const [obligationAmounts, setObligationAmounts] = useState<Record<string, number>>({});
  const [discountAdjustments, setDiscountAdjustments] = useState<Record<string, number>>({});
  const [discountReasons, setDiscountReasons] = useState<Record<string, string>>({});
  const [allocationMode, setAllocationMode] = useState<"MANUAL" | "OLDEST_FIRST">("MANUAL");
  const [autoReceivedAmount, setAutoReceivedAmount] = useState("");
  const [fineAdjustments, setFineAdjustments] = useState<Record<string, number>>({});
  const [fineReasons, setFineReasons] = useState<Record<string, string>>({});
  const [componentModeIds, setComponentModeIds] = useState<string[]>([]);
  const [componentAmounts, setComponentAmounts] = useState<Record<string,Record<string,number>>>({});
  const [loadingObligations, setLoadingObligations] = useState(false);
  const [payMethod, setPayMethod] = useState<
    "Cash" | "Bank Transfer" | "Online" | "Cheque" | "Other"
  >("Cash");
  const [paymentDate, setPaymentDate] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()));
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentRemarks, setPaymentRemarks] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleOpenCollect = async (c: ChallanRecord) => {
    requestId.current = "";
    setSelectedChallan(c);
    setCollectionObligations([]); setSelectedObligationIds([]); setObligationAmounts({}); setDiscountAdjustments({}); setDiscountReasons({}); setAllocationMode("MANUAL"); setAutoReceivedAmount(""); setFineAdjustments({}); setFineReasons({}); setComponentModeIds([]); setComponentAmounts({}); setLoadingObligations(true);
    setPaymentDate(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date()));
    setPaymentReference("");
    setPaymentRemarks("");
    try {
      const response = await financeApi.getCollectionObligations(c.studentId);
      const rows = (response.data?.obligations || []).filter((row:any) => Number(row.payableAmountPKR) > 0);
      setCollectionObligations(rows);
      const currentMonthRows=rows.filter((row:any)=>row.monthKey===filterMonth);
      setSelectedObligationIds(currentMonthRows.map((row:any) => String(row._id)));
      setObligationAmounts(Object.fromEntries(rows.map((row:any) => [String(row._id), Number(row.payableAmountPKR)])));
      setFineAdjustments(Object.fromEntries(rows.map((row:any) => [String(row._id), Number(row.fineAdjustmentLimitPKR||0)])));
    } catch (error:any) { setLoadError(error?.message || "Unable to load outstanding fee obligations."); }
    finally { setLoadingObligations(false); }
  };

  const handleCollectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const allocations = collectionObligations.filter(row => selectedObligationIds.includes(String(row._id))).map(row => { const id=String(row._id); const components=componentModeIds.includes(id)?(row.components||[]).filter((item:any)=>Number(componentAmounts[id]?.[item.key]||0)>0).map((item:any)=>({key:item.key,label:item.label,amountPKR:Number(componentAmounts[id]?.[item.key]||0),feeComponentId:item.feeComponentId,componentType:item.componentType,billingFrequency:item.billingFrequency})):undefined; const fine=Number(fineAdjustments[id] ?? row.fineAdjustmentLimitPKR ?? 0), fineLimit=Number(row.fineAdjustmentLimitPKR||0), discount=Number(discountAdjustments[id]||0); return { challanId:id, amountPKR:components?.length?components.reduce((sum:number,item:any)=>sum+item.amountPKR,0):componentModeIds.includes(id)?0:Number(obligationAmounts[id]||0), ...(components?.length?{components}:{}), ...(fine<fineLimit?{adjustedLateFinePKR:fine,fineAdjustmentReason:fineReasons[id]||""}:{}), ...(discount>0?{discountPKR:discount,discountReason:discountReasons[id]||""}:{}) }; });
    const totalAmount = allocations.reduce((sum,row) => sum + row.amountPKR, 0);
    if (!selectedChallan || !allocations.length || totalAmount <= 0 || allocations.some(row => { const obligation=collectionObligations.find(item=>String(item._id)===row.challanId); const adjustedFine=Number(fineAdjustments[row.challanId]??obligation?.fineAdjustmentLimitPKR??0); const discount=Number(discountAdjustments[row.challanId]||0); const maximum=Number(obligation?.payableAmountPKR||0)-(Number(obligation?.fineAdjustmentLimitPKR||0)-adjustedFine)-discount; return row.amountPKR < 0 || row.amountPKR > maximum+0.01 || (discount>0 && (!canAdjustFees || !discountReasons[row.challanId]?.trim())) || (adjustedFine<Number(obligation?.fineAdjustmentLimitPKR||0) && (!canAdjustFees || !fineReasons[row.challanId]?.trim())); }) || submitting || loadingObligations) return;

    // Confirmation dialog check
    const confirmChoice = await confirmAction(
      `Confirm collecting PKR ${totalAmount.toLocaleString()} across ${allocations.length} fee obligation(s) via ${payMethod} for ${selectedChallan.studentName}?`,
    );
    if (!confirmChoice) return;

    setSubmitting(true);
    try {
      requestId.current ||= crypto.randomUUID();
      const response = await financeApi.collectMultiplePayments({
        requestId: requestId.current,
        studentId: selectedChallan.studentId,
        allocations,
        paymentMethod: payMethod,
        paymentDate,
        transactionReference: paymentReference.trim() || undefined,
        remarks: paymentRemarks.trim() || undefined,
      });
      await loadChallans();
      const firstChallanId = allocations.find(row => row.amountPKR > 0)?.challanId || allocations[0].challanId;
      setSelectedChallan(null);
      requestId.current = "";
      await openReceipt(firstChallanId);
      setNotice(
        `Payment of PKR ${formatPKR(totalAmount)} collected across ${allocations.length} fee obligation(s). Receipt ${response.data?.receiptNumber || ""} is open for printing or download.`,
      );
      setTimeout(() => setNotice(null), 4000);
    } catch (e: any) {
      setLoadError(e.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleVoidChallan = async (c: ChallanRecord) => {
    const reason = await requestReason(
      `Enter the reason for voiding challan ${c.challanNo}.`,
      "Void fee challan",
    );
    if (!reason) return;

    try {
      await financeApi.voidChallan(c.id, reason);
    } catch {
      return;
    }

    await loadChallans();
    setNotice(`Challan ${c.challanNo} voided and audit log recorded.`);
    setTimeout(() => setNotice(null), 3500);
  };

  const openReceipt = async (challanId: string) => {
    if (openingReceipt) return;
    setOpeningReceipt(true);
    setLoadError("");
    try {
      const response = await financeApi.getReceipt(challanId);
      setReceipt(response.data);
    } catch (error: any) {
      setLoadError(error?.message || "Unable to load the payment receipt.");
    } finally {
      setOpeningReceipt(false);
    }
  };

  const openReceiptByPayment = async (paymentId:string) => {
    if (openingReceipt) return;
    setOpeningReceipt(true); setLoadError("");
    try { const response=await financeApi.getReceiptById(paymentId); setReceipt(response.data); }
    catch(error:any){setLoadError(error?.message||"Unable to load the selected payment receipt.");}
    finally{setOpeningReceipt(false);}
  };

  const openLedger = async (studentId: string) => {
    if (openingLedger) return;
    setOpeningLedger(true);
    setLoadError("");
    try {
      const response = await financeApi.getStudentLedger(studentId);
      setLedger(response.data);
    } catch (error: any) {
      setLoadError(error?.message || "Unable to load the student ledger.");
    } finally {
      setOpeningLedger(false);
    }
  };

  const filtered = challans.filter((c) => {
    const matchesSearch = matchesRecordSearch([c.studentName,c.fatherName,c.rollNo,c.admissionNo,c.challanNo,c.className,c.month,c.status],search);
    const matchesStatus = statusFilter === "ALL" || c.status === statusFilter;
    const selectedSession=filterOptions.sessions.find((session:any)=>String(session._id)===filterSession);
    return matchesSearch && matchesStatus && (!filterClass||c.classId===filterClass) && (!filterMonth||c.monthKey===filterMonth) && (!filterSection||c.sectionId===filterSection) && (!filterCategory||c.classCategoryId===filterCategory) && (!selectedSession||c.academicSession===selectedSession.name);
  });

  const totals = invoiceTotals(
    filtered.map((c) => ({
      totalAmountPKR: c.totalAmount,
      paidAmountPKR: c.paidAmount,
      remainingAmountPKR: c.remainingAmount,
      status: c.status,
    })),
  );
  const countStatus = (...statuses: string[]) => new Set(filtered.filter((item) => statuses.includes(String(item.status).toUpperCase())).map((item) => String(item.studentId))).size;
  const monthOptions = Array.from({length:49},(_,index)=>{const date=new Date();date.setDate(1);date.setMonth(date.getMonth()+12-index);const value=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}`;return {value,label:feeMonthLabel(value)};});
  const collectionClassRows=filterOptions.classes.filter((row:any)=>!filterCategory||String(row.classCategoryId)===filterCategory);
  const collectionClassNameCounts=new Map<string,number>(); for(const row of collectionClassRows) collectionClassNameCounts.set(String(row.name||""),(collectionClassNameCounts.get(String(row.name||""))||0)+1);
  const collectionClassOptions=collectionClassRows.map((row:any)=>({value:String(row._id),label:collectionClassNameCounts.get(String(row.name||""))!>1?`${row.name} · ${row.classCategoryName||String(row._id).slice(-4)}`:row.name}));
  const collectionSectionNameCounts=new Map<string,number>(); for(const row of eligibleSectionOptions) {const key=`${row.classId}:${row.name}`;collectionSectionNameCounts.set(key,(collectionSectionNameCounts.get(key)||0)+1);}
  const collectionSectionOptions=eligibleSectionOptions.map((row:any)=>{const klass=filterOptions.classes.find((item:any)=>String(item._id)===String(row.classId));const repeated=collectionSectionNameCounts.get(`${row.classId}:${row.name}`)!>1;const label=filterClass?row.name:`${klass?.name||"Class"} · ${row.name}`;return{value:String(row._id),label:repeated?`${label} · ${String(row._id).slice(-4)}`:label};});
  const selectedCollectionTotals = collectionObligations.filter(row=>selectedObligationIds.includes(String(row._id))).reduce((totals,row)=>{
    const id=String(row._id), outstanding=Number(row.payableAmountPKR||0), fine=Number(row.fineAdjustmentLimitPKR||0), principal=Math.max(0,Number(row.principalOutstandingPKR??(outstanding-fine))), waiver=Math.max(0,fine-Number(fineAdjustments[id]??fine)), discount=Math.min(principal,Math.max(0,Number(discountAdjustments[id]||0)));
    const received=componentModeIds.includes(id)?Object.values(componentAmounts[id]||{}).reduce((sum,value)=>sum+Number(value||0),0):Math.max(0,Number(obligationAmounts[id]||0));
    try { const allocation=calculateFeeAllocation({outstandingPKR:outstanding,outstandingPrincipalPKR:principal,outstandingFinePKR:fine,discountPKR:discount,fineWaiverPKR:waiver,receivedPKR:Math.min(received,Math.max(0,outstanding-discount-waiver))}); return {outstandingPKR:totals.outstandingPKR+outstanding,discountPKR:totals.discountPKR+discount,fineWaiverPKR:totals.fineWaiverPKR+waiver,collectiblePKR:totals.collectiblePKR+allocation.totalCollectiblePKR,receivedPKR:totals.receivedPKR+Math.min(received,allocation.totalCollectiblePKR),remainingPKR:totals.remainingPKR+Math.max(0,allocation.totalCollectiblePKR-received)}; } catch { return {...totals,outstandingPKR:totals.outstandingPKR+outstanding}; }
  },{outstandingPKR:0,discountPKR:0,fineWaiverPKR:0,collectiblePKR:0,receivedPKR:0,remainingPKR:0});
  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-zinc-200 pb-4">
        <div>
          <h1 className="text-2xl font-black text-zinc-950 flex items-center gap-2">
            <DollarSign className="h-6 w-6 text-red-600" />
            Fee Collection & Student Ledger Desk
          </h1>
          <p className="text-xs text-zinc-500">
            Collect payments, generate instant receipts, manage student fee
            accounts and void records
          </p>
        </div>
      </div>

      {loadError && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800"
        >
          {loadError}
        </p>
      )}
      {notice && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-3 rounded-xl text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="finance-metric-grid">
        <FinanceMetricCard label="Total payable" value={loading ? "Loading…" : `PKR ${Number(totals.charged).toLocaleString("en-PK",{minimumFractionDigits:2,maximumFractionDigits:2})}`} icon={Coins} tone="neutral" />
        <FinanceMetricCard label="Collected" value={loading ? "Loading…" : `PKR ${Number(totals.paid).toLocaleString("en-PK",{minimumFractionDigits:2,maximumFractionDigits:2})}`} icon={CircleDollarSign} tone="positive" />
        <FinanceMetricCard label="Outstanding" value={loading ? "Loading…" : `PKR ${Number(totals.pending).toLocaleString("en-PK",{minimumFractionDigits:2,maximumFractionDigits:2})}`} icon={BadgeDollarSign} tone="warning" />
        <FinanceMetricCard label="Paid students" value={loading ? "Loading…" : String(countStatus("PAID"))} icon={ListChecks} tone="positive" />
        <FinanceMetricCard label="Unpaid students" value={loading ? "Loading…" : String(countStatus("UNPAID"))} icon={ReceiptText} tone="neutral" />
        <FinanceMetricCard label="Partially paid" value={loading ? "Loading…" : String(countStatus("PARTIAL","PARTIALLY_PAID"))} icon={Clock3} tone="warning" />
        <FinanceMetricCard label="Overdue fees" value={loading ? "Loading…" : String(countStatus("OVERDUE"))} icon={TriangleAlert} tone="danger" />
      </div>
      <p className="text-xs text-zinc-500">
        Totals follow the search and status filters; voided invoices are
        excluded.
      </p>
      {/* Search & Filter Bar */}
      <div className="bg-white border border-zinc-200 p-4 rounded-xl shadow-xs flex flex-col sm:flex-row justify-between items-center gap-4">
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          {["ALL", "PAID", "UNPAID", "PARTIALLY_PAID", "OVERDUE", "NO_FEE_GENERATED", "FREE_ZERO_PAYABLE"].map(
            (st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all ${
                  statusFilter === st
                    ? "bg-red-600 text-white"
                    : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200"
                }`}
              >
                {st}
              </button>
            ),
          )}
        </div>


      </div>

      <RecordFilters responsiveGrid search={search} onSearch={setSearch} placeholder="Search name, admission, roll, class or challan" count={filtered.length} total={challans.length} filters={[
        {label:"Academic session",value:filterSession,onChange:setFilterSession,options:filterOptions.sessions.map((row:any)=>({value:String(row._id),label:row.name}))},
        {label:"Class category",value:filterCategory,onChange:(value:string)=>{setFilterCategory(value);setFilterClass("");setFilterSection("");},options:filterOptions.categories.map((row:any)=>({value:String(row._id),label:row.name}))},
        {label:"Class",value:filterClass,onChange:(value:string)=>{setFilterClass(value);setFilterSection("");},options:collectionClassOptions},
        {label:"Section",value:filterSection,onChange:setFilterSection,options:collectionSectionOptions},
        {label:"Month",value:filterMonth,onChange:setFilterMonth,options:monthOptions}
      ]} onReset={()=>{setSearch("");setStatusFilter("ALL");setFilterSession("");setFilterCategory("");setFilterClass("");setFilterSection("");setFilterMonth("")}}/>
      {/* Ledger Table */}
      <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <TableScroll><table className="w-full text-left text-xs">
            <thead className="bg-zinc-950 text-white uppercase text-[10px] font-bold">
              <tr>
                <th className="p-3.5">Challan No</th>
                <th className="p-3.5">Student Info</th>
                <th className="p-3.5 text-center">Month</th>
                <th className="p-3.5 text-center">Due date</th>
                <th className="p-3.5 text-center">Prev. Bal</th>
                <th className="p-3.5 text-center">Charges</th>
                <th className="p-3.5 text-center">Discount</th>
                <th className="p-3.5 text-center">Late fine</th>
                <th className="p-3.5 text-center">Total Dues</th>
                <th className="p-3.5 text-center">Paid</th>
                <th className="p-3.5 text-center">Remaining</th>
                <th className="p-3.5 text-center">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {loading ? (
                <tr>
                  <td colSpan={13} className="p-8 text-center text-zinc-500">
                    Loading fee challans…
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={13} className="p-8 text-center text-zinc-500">
                    No fee challans found.
                  </td>
                </tr>
              ) : (
                filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-zinc-50">
                    <td className="p-3.5 font-mono font-bold text-zinc-800">
                      {c.challanNo}
                    </td>
                    <td className="p-3.5">
                      <span className="flex items-center gap-2 font-bold text-zinc-950">
                        <StudentAvatar
                          student={{ _id: c.studentId, name: c.studentName }}
                        />
                        {c.studentName}
                      </span>
                      <span className="text-[10px] text-zinc-500 font-mono">
                        Roll: {c.rollNo} · Father: {c.fatherName || "—"} ({c.className}{c.sectionName ? ` · ${c.sectionName}` : ""}){c.feeStructureTitle ? ` · ${c.feeStructureTitle}` : ""}
                      </span>
                    </td>
                    <td className="p-3.5 text-center font-mono text-zinc-700 text-[11px]">
                      {c.month}
                    </td>
                    <td className="p-3.5 text-center text-zinc-600">{new Date(c.dueDate).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi" })}</td>
                    <td className="p-3.5 text-center font-mono text-zinc-500">
                      PKR {c.previousBalance}
                    </td>
                    <td className="p-3.5 text-center font-mono text-zinc-800 font-semibold">
                      PKR {formatPKR(c.currentCharges)}
                    </td>
                    <td className="p-3.5 text-center font-mono text-emerald-700 font-semibold">
                      -PKR {formatPKR(c.discount)}
                    </td>
                    <td className="p-3.5 text-center font-mono text-amber-700 font-semibold">PKR {formatPKR(c.lateFee)}</td>
                    <td className="p-3.5 text-center font-mono font-bold text-zinc-950">
                      PKR {formatPKR(c.totalAmount)}
                    </td>
                    <td className="p-3.5 text-center font-mono font-bold text-emerald-700">
                      PKR {formatPKR(c.paidAmount)}
                    </td>
                    <td className="p-3.5 text-center font-mono font-bold text-red-600">
                      PKR {formatPKR(c.remainingAmount)}
                    </td>
                    <td className="p-3.5 text-center">
                      {c.status === "PAID" ? (
                        <span className="bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2 py-0.5 rounded">
                          PAID
                        </span>
                      ) : c.status === "PARTIAL" || c.status === "PARTIALLY_PAID" ? (
                        <span className="bg-blue-100 text-blue-800 text-[10px] font-bold px-2 py-0.5 rounded">
                          PARTIAL
                        </span>
                      ) : c.status === "VOIDED" ? (
                        <span className="bg-zinc-100 text-zinc-500 text-[10px] font-bold px-2 py-0.5 rounded">
                          VOIDED
                        </span>
                      ) : c.status === "ZERO_BALANCE" || c.status === "FREE_ZERO_PAYABLE" ? (
                        <span className="bg-sky-100 text-sky-800 text-[10px] font-bold px-2 py-0.5 rounded">ZERO BALANCE</span>
                      ) : c.status === "NO_FEE_GENERATED" ? (
                        <span className="bg-zinc-100 text-zinc-700 text-[10px] font-bold px-2 py-0.5 rounded">NO FEE GENERATED</span>
                      ) : c.status === "OVERDUE" ? (
                        <span className="bg-red-100 text-red-800 text-[10px] font-bold px-2 py-0.5 rounded">OVERDUE</span>
                      ) : (
                        <span className="bg-amber-100 text-amber-800 text-[10px] font-bold px-2 py-0.5 rounded">
                          PENDING
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-right space-x-1">
                      <button disabled={openingLedger} onClick={() => void openLedger(c.studentId)} className="px-2.5 py-1 text-[11px] font-bold border border-zinc-300 rounded hover:bg-zinc-50 disabled:opacity-60">Ledger</button>
                      {c.status !== "PAID" && c.status !== "ZERO_BALANCE" && c.status !== "VOIDED" && c.status !== "NO_FEE_GENERATED" && c.status !== "FREE_ZERO_PAYABLE" && (
                        <button
                          onClick={() => handleOpenCollect(c)}
                          className="px-2.5 py-1 text-[11px] font-bold bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                        >
                          Collect
                        </button>
                      )}
                      {c.paidAmount > 0 && (
                        <button disabled={openingReceipt} onClick={() => void openReceipt(c.id)} className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold bg-zinc-900 text-white rounded hover:bg-zinc-800 disabled:opacity-60">
                          <Printer className="h-3 w-3" /> Receipt
                        </button>
                      )}
                      {c.id !== c.studentId && c.status !== "VOIDED" && (
                        <button
                          onClick={() => handleVoidChallan(c)}
                          className="px-2 py-1 text-[10px] font-bold text-red-600 hover:bg-red-50 rounded"
                          title="Void Challan"
                        >
                          Void
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table></TableScroll>
        </div>
      </div>

      {/* Collect Payment Modal */}
      <Presence show={Boolean(selectedChallan)} kind="modal">
        {selectedChallan && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-h-[92vh] max-w-5xl w-full overflow-y-auto p-5 shadow-xl space-y-4">
              <div className="flex justify-between items-center border-b border-zinc-200 pb-3">
                <h3 className="text-lg font-bold text-zinc-950">
                  Collect Fee Payment
                </h3>
                <button
                  onClick={() => setSelectedChallan(null)}
                  className="text-zinc-400 hover:text-zinc-600"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="bg-zinc-50 border border-zinc-200 p-3 rounded-xl text-xs space-y-1">
                <div>
                  Student:{" "}
                  <strong className="text-zinc-950">
                    {selectedChallan.studentName}
                  </strong>{" "}
                  (Roll {selectedChallan.rollNo})
                </div>
                <div>
                  Challan #:{" "}
                  <span className="font-mono text-zinc-700">
                    {selectedChallan.challanNo}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">Outstanding obligations: <strong>{collectionObligations.length}</strong><span>Selected outstanding: <strong className="font-mono">PKR {formatPKR(selectedCollectionTotals.outstandingPKR)}</strong></span><span>Approved discounts: <strong className="font-mono">PKR {formatPKR(selectedCollectionTotals.discountPKR)}</strong></span><span>Fine waivers: <strong className="font-mono">PKR {formatPKR(selectedCollectionTotals.fineWaiverPKR)}</strong></span><span>Adjusted payable: <strong className="font-mono">PKR {formatPKR(selectedCollectionTotals.collectiblePKR)}</strong></span><span>Received: <strong className="font-mono text-red-600">PKR {formatPKR(selectedCollectionTotals.receivedPKR)}</strong></span><span>Pending after payment: <strong className="font-mono">PKR {formatPKR(selectedCollectionTotals.remainingPKR)}</strong></span></div>
              </div>

              <div className="grid gap-3 rounded-xl border border-blue-100 bg-blue-50/70 p-3 sm:grid-cols-[1fr_auto_auto] sm:items-end">
                <div><label className="mb-1 block font-semibold text-zinc-700">Allocation mode</label><select value={allocationMode} onChange={event=>setAllocationMode(event.target.value as "MANUAL"|"OLDEST_FIRST")} className="w-full rounded-lg border bg-white p-2"><option value="MANUAL">Manual month-wise amounts</option><option value="OLDEST_FIRST">Auto allocate oldest first</option></select></div>
                {allocationMode==="OLDEST_FIRST"&&<><div><label className="mb-1 block font-semibold text-zinc-700">Total received (PKR)</label><input type="number" min="0.01" step="0.01" value={autoReceivedAmount} onChange={event=>setAutoReceivedAmount(event.target.value)} className="w-full rounded-lg border bg-white p-2 text-right font-mono" /></div><button type="button" onClick={()=>{try{const selected=collectionObligations.filter(row=>selectedObligationIds.includes(String(row._id))).slice().sort((a,b)=>new Date(a.dueDate).getTime()-new Date(b.dueDate).getTime()).map(row=>{const id=String(row._id),fine=Number(fineAdjustments[id]??row.fineAdjustmentLimitPKR??0),fineOriginal=Number(row.fineAdjustmentLimitPKR||0),discount=Number(discountAdjustments[id]||0);return{id,outstandingPKR:Number(row.payableAmountPKR||0),outstandingPrincipalPKR:Math.max(0,Number(row.payableAmountPKR||0)-fineOriginal),outstandingFinePKR:fineOriginal,discountPKR:discount,fineWaiverPKR:fineOriginal-fine};});const distributed=allocateOldestFirst(selected,Number(autoReceivedAmount||0));setObligationAmounts(current=>({...current,...Object.fromEntries(distributed.map(item=>[item.id,item.receivedPKR]))}));setComponentModeIds([]);setAllocationMode("MANUAL");}catch(error:any){setLoadError(error.message||"Unable to allocate payment.");}}} className="rounded-lg bg-blue-700 px-4 py-2 font-semibold text-white">Apply allocation</button></>}
              </div>

              <div className="max-h-52 overflow-y-auto rounded-xl border border-zinc-200 divide-y divide-zinc-100">
                {loadingObligations && <p className="p-3 text-sm text-zinc-500">Loading authorized outstanding fee records…</p>}
                {!loadingObligations && !collectionObligations.length && <p className="p-3 text-sm text-zinc-500">No outstanding fee obligations were found for this student.</p>}
                {collectionObligations.map((row:any) => { const id=String(row._id), checked=selectedObligationIds.includes(id); return <div key={id} className="flex items-center gap-3 p-3 text-xs">
                  <input aria-label={`Select ${row.challanNumber}`} type="checkbox" checked={checked} onChange={event=>setSelectedObligationIds(current=>event.target.checked?[...current,id]:current.filter(value=>value!==id))} />
                  <div className="min-w-0 flex-1"><p className="font-bold text-zinc-900">{feeMonthLabel(row.monthKey)} · {row.challanNumber}</p><p className="text-zinc-500">{row.status} · Remaining PKR {formatPKR(row.payableAmountPKR)} · {row.components?.map((item:any)=>item.label).join(", ")}</p>
                    {checked&&Number(row.fineAdjustmentLimitPKR)>0&&<div className="mt-2 flex flex-wrap items-center gap-2"><label className="text-amber-800">Late fine PKR {formatPKR(row.fineAdjustmentLimitPKR)} →</label><input aria-label={`Adjusted fine for ${row.challanNumber}`} disabled={!canAdjustFees} type="number" min="0" max={row.fineAdjustmentLimitPKR} step="0.01" value={fineAdjustments[id] ?? row.fineAdjustmentLimitPKR} onChange={event=>{const amount=Math.min(Number(row.fineAdjustmentLimitPKR),Math.max(0,Number(event.target.value)));const waived=Number(row.fineAdjustmentLimitPKR)-amount;setFineAdjustments(current=>({...current,[id]:amount}));setObligationAmounts(current=>({...current,[id]:Math.min(Number(current[id]||row.payableAmountPKR),Math.max(0,Number(row.payableAmountPKR)-waived-Number(discountAdjustments[id]||0)))}));}} className="w-24 rounded border p-1 text-right font-mono disabled:opacity-50" />{Number(fineAdjustments[id]??row.fineAdjustmentLimitPKR)<Number(row.fineAdjustmentLimitPKR)&&<input aria-label={`Fine adjustment reason for ${row.challanNumber}`} required maxLength={500} value={fineReasons[id]||""} onChange={event=>setFineReasons(current=>({...current,[id]:event.target.value}))} placeholder="Reason required" className="min-w-36 rounded border p-1" />}{!canAdjustFees&&<small className="text-zinc-500">fees.update permission required to adjust</small>}</div>}
                    {checked&&<div className="mt-2 flex flex-wrap items-center gap-2"><label className="text-emerald-800">Discount PKR</label><input aria-label={`Discount for ${row.challanNumber}`} disabled={!canAdjustFees} type="number" min="0" max={Math.max(0,Number(row.principalOutstandingPKR||0))} step="0.01" value={discountAdjustments[id]||""} onChange={event=>{const discount=Math.min(Number(row.principalOutstandingPKR||0),Math.max(0,Number(event.target.value)));setDiscountAdjustments(current=>({...current,[id]:discount}));const fineWaiver=Number(row.fineAdjustmentLimitPKR||0)-Number(fineAdjustments[id]??row.fineAdjustmentLimitPKR??0);setObligationAmounts(current=>({...current,[id]:Math.min(Number(current[id]||row.payableAmountPKR),Math.max(0,Number(row.payableAmountPKR)-fineWaiver-discount))}));}} className="w-28 rounded border p-1 text-right font-mono disabled:opacity-50" />{Number(discountAdjustments[id]||0)>0&&<input aria-label={`Discount reason for ${row.challanNumber}`} required maxLength={500} value={discountReasons[id]||""} onChange={event=>setDiscountReasons(current=>({...current,[id]:event.target.value}))} placeholder="Discount reason required" className="min-w-40 rounded border p-1" />}{!canAdjustFees&&<small className="text-zinc-500">fees.update permission required to adjust</small>}</div>}
                  </div>
                  <div className="w-36 shrink-0 text-right">
                    {checked&&row.componentAllocationAvailable!==false&&<button type="button" className="mb-1 text-[10px] font-semibold text-blue-700 underline" onClick={()=>setComponentModeIds(current=>current.includes(id)?current.filter(value=>value!==id):[...current,id])}>{componentModeIds.includes(id)?"Use single amount":"Allocate by fee type"}</button>}{checked&&row.componentAllocationAvailable===false&&<p className="mb-1 text-[10px] text-zinc-500">Prior fee type split is unavailable</p>}
                    {!componentModeIds.includes(id)?<input aria-label={`Payment for ${row.challanNumber}`} type="number" min="0" max={Math.max(0,Number(row.payableAmountPKR)-(Number(row.fineAdjustmentLimitPKR||0)-Number(fineAdjustments[id] ?? Number(row.fineAdjustmentLimitPKR||0)))-Number(discountAdjustments[id]||0))} step="0.01" disabled={!checked} value={obligationAmounts[id] ?? row.payableAmountPKR} onChange={event=>setObligationAmounts(current=>({...current,[id]:Number(event.target.value)}))} className="w-full rounded border p-2 text-right font-mono disabled:opacity-40" />:<div className="space-y-1 text-left">{(row.components||[]).map((component:any)=>{const value=Number(componentAmounts[id]?.[component.key]||0);const otherTotal=Object.entries(componentAmounts[id]||{}).filter(([key])=>key!==component.key).reduce((sum,entry)=>sum+Number(entry[1]||0),0);const fineLimit=Number(row.fineAdjustmentLimitPKR||0),fineAdjusted=Number(fineAdjustments[id]??fineLimit),adjustedBalance=Number(row.payableAmountPKR)-(fineLimit-fineAdjusted)-Number(discountAdjustments[id]||0);const componentAvailable=component.key==="lateFine"?Math.min(fineAdjusted,Number(component.availableAmountPKR??component.originalAmountPKR??0)):Number(component.availableAmountPKR??component.originalAmountPKR??0);const max=Math.max(0,Math.min(componentAvailable,adjustedBalance-otherTotal));return <label key={component.key} className="flex items-center justify-between gap-1"><span className="truncate text-[10px]">{component.label}</span><input aria-label={`${component.label} payment for ${row.challanNumber}`} type="number" min="0" max={max} step="0.01" value={value||""} onChange={event=>{const amount=Math.min(max,Math.max(0,Number(event.target.value)));setComponentAmounts(current=>({...current,[id]:{...(current[id]||{}),[component.key]:amount}}));}} className="w-20 rounded border p-1 text-right font-mono" /></label>})}<p className="text-right text-[10px] font-bold">PKR {formatPKR(Object.values(componentAmounts[id]||{}).reduce((sum,value)=>sum+Number(value||0),0))}</p></div>}
                  </div>
                </div>; })}
              </div>

              <form
                onSubmit={handleCollectSubmit}
                className="space-y-4 text-xs"
              >
                <div>
                  <label className="block font-bold text-zinc-700 uppercase mb-1">Payment Date</label>
                  <input type="date" required value={paymentDate} max={new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi" }).format(new Date())} onChange={e => setPaymentDate(e.target.value)} className="w-full border border-zinc-300 rounded-lg p-2.5 bg-zinc-50" />
                </div>
                <div>
                  <label className="block font-bold text-zinc-700 uppercase mb-1">
                    Payment Method
                  </label>
                  <select
                    value={payMethod}
                    onChange={(e: any) => setPayMethod(e.target.value)}
                    className="w-full border border-zinc-300 rounded-lg p-2.5 bg-zinc-50 focus:outline-none font-bold text-zinc-900"
                  >
                    <option value="Cash">Cash Counter Collection</option>
                    <option value="Bank Transfer">Bank Online Transfer</option>
                    <option value="Online">Credit/Debit Card Online</option>
                    <option value="Cheque">Bank Cheque / Pay Order</option>
                    <option value="Other">Other Gateway</option>
                  </select>
                </div>

                {payMethod !== "Cash" && <div><label className="block font-bold text-zinc-700 uppercase mb-1">Payment Reference (optional)</label><input maxLength={160} value={paymentReference} onChange={e=>setPaymentReference(e.target.value)} className="w-full border border-zinc-300 rounded-lg p-2.5 bg-zinc-50" placeholder="Bank / cheque / transaction reference" /></div>}
                <div><label className="block font-bold text-zinc-700 uppercase mb-1">Remarks (optional)</label><textarea maxLength={500} value={paymentRemarks} onChange={e=>setPaymentRemarks(e.target.value)} className="w-full border border-zinc-300 rounded-lg p-2.5 bg-zinc-50" rows={2} /></div>


                <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200">
                  <button
                    type="button"
                    onClick={() => setSelectedChallan(null)}
                    className="px-4 py-2 font-semibold bg-zinc-100 hover:bg-zinc-200 text-zinc-800 rounded-lg"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || loadingObligations || !selectedObligationIds.length || collectionObligations.length===0}
                    className="px-4 py-2 font-bold bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors shadow-xs"
                  >
                    {submitting ? "Processing..." : "Confirm & Collect Payment"}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </Presence>
      {receipt && <FinancialDocumentPreview challan={receipt.challanId} payment={receipt} onClose={() => setReceipt(null)} />}
      <Presence show={Boolean(ledger)} kind="modal">
        {ledger && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><section role="dialog" aria-modal="true" aria-label="Student fee ledger" className="max-h-[90vh] w-full max-w-5xl overflow-auto rounded-2xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between gap-3 border-b pb-3"><div><h2 className="text-lg font-bold">Student fee ledger</h2><p className="text-sm text-zinc-500">{ledger.student?.name} · {ledger.student?.className} · Roll {ledger.student?.rollNumber}</p></div><button onClick={()=>setLedger(null)} className="rounded-lg border px-3 py-2 text-sm">Close</button></div><div className="my-4 grid gap-3 sm:grid-cols-3">{[["Charged",ledger.summary?.totalCharged],["Paid",ledger.summary?.totalPaid],["Outstanding",ledger.summary?.remainingBalance],["Current month",ledger.summary?.currentMonthPayable],["Previous months",ledger.summary?.previousMonthsOutstanding],["Late fines",ledger.summary?.outstandingLateFines],["Payments received",ledger.summary?.totalPaymentsReceived]].map(([label,value])=><div key={String(label)} className="rounded-lg border p-3"><p className="text-xs text-zinc-500">{label}</p><strong>PKR {formatPKR(Number(value||0))}</strong></div>)}</div><h3 className="mb-2 font-semibold">Month-wise fee history</h3><div className="mb-5 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-xs"><thead className="bg-zinc-50"><tr>{["Month / type","Original","Concession","Fine","Net payable","Paid","Remaining","Due date","Payment date","Status","Receipt"].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead><tbody>{(ledger.challans||[]).map((row:any)=><tr className="border-t" key={row._id}><td className="p-2">{feeMonthLabel(row.monthKey)} · {row.feeStructureTitle||row.feeBreakdown?.feeType||"Fee"}<small className="block text-zinc-500">{row.academicSession}</small></td><td className="p-2">{formatPKR(row.originalFeeAmountPKR)}</td><td className="p-2">{formatPKR(row.concessionsPKR)}</td><td className="p-2">{formatPKR(row.fineAmountPKR)}</td><td className="p-2">{formatPKR(row.netPayablePKR)}</td><td className="p-2">{formatPKR(row.amountPaidPKR)}</td><td className="p-2 font-semibold">{formatPKR(row.outstandingPKR)}</td><td className="p-2">{row.dueDate?new Date(row.dueDate).toLocaleDateString():"—"}</td><td className="p-2">{row.lastPaymentDate?new Date(row.lastPaymentDate).toLocaleDateString():"—"}</td><td className="p-2">{row.paymentStatus}</td><td className="p-2">{row.amountPaidPKR>0&&<button onClick={()=>void openReceipt(String(row._id))} className="underline">View receipt</button>}</td></tr>)}</tbody></table></div><h3 className="mb-2 font-semibold">Payment transaction history</h3><div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-sm"><thead className="bg-zinc-50"><tr>{["Date","Receipt","Challan","Method / reference","Amount PKR","Collected by",""].map((x,index)=><th className="p-2" key={`${x}-${index}`}>{x}</th>)}</tr></thead><tbody>{(ledger.payments||[]).map((payment:any)=><tr className="border-t" key={payment._id}><td className="p-2">{new Date(payment.paidAt).toLocaleDateString()}</td><td className="p-2 font-mono">{payment.collectionReceiptNumber||payment.receiptNumber}</td><td className="p-2 font-mono">{ledger.challans?.find((row:any)=>String(row._id)===String(payment.challanId))?.challanNumber}</td><td className="p-2">{payment.paymentMethod}{payment.transactionReference?` · ${payment.transactionReference}`:""}</td><td className="p-2 font-semibold">PKR {formatPKR(payment.amountPKR)}</td><td className="p-2">{payment.collectedByUserName||"—"}</td><td className="p-2"><button disabled={openingReceipt} onClick={()=>void openReceiptByPayment(String(payment._id))} className="underline disabled:opacity-50">Receipt</button></td></tr>)}</tbody></table></div>{!(ledger.payments||[]).length&&<p className="py-5 text-sm text-zinc-500">No payments recorded for this student yet.</p>}</section></div>}
      </Presence>
    </div>
  );
}

