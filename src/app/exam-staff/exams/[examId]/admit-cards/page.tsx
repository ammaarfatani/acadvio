import ExamAdmitCardManager from "@/components/ExamAdmitCardManager";
export default async function Page({ params }: { params: Promise<{ examId: string }> }) {
  const { examId } = await params;
  return <ExamAdmitCardManager examId={examId} />;
}
