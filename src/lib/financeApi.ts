import { apiFetch } from "./api";

export const financeApi = {
  getClasses: () => apiFetch("/finance/classes"),
  getDashboardMetrics: () => apiFetch("/finance/dashboard"),
  getFeeStructures: () => apiFetch("/finance/structures"),
  getAnnualCharges: (filters: { academicSessionId?: string; paymentStatus?: string; search?: string; skip?: number; limit?: number } = {}) => { const params = new URLSearchParams(); Object.entries(filters).forEach(([key, value]) => { if (value !== undefined && value !== "") params.set(key, String(value)); }); return apiFetch(`/finance/annual-charges?${params.toString()}`); },
  previewAnnualChargeAssignment: (data: any) => apiFetch("/finance/annual-charges/preview", { method: "POST", body: JSON.stringify(data) }),
  assignAnnualCharges: (data: any) => apiFetch("/finance/annual-charges/assign", { method: "POST", body: JSON.stringify(data) }),
  createFeeStructure: (data: any) =>
    apiFetch("/finance/structures", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getStudentLedger: (studentId: string) => apiFetch(`/finance/ledger/${studentId}`),
  getCollectionDirectory: (filters: { month:string; academicSessionId:string; classCategoryId?:string; classId?:string; sectionId?:string; status?:string; search?:string; skip?:number; limit?:number }) => { const params = new URLSearchParams(); Object.entries(filters).forEach(([key,value]) => { if (value !== undefined && value !== "") params.set(key,String(value)); }); return apiFetch(`/finance/collection-directory?${params.toString()}`); },
  getCollectionObligations: (studentId:string) => apiFetch(`/finance/collection-obligations/${encodeURIComponent(studentId)}`),
  getChallans: (filter?: string | { status?: string; branchId?: string; classId?: string; classCategoryId?: string; sectionId?: string; month?: string; search?: string; limit?: number; skip?: number }) => {
    if (typeof filter === "string") {
      return apiFetch(`/finance/challans${filter && filter !== "ALL" ? `?status=${encodeURIComponent(filter)}` : ""}`);
    }
    const params = new URLSearchParams();
    if (filter?.status && filter.status !== "ALL") params.append("status", filter.status);
    if (filter?.branchId) params.append("branchId", filter.branchId);
    if (filter?.classId) params.append("classId", filter.classId);
    if (filter?.classCategoryId) params.append("classCategoryId", filter.classCategoryId);
    if (filter?.sectionId) params.append("sectionId", filter.sectionId);
    if (filter?.month && filter.month !== "ALL") params.append("month", filter.month);
    if (filter?.search) params.append("search", filter.search);
    if (filter?.limit) params.append("limit", String(filter.limit));
    if (filter?.skip) params.append("skip", String(filter.skip));
    const qs = params.toString();
    return apiFetch(`/finance/challans${qs ? `?${qs}` : ""}`);
  },
  getChallanDirectory: (filters: { academicSession?:string; month?:string; classCategoryId?:string; classId?:string; sectionId?:string; status?:string; search?:string; limit?:number; skip?:number }) => { const params=new URLSearchParams();Object.entries(filters).forEach(([key,value])=>{if(value!==undefined&&value!=="")params.set(key,String(value));});return apiFetch(`/finance/challans/directory?${params.toString()}`); },
  getChallanDirectoryIds: (filters: { academicSession?:string; month?:string; classCategoryId?:string; classId?:string; sectionId?:string; status?:string; search?:string }) => { const params=new URLSearchParams();Object.entries(filters).forEach(([key,value])=>{if(value!==undefined&&value!=="")params.set(key,String(value));});return apiFetch(`/finance/challans/directory/ids?${params.toString()}`); },
  getChallanPdfUrl: (challanId: string) => `/api/v1/finance/challans/${encodeURIComponent(challanId)}/pdf`,
  downloadBulkChallansPdf: (filter: { challanIds?: string[]; classId?: string; sectionId?: string; month?: string; academicSession?: string; classCategoryId?:string; status?:string; search?:string; template?: any }) =>
    apiFetch("/finance/challans/bulk-pdf", {
      method: "POST",
      body: JSON.stringify({ ...filter, response: "base64" }),
    }),
  getReceiptById: (id: string) => apiFetch(`/finance/payments/${encodeURIComponent(id)}/receipt`),
  getReceipt: (challanId: string) => apiFetch(`/finance/receipts/${encodeURIComponent(challanId)}`),
  collectPayment: (paymentData: any) =>
    apiFetch("/finance/collect-payment", {
      method: "POST",
      body: JSON.stringify(paymentData),
    }),
  collectMultiplePayments: (paymentData:any) => apiFetch("/finance/collect-multiple", { method:"POST", body:JSON.stringify(paymentData) }),
  voidChallan: (challanId: string, reason: string) =>
    apiFetch(`/finance/challans/${challanId}/void`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  generateBulkChallans: (batchData: any) =>
    apiFetch("/finance/generate-batch", {
      method: "POST",
      body: JSON.stringify(batchData),
    }),
  previewBulkChallans: (batchData: any) => apiFetch("/finance/preview-batch", {method:"POST", body:JSON.stringify(batchData)}),
  getExpenses: (category?: string) => {
    const params = new URLSearchParams();
    if (category) params.append("category", category);
    return apiFetch(`/finance/expenses?${params.toString()}`);
  },
  createExpense: (expenseData: any) =>
    apiFetch("/finance/expenses", {
      method: "POST",
      body: JSON.stringify(expenseData),
    }),
  updateExpense: (expenseId: string, expenseData: any) =>
    apiFetch(`/finance/expenses/${encodeURIComponent(expenseId)}`, {
      method: "PUT",
      body: JSON.stringify(expenseData),
    }),
  uploadExpenseAttachment: (expenseId: string, file: { filename:string; mime:string; data:string }) => apiFetch(`/finance/expenses/${encodeURIComponent(expenseId)}/attachment`, { method:"PUT", body:JSON.stringify(file) }),
  getExpenseAttachment: (expenseId: string) => apiFetch(`/finance/expenses/${encodeURIComponent(expenseId)}/attachment`),
  removeExpenseAttachment: (expenseId: string) => apiFetch(`/finance/expenses/${encodeURIComponent(expenseId)}/attachment`, {method:"DELETE"}),
  exportExpenses: (filters: { from: string; to: string; category?: string; format: "pdf" | "xlsx" }) => {
    const params = new URLSearchParams({ from: filters.from, to: filters.to, format: filters.format });
    if (filters.category && filters.category !== "ALL") params.set("category", filters.category);
    return apiFetch(`/finance/expenses/report?${params.toString()}`);
  },
  voidExpense: (expenseId: string, reason: string) =>
    apiFetch(`/finance/expenses/${expenseId}/void`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    }),
  getSchoolProfile: () => apiFetch("/schools/profile"),
  updateSchoolBranding: (brandingData: any) =>
    apiFetch("/schools/branding", {
      method: "PUT",
      body: JSON.stringify(brandingData),
    }),
};
