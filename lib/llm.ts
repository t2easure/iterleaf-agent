import type { Availability, Material, Pin, ProgressLog, Subject, Task } from "./types";
import { hoursFor, type Schedule } from "./scheduler";
import { fmtH, fmtMD, KIND } from "./format";
import { t as tr } from "./i18n";

export type Change =
  | { op: "update"; taskId: string; title?: string; estHours?: number; amount?: number; kind?: Task["kind"]; after?: string | null; reason?: string }
  | { op: "add"; subjectId: string; title: string; estHours: number; kind?: Task["kind"]; amount?: number; after?: string | null; reason?: string }
  | { op: "remove"; taskId: string; reason?: string }
  | { op: "progress"; taskId: string; done: number; hoursSpent?: number; reason?: string } // done = 누적 완료 %
  | { op: "pin"; taskId: string; date: string; hours: number; reason?: string } // 그 날짜에 그 항목을 몇 시간 (고정)
  | { op: "hours"; date: string; hours: number; reason?: string } // 그 날짜의 공부 가능 시간
  | { op: "exam"; subjectId: string; date: string; reason?: string } // 과목 시험 날짜 바꾸기
  | { op: "subject"; subjectId: string; name?: string; shortName?: string; examDate?: string; color?: string; reason?: string } // 과목 정보 바꾸기
  | { op: "addSubject"; subjectId: string; name: string; shortName?: string; examDate: string; color?: string; reason?: string } // 새 과목
  | { op: "removeSubject"; subjectId: string; reason?: string } // 과목 지우기 (공부 항목도)
  | { op: "weekly"; weekday?: number; weekend?: number; reason?: string } // 평일·주말 기본 공부 가능 시간
  | { op: "unpin"; taskId: string; date: string; reason?: string }; // 그 날짜 고정 풀기

