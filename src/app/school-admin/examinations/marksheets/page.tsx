import MarksheetWorkspace from "@/components/MarksheetWorkspace";
import ExamSettingsWorkspace from "@/components/ExamSettingsWorkspace";
export default async function Page({ searchParams }: { searchParams: Promise<{ settings?: string }> }) {
  const query = await searchParams;
  return query.settings === "exam" ? <ExamSettingsWorkspace /> : <MarksheetWorkspace />;
}
