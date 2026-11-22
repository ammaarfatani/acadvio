import { useMemo } from "react";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

export function formatSchoolWallTime(value?: string) {
  if (typeof value !== "string") return "—";
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return value || "—";
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return value;
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

function slotKey(slot: any) {
  return String(slot._id || `${slot.dayOfWeek}:${slot.periodNumber}:${slot.startTime}:${slot.subjectId?._id || slot.subjectId}`);
}

function LessonCard({ slot, onEdit, onDelete }: { slot: any; onEdit?: (slot: any) => void; onDelete?: (slot: any) => void }) {
  const subject = slot.subjectName || slot.subjectId?.name || "Subject";
  const className = slot.className || slot.classId?.name || "Class";
  const sectionName = slot.sectionName || slot.sectionId?.name;
  const teacher = slot.teacherName || slot.teacherId?.name || "Teacher not assigned";
  const room = slot.roomNumber || "Room not set";
  return <article className="min-h-[7.25rem] min-w-0 overflow-hidden rounded-lg border border-red-200 bg-white p-2.5 shadow-sm sm:p-3">
    <h3 title={subject} className="line-clamp-2 break-words text-sm font-bold leading-5 text-zinc-950">{subject}</h3>
    <p title={teacher} className="mt-1 truncate text-xs font-medium text-zinc-700">Teacher: {teacher}</p>
    <p title={`${className}${sectionName ? ` · ${sectionName}` : ""}`} className="mt-1 truncate text-xs text-zinc-600">Class: {className}{sectionName ? ` · ${sectionName}` : ""}</p>
    <p className="mt-1 whitespace-nowrap text-[11px] font-semibold tabular-nums text-zinc-700">{formatSchoolWallTime(slot.startTime)} – {formatSchoolWallTime(slot.endTime)}</p>
    <p title={room} className="mt-1 truncate text-[11px] text-zinc-500">Room: {room}</p>
    {(onEdit || onDelete) && <div className="mt-2 flex flex-wrap gap-2 border-t border-zinc-100 pt-2"><button type="button" onClick={() => onEdit?.(slot)} className="rounded-md border border-zinc-200 px-2.5 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-50">Edit</button><button type="button" onClick={() => onDelete?.(slot)} className="rounded-md border border-red-200 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-50">Delete</button></div>}
  </article>;
}

export function WeeklyTimetable({ slots, emptyMessage = "No timetable entries yet.", onEdit, onDelete }: { slots: any[]; emptyMessage?: string; onEdit?: (slot: any) => void; onDelete?: (slot: any) => void }) {
  const periods = useMemo(() => [...new Set(slots.map(slot => Number(slot.periodNumber)).filter(Number.isFinite))].sort((a, b) => a - b), [slots]);
  const at = (day: string, period: number) => slots.filter(slot => slot.dayOfWeek === day && Number(slot.periodNumber) === period);
  const periodTimeLabel = (period: number) => {
    const ranges = [...new Set(slots.filter(slot => Number(slot.periodNumber) === period).map(slot => `${formatSchoolWallTime(slot.startTime)}–${formatSchoolWallTime(slot.endTime)}`))];
    return ranges.length === 1 ? ranges[0] : ranges.length ? "Varies by day" : "";
  };

  if (!slots.length) return <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-8 text-center text-sm text-zinc-500">{emptyMessage}</div>;

  return <>
    <div className="hidden max-w-full overflow-x-auto rounded-xl border border-zinc-200 bg-white md:block">
      <table className="w-full min-w-[1010px] table-fixed border-collapse text-left text-sm">
        <colgroup><col style={{ width: 138 }} />{DAYS.map(day => <col key={day} style={{ width: "calc((100% - 138px) / 6)" }} />)}</colgroup>
        <thead><tr className="bg-zinc-50 text-xs font-bold uppercase tracking-wide text-zinc-600"><th className="sticky left-0 z-20 border-b border-r border-zinc-200 bg-zinc-50 p-3">Period / time</th>{DAYS.map(day => <th key={day} className="border-b border-r border-zinc-200 p-3 last:border-r-0">{day}</th>)}</tr></thead>
        <tbody>{periods.map(period => <tr key={period} className="align-top">
          <th className="sticky left-0 z-10 border-b border-r border-zinc-200 bg-zinc-50/95 p-3 text-left"><span className="block text-xs font-bold text-zinc-800">Period {period}</span><span className="mt-1 block text-[10px] font-medium leading-4 text-zinc-500">{periodTimeLabel(period)}</span></th>
          {DAYS.map(day => <td key={day} className="h-32 border-b border-r border-zinc-200 p-1.5 align-top last:border-r-0">{at(day, period).length ? <div className="grid gap-1.5">{at(day, period).map(slot => <LessonCard key={slotKey(slot)} slot={slot} onEdit={onEdit} onDelete={onDelete} />)}</div> : <span aria-label="No lesson" className="block px-2 py-3 text-center text-xs text-zinc-300">·</span>}</td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <div className="space-y-4 md:hidden">{DAYS.map(day => {
      const daySlots = slots.filter(slot => slot.dayOfWeek === day).sort((a, b) => Number(a.periodNumber) - Number(b.periodNumber) || String(a.startTime).localeCompare(String(b.startTime)));
      return <section key={day} className="overflow-hidden rounded-xl border border-zinc-200 bg-white"><h2 className="border-b border-zinc-200 bg-zinc-50 px-4 py-3 text-sm font-bold text-zinc-900">{day}</h2>{daySlots.length ? <div className="grid gap-2 p-3">{daySlots.map(slot => <div key={slotKey(slot)} className="grid min-w-0 grid-cols-[4.75rem_minmax(0,1fr)] items-start gap-2"><div className="pt-2 text-[10px] font-semibold leading-4 text-zinc-500"><span className="block">Period {slot.periodNumber}</span>{formatSchoolWallTime(slot.startTime)}<br />{formatSchoolWallTime(slot.endTime)}</div><LessonCard slot={slot} onEdit={onEdit} onDelete={onDelete} /></div>)}</div> : <p className="px-4 py-3 text-xs text-zinc-400">No lessons scheduled</p>}</section>;
    })}</div>
  </>;
}