export function buildPrompt(p: {
  today: string; subjects: Subject[]; tasks: Task[]; availability: Availability; logs: ProgressLog[]; schedule: Schedule;
  materials: Material[]; memo: string; oneShot?: boolean;
  chat?: { role: "user" | "assistant"; text: string }[]; // 앱 안 채팅: 지금까지의 대화 (마지막이 내가 방금 한 말)
}) {
  const subs = p.subjects.filter((s) => !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const title = (id: string) => p.tasks.find((t) => t.id === id)?.title ?? id;
  const lines = [
    "너는 내 시험기간 공부 계획을 조정하는 조교야. 이 Project에 올린 필기본·정리 문서의 내용을 보고 판단해줘.",
    "날짜 배치는 앱의 계산기가 한다 (시험 전날까지 마감, 하루 공부 가능 시간·하루 2과목 준수, 시험 전날은 그 과목 먼저, review는 시험 직전).",
    "이건 대화야. 내 말이 애매하거나 내 선택이 필요하면 JSON을 주지 말고 먼저 평소처럼 물어봐. 내가 답하면 그걸 반영해서, 정해진 뒤에 마지막으로 아래 형식의 JSON 하나를 줘.",
    ...(p.chat ? ["(이 대화는 앱 안의 채팅창이야. 네 답은 그대로 말풍선으로 보이고, 내가 이어서 답할 수 있어. 바꿀 게 정해졌으면 설명 한두 문장 + JSON, 내 선택이 필요하면 JSON 없이 짧게 물어봐. 계획·자료에 대한 단순한 질문이면 JSON 없이 답만 해. 답은 짧게, 표가 필요하면 마크다운 표로.)"] : []),
    ...(p.oneShot ? ["(이번 요청은 앱이 한 번만 묻는 거라 되물을 수 없어. 질문하지 말고 가장 합리적으로 해석해서 바로 JSON을 줘. 정말 모르는 것만 questions 배열에 적어.)"] : []),
    "너는 세 가지를 할 수 있어.",
    "1) 진도 반영: 아래 '진도 메모'는 내가 자유롭게 쓴 말이야 (예: '선대 치트시트 p.12까지', '경제 lec9까지', '고윳값 전까지'). Project 문서와 자료함 목록을 대조해서 어느 Task가 몇 % 끝났는지로 바꿔줘. done은 그 Task의 누적 완료 %(0~100)야. 쪽수가 있으면 쪽 비율로 계산해. 걸린 시간을 말했을 때만 hoursSpent를 넣어.",
    "   메모가 애매하면 추측하지 말고 먼저 물어봐.",
    "2) 계획 조정 (필요할 때만): 예상 시간 조정, Task 쪼개기·추가·삭제, 과목 안 순서 변경, 종류 구분(study=개념 공부, practice=문제풀이·실습, review=복습·최종 정리).",
    "3) 날짜 지정: 내가 '오늘은 X랑 Y 할래', '토요일에 Z 몰아서', 'X 다 오늘로'처럼 말하면 pin으로 그 날짜에 그 Task를 넣어. 내가 말한 Task는 하나도 빼지 말고 전부 그 날짜에 넣고, 시간은 따로 말하지 않으면 그 Task의 남은 시간 전부로 해. 그날 공부 가능 시간을 넘어도 괜찮아(앱이 그날 시간을 자동으로 늘린다). 단, 한 날짜에 고정할 수 있는 과목은 2개까지야. 공부 가능 시간 자체를 바꾸자고 하면 hours로.",
    "4) 시험 날짜: 내가 시험 날짜가 바뀌었다거나 틀렸다고 하면(예: '경제 시험 12일이야') exam으로 그 과목의 시험 날짜를 바꿔. 날짜만 바꾸면 앱이 그 날짜 기준으로 다시 배치해. 연도가 없으면 오늘 이후 가장 가까운 그 날짜로.",
    "5) 그 밖의 앱 설정도 전부 바꿀 수 있어: 과목 정보(subject: 이름·짧은 이름·시험일·색), 새 과목(addSubject, subjectId는 영문 소문자로 새로 지어. 같은 답에서 그 과목의 Task를 add로 함께 넣어도 돼), 과목 삭제(removeSubject), 평일·주말 기본 공부 시간(weekly), 날짜 고정 풀기(unpin).",
    "앱에서 바꿀 수 있는 건 '앱에서 직접 바꿔'라고 하지 말고 네가 JSON으로 바꿔. 정말 못 하는 것(파일 올리기, 정리본 만들기 같은 것)만 어디서 하는지 알려 줘.",
    "판단 근거: 문서에서 보이는 분량·난이도, 선후 관계, 진도 기록에서 보이는 실제 속도, 약한 곳.",
    "",
    `오늘: ${p.today}`,
    "",
    "## 과목 (시험일, 속도 계수 = 실제 시간 / 예상 시간, 1보다 크면 예상보다 느림)",
    ...subs.map((s) => `- ${s.id}: ${s.shortName} (${s.name}) | 시험 ${s.examDate} | 계수 ${p.schedule.factors[s.id]?.toFixed(2)}`),
    "",
    "## Task (과목 안 순서대로)",
    ...subs.flatMap((s) =>
      p.tasks
        .filter((t) => t.subjectId === s.id)
        .sort((a, b) => a.order - b.order)
        .map((t) => `- [${t.id}] ${s.id} | ${t.title} | 예상 ${t.estHours}h | 남은 ${Math.ceil((p.schedule.remaining[t.id] ?? 0) * 2) / 2}h | ${t.kind}${t.amount ? ` | ${t.amount}p` : ""}${t.pages ? ` | 자료 '${p.materials.find((m) => m.id === t.pages!.materialId)?.title}' p.${t.pages.start}–${t.pages.end} (진도 메모에 쪽수가 나오면 이 범위 기준으로 %를 계산)` : ""} | 완료 ${Math.round(t.doneFraction * 100)}%`),
    ),
    "",
    "## 날짜별 공부 가능 시간과 현재 배치",
    ...p.schedule.days.map((d) => `- ${d.date} (${d.capacity}h${d.examSubjectIds.length ? `, 시험: ${d.examSubjectIds.join(",")}` : ""}): ${d.slots.map((s) => `${title(s.taskId)} ${s.hours}h`).join(" / ") || "-"}`),
    "",
    "## 부족 경고",
    ...(p.schedule.shortages.length ? p.schedule.shortages.map((x) => `- ${x.subjectId}: ${x.hours}h 부족`) : ["- 없음"]),
    "",
    "## 최근 진도 기록",
    ...(p.logs.length
      ? p.logs.slice(-30).map((l) => `- ${l.date} ${title(l.taskId)}: ${l.hoursSpent}h, ${l.pagesDone != null ? `${l.pagesDone}p` : `+${Math.round(l.fractionDelta * 100)}%`}`)
      : ["- 없음"]),
    "",
    "## 자료함 (내가 올린 문서, 연결된 Task)",
    ...(p.materials.length
      ? p.materials.map((m) => `- ${m.title}${m.pageRef ? ` (${m.pageRef})` : ""} → ${m.linkedTaskIds.map((id) => `[${id}]`).join(" ") || "연결 없음"}`)
      : ["- 없음"]),
    "",
    ...(p.chat
      ? ["## 지금까지의 대화 (맨 아래가 내가 방금 한 말. '나'는 학생, '너'는 조교인 너)", ...p.chat.map((m) => `${m.role === "user" ? "나" : "너"}: ${m.text}`)]
      : ["## 진도 메모 (내가 쓴 말 그대로)", p.memo.trim() || "- 없음"]),
    "",
    "## 답변 형식",
    "정해진 뒤 마지막 답에 아래 JSON 하나를 넣어줘 (설명 문장은 JSON 밖에 써도 돼). 바꿀 것만 넣고, 진도가 바뀐 Task마다 progress 하나씩.",
    "after는 같은 과목 Task id(그 바로 뒤로 이동/추가) 또는 \"first\". 생략하면 순서 유지(추가는 맨 뒤).",
    "estHours는 0.5 단위. 모든 변경에 reason(한 줄, 문서 근거)을 붙여줘.",
    "```json",
    JSON.stringify(
      {
        changes: [
          { op: "update", taskId: "db-7", estHours: 4, reason: "예시" },
          { op: "add", subjectId: "db", title: "예시 Task", estHours: 1, kind: "study", after: "db-3", reason: "예시" },
          { op: "remove", taskId: "dv-9", reason: "예시" },
          { op: "progress", taskId: "rp-1", done: 40, hoursSpent: 1.5, reason: "예시: 치트시트 p.12/30까지" },
          { op: "pin", taskId: "db-1", date: p.today, hours: 2, reason: "예시: 오늘 하기로 함" },
          { op: "hours", date: p.today, hours: 5, reason: "예시: 오늘 공부 시간을 늘림" },
          { op: "exam", subjectId: "db", date: p.today, reason: "예시: 시험 날짜가 바뀜" },
          { op: "subject", subjectId: "db", shortName: "DB", color: "#6d8ec3", reason: "예시: 이름·색 바꾸기" },
          { op: "addSubject", subjectId: "os", name: "운영체제", shortName: "운체", examDate: p.today, reason: "예시: 새 과목" },
          { op: "add", subjectId: "os", title: "예시 Task", estHours: 2, kind: "study", reason: "예시: 새 과목의 Task" },
          { op: "removeSubject", subjectId: "dv", reason: "예시: 과목 지우기" },
          { op: "weekly", weekday: 4, weekend: 7, reason: "예시: 기본 공부 시간" },
          { op: "unpin", taskId: "db-1", date: p.today, reason: "예시: 고정 풀기" },
        ],
      },
      null,
      2,
    ),
    "```",
  ];
  return lines.join("\n");
}

/** 붙여넣은 답에서 JSON을 꺼내 검증한다. 잘못된 항목은 errors로 돌려준다. */
export function parseChanges(text: string, tasks: Task[], subjects: Subject[]) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("JSON을 찾지 못했습니다.");
  const raw = JSON.parse(text.slice(a, b + 1));
  if (!Array.isArray(raw?.changes)) throw new Error("changes 배열이 없습니다.");
  const taskIds = new Set(tasks.map((t) => t.id));
  const subIds = new Set(subjects.map((s) => s.id));
  // 같은 답에서 새로 만드는 과목도 Task 추가에 쓸 수 있다
  if (Array.isArray(raw?.changes)) for (const c of raw.changes) if (c?.op === "addSubject" && typeof c.subjectId === "string" && /^[a-z0-9-]{1,30}$/.test(c.subjectId)) subIds.add(c.subjectId);
  const okColor = (x: unknown) => x === undefined || (typeof x === "string" && /^#[0-9a-fA-F]{6}$/.test(x));
  const okText = (x: unknown) => x === undefined || (typeof x === "string" && x.trim().length > 0 && x.length <= 60);
  const okHours = (h: unknown) => h === undefined || (typeof h === "number" && h >= 0 && h <= 100);
  const okKind = (k: unknown) => k === undefined || k === "study" || k === "practice" || k === "review";
  const okDate = (d: unknown) => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
  const okAfter = (x: unknown) => x === undefined || x === null || x === "first" || taskIds.has(x as string);
  const questions: string[] = Array.isArray(raw.questions) ? raw.questions.filter((q: unknown) => typeof q === "string") : [];
  const changes: Change[] = [];
  const errors: string[] = [];
  raw.changes.forEach((c: Record<string, unknown>, i: number) => {
    const bad = (m: string) => errors.push(`${i + 1}번: ${m}`);
    if (c.op === "progress") {
      if (!taskIds.has(c.taskId as string)) return bad(`없는 Task id ${c.taskId}`);
      if (typeof c.done !== "number" || c.done < 0 || c.done > 100 || !okHours(c.hoursSpent)) return bad("done(0~100)·hoursSpent 값이 잘못됨");
    } else if (c.op === "pin") {
      if (!taskIds.has(c.taskId as string)) return bad(`없는 Task id ${c.taskId}`);
      if (!okDate(c.date) || typeof c.hours !== "number" || !(c.hours > 0 && c.hours <= 24)) return bad("date(YYYY-MM-DD)·hours 값이 잘못됨");
    } else if (c.op === "exam") {
      if (!subIds.has(c.subjectId as string)) return bad(`없는 과목 id ${c.subjectId}`);
      if (!okDate(c.date)) return bad("date(YYYY-MM-DD) 값이 잘못됨");
    } else if (c.op === "subject") {
      if (!subjects.some((s) => s.id === c.subjectId)) return bad(`없는 과목 id ${c.subjectId}`);
      if (!okText(c.name) || !okText(c.shortName) || !okColor(c.color) || (c.examDate !== undefined && !okDate(c.examDate))) return bad("이름·색·시험일 값이 잘못됨");
    } else if (c.op === "addSubject") {
      if (subjects.some((s) => s.id === c.subjectId) || !/^[a-z0-9-]{1,30}$/.test(String(c.subjectId))) return bad("새 과목 id가 잘못됐거나 이미 있음");
      if (!okText(c.name) || c.name === undefined || !okText(c.shortName) || !okColor(c.color) || !okDate(c.examDate)) return bad("새 과목의 이름·시험일 값이 잘못됨");
    } else if (c.op === "removeSubject") {
      if (!subjects.some((s) => s.id === c.subjectId)) return bad(`없는 과목 id ${c.subjectId}`);
    } else if (c.op === "weekly") {
      const okH = (h: unknown) => h === undefined || (typeof h === "number" && h >= 0 && h <= 24);
      if (!okH(c.weekday) || !okH(c.weekend) || (c.weekday === undefined && c.weekend === undefined)) return bad("weekday·weekend 값이 잘못됨");
    } else if (c.op === "unpin") {
      if (!taskIds.has(c.taskId as string) || !okDate(c.date)) return bad("taskId·date 값이 잘못됨");
    } else if (c.op === "hours") {
      if (!okDate(c.date) || typeof c.hours !== "number" || !(c.hours >= 0 && c.hours <= 24)) return bad("date·hours 값이 잘못됨");
    } else if (c.op === "update" || c.op === "remove") {
      if (!taskIds.has(c.taskId as string)) return bad(`없는 Task id ${c.taskId}`);
    } else if (c.op === "add") {
      if (!subIds.has(c.subjectId as string)) return bad(`없는 과목 id ${c.subjectId}`);
      if (typeof c.title !== "string" || typeof c.estHours !== "number") return bad("title·estHours 필요");
    } else return bad(`알 수 없는 op ${c.op}`);
    if (!okHours(c.estHours) || !okKind(c.kind) || !okAfter(c.after)) return bad("estHours·kind·after 값이 잘못됨");
    changes.push(c as Change);
  });
  return { changes, errors, questions };
}

const half = (h: number) => Math.round(h * 2) / 2;
const RANK: Record<Task["kind"], number> = { study: 0, practice: 1, review: 2 };

export function applyChanges(tasks: Task[], changes: Change[], newId: () => string): Task[] {
  let out = tasks.map((t) => ({ ...t }));
  const moves: { id: string; after: string | null }[] = [];
  const beforeReview: string[] = []; // 위치를 정하지 않은 새 항목: 맨 끝이 아니라 개념 → 문제풀이 → 복습 순서에 맞는 자리에 넣는다
  for (const c of changes) {
    if (c.op === "progress") out = out.map((t) => (t.id === c.taskId ? { ...t, doneFraction: c.done / 100 } : t));
    else if (c.op === "remove") out = out.filter((t) => t.id !== c.taskId);
    else if (c.op === "removeSubject") out = out.filter((t) => t.subjectId !== c.subjectId);
    else if (c.op === "update") {
      out = out.map((t) =>
        t.id !== c.taskId ? t : {
          ...t,
          ...(c.title !== undefined && { title: c.title }),
          ...(c.estHours !== undefined && { estHours: half(c.estHours) }),
          ...(c.amount !== undefined && { amount: c.amount }),
          ...(c.kind !== undefined && { kind: c.kind }),
        },
      );
      if (c.after !== undefined) moves.push({ id: c.taskId, after: c.after === "first" ? null : c.after });
    } else if (c.op === "add") {
      const id = newId();
      out.push({ id, subjectId: c.subjectId, title: c.title, estHours: half(c.estHours), amount: c.amount, kind: c.kind ?? "study", order: Infinity, doneFraction: 0 });
      if (c.after !== undefined) moves.push({ id, after: c.after === "first" ? null : c.after });
      else if ((c.kind ?? "study") !== "review") beforeReview.push(id);
    }
  }
  // 과목별로 순서를 다시 매긴 뒤 이동을 적용한다
  const bySub = new Map<string, Task[]>();
  for (const t of [...out].sort((a, b) => a.order - b.order)) bySub.set(t.subjectId, [...(bySub.get(t.subjectId) ?? []), t]);
  // 복습·최종 정리는 시험 직전 몫이라, 그 뒤에 새 공부가 오면 순서를 지킬 수 없다
  const pendingMove = new Set(moves.map((m) => m.id));
  for (const id of beforeReview) {
    const t = out.find((x) => x.id === id)!;
    const list = bySub.get(t.subjectId)!.filter((x) => x.id !== id);
    let k = list.length;
    // 새 개념은 문제풀이·복습 앞, 새 문제풀이는 복습 앞 (곧 옮겨질 항목은 건너뛴다)
    while (k > 0 && (RANK[list[k - 1].kind] > RANK[t.kind] || pendingMove.has(list[k - 1].id))) k--;
    list.splice(k, 0, t);
    bySub.set(t.subjectId, list);
  }
  for (const m of moves) {
    const t = out.find((x) => x.id === m.id);
    if (!t) continue;
    const list = bySub.get(t.subjectId)!.filter((x) => x.id !== m.id);
    const at = m.after === null ? 0 : list.findIndex((x) => x.id === m.after) + 1;
    if (m.after !== null && at === 0) continue; // 다른 과목 id거나 삭제된 Task면 이동하지 않음
    list.splice(at, 0, t);
    bySub.set(t.subjectId, list);
  }
  for (const list of bySub.values()) list.forEach((t, i) => (t.order = i));
  return out;
}

/** progress 변경을 기록으로 남긴다 (기록을 지우면 진행률이 되돌아가도록 delta로 저장). */
export function progressLogs(tasks: Task[], changes: Change[], date: string, newId: () => string): ProgressLog[] {
  return changes.flatMap((c) => {
    if (c.op !== "progress") return [];
    const t = tasks.find((x) => x.id === c.taskId);
    if (!t) return [];
    return [{ id: newId(), date, taskId: t.id, hoursSpent: c.hoursSpent ?? 0, fractionDelta: c.done / 100 - t.doneFraction }];
  });
}

/** Claude가 준 변경 하나를 사람이 읽는 문장으로 */
export function describeChange(c: Change, tasks: Task[], subjects: Subject[]) {
  const t = "taskId" in c ? tasks.find((x) => x.id === c.taskId) : undefined;
  const sub = (id?: string) => subjects.find((s) => s.id === id)?.shortName ?? "";
  const name = (x?: Task) => (x ? `${sub(x.subjectId)} ${x.title}` : "");
  const after = (id?: string | null) => (id === undefined ? "" : id === null || id === "first" ? tr("맨 앞으로") : tr("'{title}' 다음으로", { title: tasks.find((x) => x.id === id)?.title ?? "" }));
  if (c.op === "progress") return tr("{name} 진행률: {from}% → {to}%", { name: name(t), from: Math.round(t!.doneFraction * 100), to: c.done }) + (c.hoursSpent ? tr(" ({h} 공부)", { h: fmtH(c.hoursSpent) }) : "");
  if (c.op === "pin") return tr("{date}에 {name} {h} 공부 (고정)", { date: fmtMD(c.date), name: name(t), h: fmtH(c.hours) });
  if (c.op === "hours") return tr("{date} 공부 가능 시간 → {h}", { date: fmtMD(c.date), h: fmtH(c.hours) });
  if (c.op === "subject") return tr("{sub} 과목: {parts}로 바꾸기", { sub: sub(c.subjectId), parts: [c.name && tr("이름 '{v}'", { v: c.name }), c.shortName && tr("짧은 이름 '{v}'", { v: c.shortName }), c.examDate && tr("시험 {date}", { date: fmtMD(c.examDate) }), c.color && tr("색")].filter(Boolean).join(", ") });
  if (c.op === "addSubject") return tr("새 과목 '{name}' 추가 · 시험 {date}", { name: c.name, date: fmtMD(c.examDate) });
  if (c.op === "removeSubject") return tr("{sub} 과목 삭제 (공부 항목 포함)", { sub: sub(c.subjectId) });
  if (c.op === "weekly") return tr("기본 공부 시간: {parts}", { parts: [c.weekday !== undefined && tr("평일 {h}", { h: fmtH(c.weekday) }), c.weekend !== undefined && tr("주말 {h}", { h: fmtH(c.weekend) })].filter(Boolean).join(", ") });
  if (c.op === "unpin") return tr("{date} {name} 고정 풀기", { date: fmtMD(c.date), name: name(t) });
  if (c.op === "exam") return tr("{sub} 시험 날짜: {from} → {to}", { sub: sub(c.subjectId), from: fmtMD(subjects.find((s) => s.id === c.subjectId)?.examDate ?? c.date), to: fmtMD(c.date) });
  if (c.op === "remove") return tr("{name} 삭제", { name: name(t) });
  if (c.op === "add") return tr("{sub} {title} 추가 · {kind} {h}", { sub: sub(c.subjectId), title: c.title, kind: KIND[c.kind ?? "study"], h: fmtH(c.estHours) }) + (c.after !== undefined ? ` · ${after(c.after)}` : "");
  const parts = [
    c.title !== undefined && tr("이름을 '{title}'(으)로", { title: c.title }),
    c.estHours !== undefined && tr("예상 시간: {from} → {to}", { from: fmtH(t!.estHours), to: fmtH(c.estHours) }),
    c.kind !== undefined && tr("{kind}(으)로", { kind: KIND[c.kind] }),
    c.after !== undefined && tr("순서를 {after}", { after: after(c.after) }),
  ].filter(Boolean);
  return `${name(t)} ${parts.join(", ")}`;
}

/** 적용 전후 일정 차이: 추가·삭제·날짜 변경·시간 변화·시험 전 가능 여부 */
export function scheduleDiff(before: Schedule, after: Schedule, tasksBefore: Task[], tasksAfter: Task[], subjects: Subject[]) {
  const sub = (id: string) => subjects.find((s) => s.id === id)?.shortName ?? "";
  const dates = (s: Schedule, id: string) => s.days.filter((d) => d.slots.some((x) => x.taskId === id)).map((d) => d.date);
  const hours = (s: Schedule, id: string) => s.days.flatMap((d) => d.slots).filter((x) => x.taskId === id).reduce((a, x) => a + x.hours, 0);
  const range = (ds: string[]) => (ds.length ? (ds.length === 1 ? fmtMD(ds[0]) : `${fmtMD(ds[0])}~${fmtMD(ds.at(-1)!)}`) : tr("없음"));
  const before0 = new Map(tasksBefore.map((t) => [t.id, t]));
  const after0 = new Map(tasksAfter.map((t) => [t.id, t]));
  const added: string[] = [], removed: string[] = [], moved: string[] = [], changed: string[] = [];
  for (const t of tasksAfter) if (!before0.has(t.id)) added.push(`${sub(t.subjectId)} ${t.title} · ${range(dates(after, t.id))}`);
  for (const t of tasksBefore) if (!after0.has(t.id)) removed.push(`${sub(t.subjectId)} ${t.title}`);
  for (const t of tasksAfter) {
    if (!before0.has(t.id)) continue;
    const a = dates(before, t.id), b = dates(after, t.id);
    const ha = hours(before, t.id), hb = hours(after, t.id);
    if (a.join() !== b.join()) moved.push(`${sub(t.subjectId)} ${t.title}: ${range(a)} → ${range(b)}`);
    if (ha !== hb) changed.push(`${sub(t.subjectId)} ${t.title}: ${fmtH(ha)} → ${fmtH(hb)}`);
  }
  const short = (s: Schedule) => s.shortages.map((x) => `${sub(x.subjectId)} ${fmtH(x.hours)}`);
  return { added, removed, moved, changed, shortBefore: short(before), shortAfter: short(after) };
}

/** 적용하면 사용자 데이터가 줄거나 고정이 흔들리는 변경: 기본으로 선택하지 않고 이유를 보여 준다 */
export function changeRisk(c: Change, tasks: Task[], logs: ProgressLog[], pins: { taskId: string; date: string; hours: number }[], today: string) {
  if (c.op === "removeSubject") return logs.some((l) => tasks.find((x) => x.id === l.taskId)?.subjectId === c.subjectId) ? tr("공부 기록이 있는 과목이에요. 지워도 기록은 남지만 과목과 공부 항목은 사라져요.") : tr("과목과 공부 항목이 모두 사라져요.");
  const t = "taskId" in c ? tasks.find((x) => x.id === c.taskId) : undefined;
  if (!t) return "";
  const pinned = pins.filter((p) => p.taskId === t.id && p.date >= today);
  if (c.op === "pin" && c.date < today) return tr("지난 날짜라 넣을 수 없어요.");
  if (c.op === "remove" && logs.some((l) => l.taskId === t.id)) return tr("공부 기록이 있는 항목이에요. 지워도 기록은 남지만 진행률을 볼 수 없게 돼요.");
  if (c.op === "remove" && pinned.length) return tr("고정한 일정이 있는 항목이에요. 지우면 고정도 풀려요.");
  if (c.op === "progress" && c.done / 100 < t.doneFraction - 1e-9) return tr("진행률이 지금({pct}%)보다 낮아져요.", { pct: Math.round(t.doneFraction * 100) });
  if (c.op === "update" && c.estHours !== undefined && pinned.some((p) => p.hours > c.estHours! * (1 - t.doneFraction))) return tr("고정한 시간보다 남은 공부가 적어져서 고정 시간이 줄어요.");
  return "";
}

/** 시험 날짜(exam) 변경을 과목 목록에 반영한다 */
export function applySubjectChanges(subjects: Subject[], changes: Change[]) {
  const PALETTE = ["#cf7a6d", "#cfa258", "#5f9e85", "#6d8ec3", "#9a85c6", "#8a8f99"];
  let out = subjects.map((s) => ({ ...s }));
  for (const c of changes) {
    if (c.op === "exam") out = out.map((s) => (s.id === c.subjectId ? { ...s, examDate: c.date } : s));
    else if (c.op === "subject") {
      const { sample: _x, ...rest } = out.find((s) => s.id === c.subjectId) ?? ({} as Subject); // 고치면 예시가 아니라 내 과목
      out = out.map((s) => (s.id !== c.subjectId ? s : { ...rest, id: s.id, name: c.name ?? s.name, shortName: c.shortName ?? s.shortName, examDate: c.examDate ?? s.examDate, color: c.color ?? s.color }));
    } else if (c.op === "addSubject") out.push({ id: c.subjectId, name: c.name, shortName: c.shortName || c.name.slice(0, 4), examDate: c.examDate, color: c.color ?? PALETTE.find((p) => !out.some((s) => s.color === p)) ?? PALETTE[out.length % PALETTE.length] });
    else if (c.op === "removeSubject") out = out.filter((s) => s.id !== c.subjectId);
  }
  return out;
}

/** 다시 짜기 답의 날짜별 일정(plan)을 읽는다. 없는 항목·지난 날짜·잘못된 시간은 버리고, 같은 날 같은 항목은 합친다 */
export function parsePlan(text: string, tasks: Task[], today: string) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  if (a < 0 || b < a) return null;
  let raw: unknown;
  try { raw = JSON.parse(text.slice(a, b + 1)); } catch { return null; }
  const plan = (raw as { plan?: unknown })?.plan;
  if (!Array.isArray(plan)) return null;
  const sub = new Map(tasks.map((t) => [t.id, t.subjectId]));
  const days = new Map<string, Map<string, number>>();
  for (const d of plan) {
    if (!d || typeof d.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) || d.date < today || !Array.isArray(d.slots)) continue;
    if (!days.has(d.date)) days.set(d.date, new Map()); // 비워 둔 날도 AI가 정한 날이다 (쉬는 날)
    for (const x of d.slots) {
      const h = Math.round(Number(x?.hours) * 2) / 2;
      if (!sub.has(x?.taskId) || !(h > 0) || h > 24) continue;
      const m = days.get(d.date) ?? new Map<string, number>();
      m.set(x.taskId, (m.get(x.taskId) ?? 0) + h);
      days.set(d.date, m);
    }
  }
  if (![...days.values()].some((m) => m.size)) return null;
  return [...days].sort(([x], [y]) => x.localeCompare(y)).map(([date, m]) => ({ date, slots: [...m].map(([taskId, hours]) => ({ taskId, subjectId: sub.get(taskId)!, hours })) }));
}

