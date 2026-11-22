"use client";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
export default function VerifyAdmitCardPage() {
  const { token } = useParams<{ token: string }>();
  const [record, setRecord] = useState<any>(null), [error, setError] = useState("");
  useEffect(() => { let active = true; apiFetch(`/exams/admit-cards/verify/${encodeURIComponent(token)}`).then((r) => { if (active) setRecord(r.data); }).catch((e: any) => { if (active) setError(e.message || "No verification record was found."); }); return () => { active = false; }; }, [token]);
  return <main className="mx-auto max-w-xl space-y-4 px-5 py-20"><p className="text-sm font-semibold text-red-700">Acadivo · Admit card verification</p><h1 className="text-3xl font-bold">Check examination document</h1>{error ? <p role="alert" className="text-red-700">{error}</p> : record ? <section className="space-y-3 rounded-lg border bg-white p-6"><strong className={record.status === "PUBLISHED" ? "text-emerald-700" : "text-amber-700"}>{record.status === "PUBLISHED" ? "Valid published admit card" : "Not yet released"}</strong><p>{record.school}</p><p>{record.examination}</p><p className="text-sm text-zinc-500">Reference: {record.referenceNumber}</p><p className="text-xs text-zinc-500">This check does not reveal student information.</p></section> : <p role="status">Checking admit card…</p>}</main>;
}
