import type { LucideIcon } from "lucide-react";

const tones = {
  neutral: "finance-metric-icon--neutral",
  brand: "finance-metric-icon--brand",
  positive: "finance-metric-icon--positive",
  warning: "finance-metric-icon--warning",
  danger: "finance-metric-icon--danger",
} as const;

export function FinanceMetricCard({ label, value, icon: Icon, tone = "neutral", hint }: {
  label: string;
  value: string;
  icon: LucideIcon;
  tone?: keyof typeof tones;
  hint?: string;
}) {
  return <article className="finance-metric-card">
    <div className="finance-metric-copy"><p>{label}</p><strong>{value}</strong>{hint && <span>{hint}</span>}</div>
    <span aria-hidden="true" className={`finance-metric-icon ${tones[tone]}`}><Icon size={18} strokeWidth={1.8} /></span>
  </article>;
}