/** 날짜 지정(pin)·공부 가능 시간(hours) 변경을 고정 목록과 공부 가능 시간에 반영한다 (지운 항목의 고정은 뺀다) */
export function applyPlanChanges(pins: Pin[], availability: Availability, tasks: Task[], changes: Change[], logs: ProgressLog[] = []) {
  let nextPins = pins.filter((p) => tasks.some((t) => t.id === p.taskId));
  const overrides = { ...availability.overrides };
  for (const c of changes) {
    if (c.op === "pin") nextPins = [...nextPins.filter((p) => !(p.taskId === c.taskId && p.date === c.date)), { taskId: c.taskId, date: c.date, hours: Math.round(c.hours * 2) / 2 }];
    if (c.op === "hours") overrides[c.date] = { hours: Math.round(c.hours * 2) / 2, note: overrides[c.date]?.note ?? "" };
    if (c.op === "unpin") nextPins = nextPins.filter((p) => !(p.taskId === c.taskId && p.date === c.date));
  }
  const weekly = [...changes].reverse().find((c): c is Extract<Change, { op: "weekly" }> => c.op === "weekly");
  const half = (h: number) => Math.round(h * 2) / 2;
  const next = { ...availability, overrides, ...(weekly?.weekday !== undefined && { weekday: half(weekly.weekday) }), ...(weekly?.weekend !== undefined && { weekend: half(weekly.weekend) }) };
  // 그날 하겠다고 고정한 만큼은 그날 공부 가능 시간을 늘린다 (모자라면 계산기가 고정을 잘라 다른 날로 보내기 때문)
  for (const date of new Set(changes.filter((c) => c.op === "pin").map((c) => (c as { date: string }).date))) {
    const need = nextPins.filter((p) => p.date === date).reduce((a, p) => a + p.hours, 0) + logs.filter((l) => l.date === date).reduce((a, l) => a + l.hoursSpent, 0);
    if (need > hoursFor(next, date)) overrides[date] = { hours: Math.ceil(need * 2) / 2, note: overrides[date]?.note ?? "" };
  }
  return { pins: nextPins, availability: next };
}

/** Claude 답에서 사람이 읽을 글과 변경 JSON을 나눈다. JSON(changes 배열)이 없으면 글 전체가 답이다. */
export function splitReply(text: string) {
  const a = text.indexOf("{"), b = text.lastIndexOf("}");
  let json = false;
  if (a >= 0 && b > a) {
    try { json = Array.isArray(JSON.parse(text.slice(a, b + 1))?.changes); } catch { /* 글 속의 중괄호 */ }
  }
  if (!json) return { prose: text.trim(), json: false };
  // JSON을 감싼 ``` 울타리도 함께 뺀다
  const prose = [text.slice(0, a).replace(/```(?:json)?\s*$/, "").trim(), text.slice(b + 1).replace(/^\s*```/, "").trim()].filter(Boolean).join("\n\n");
  return { prose, json: true };
}
