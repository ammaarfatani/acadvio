import { FeeChallan } from "../models/fee.model";
import { linkedChild } from "./parent.service";
import { hasFeature } from "../../lib/plan-features";
import { ChallanPdfService } from "./challanPdf.service";
import { normalizeStoredChallanTemplate } from "../../lib/challan-template";
import { SchoolService } from "./school.service";

export async function parentChallanPdf(actor: any, studentId: string, challanId: string, onePerPage = false) {
  if (!hasFeature(actor.plan, "FINANCE")) {
    throw { statusCode: 403, message: "Finance is not available for this school." };
  }
  await linkedChild(actor, studentId);
  const c: any = await FeeChallan.findOne({
    _id: challanId,
    studentId,
    schoolId: actor.schoolId,
    isVoided: { $ne: true },
    status: { $ne: "VOIDED" },
  }).lean();
  if (!c) throw { statusCode: 404, message: "Fee challan not found." };

  let template: any;
  if (onePerPage) {
    const saved = (await SchoolService.getSchoolProfile(actor.schoolId)).documentSettings?.challanTemplate;
    template = normalizeStoredChallanTemplate({ ...saved, copiesPerPage: 1, rows: 1, columns: 1, dimensionMode: "AUTO" });
  }
  const report = await ChallanPdfService.generateClassChallanBatchPdfReport(actor.schoolId, [c], template ? { template } : {});

  return {
    file: report.pdf.toString("base64"),
    failures: report.failures,
    filename: `${c.challanNumber}-challan.pdf`,
    mime: "application/pdf",
  };
}
