import { hoursFor, type Schedule } from "@/lib/scheduler";
import type { Availability, ProgressLog, Subject, Task } from "@/lib/types";

/** 하루치 표시용: 이미 한 공부(done)와 남은 계획을 같은 줄 형식으로 */
export type Line = { taskId: string; subjectId: string; title: string; hours: number; pinnedHours?: number; done?: boolean; complete?: boolean }; // done: 한 공부 기록, complete: 그 항목을 다 끝냄
export type DayInfo = { date: string; past: boolean; lines: Line[]; available: number; planned: number; done: number; idle: number };

export function dayInfo(date: string, today: string, schedule: Schedule, logs: ProgressLog[], tasks: Task[], subjects: Subject[], availability: Availability): DayInfo {
  const task = (id: string) => tasks.find((t) => t.id === id);
  const doneLines: Line[] = [];
  if (date <= today) {
    const by = new Map<string, number>();
    for (const l of logs.filter((l) => l.date === date)) by.set(l.taskId, (by.get(l.taskId) ?? 0) + l.hoursSpent);
    for (const [id, h] of by) {
      const l = logs.find((x) => x.taskId === id)!;
      const t = task(id);
      const sid = t?.subjectId ?? subjects.find((s) => s.shortName === l.subjectName)?.id ?? "";
      if (h > 0) doneLines.push({ taskId: id, subjectId: sid, title: t?.title ?? l.taskTitle ?? "삭제된 공부 항목", hours: h, done: true, complete: (t?.doneFraction ?? 0) >= 1 });
    }
  }
  const d = schedule.days.find((x) => x.date === date);
  const plan: Line[] = (d?.slots ?? []).map((s) => ({ ...s, title: task(s.taskId)?.title ?? "" }));
  const done = doneLines.reduce((a, l) => a + l.hours, 0);
  const planned = plan.reduce((a, l) => a + l.hours, 0);
  return {
    date,
    past: date < today,
    lines: [...doneLines, ...plan],
    available: hoursFor(availability, date),
    planned,
    done,
    idle: d ? d.idle : 0,
  };
}
