import { applyChanges, applyPlanChanges, applySubjectChanges, buildPrompt, parseChanges, parsePlan, type Change } from "./llm";
import { extraReview } from "./session";
import { hoursFor, planKey, type Schedule } from "./scheduler";
import { useSide, type PlanMsg } from "./side";
import { uid, useStore } from "./store";
import { syncFiles } from "./sync";
import { t as tr } from "./i18n";

// 계획 조정 대화. 요청은 창과 따로 돈다: 창을 닫거나 바깥을 눌러도 답은 저장소에 쌓이고, 다시 열면 그대로 보인다.
const push = (m: PlanMsg) => useSide.setState((s) => ({ planChat: [...s.planChat, m] }));
const now = () => new Date().toISOString();

/** Claude에게 보낼 전체 내용: 지금 상태 + 지금까지의 대화 */
export function planPrompt(ctx: { today: string; schedule: Schedule }) {
  const st = useStore.getState();
  const chat = useSide.getState().planChat.filter((m) => !m.error).slice(-12).map(({ role, text }) => ({ role, text }));
  return buildPrompt({ today: ctx.today, subjects: st.subjects, tasks: st.tasks, availability: st.availability, logs: st.logs, schedule: ctx.schedule, materials: st.materials, memo: "", chat });
}

/** 내 말을 대화에 넣는다 (복사·붙여넣기로 쓸 때도 같은 대화에 쌓는다) */
export const sayPlan = (text: string) => push({ role: "user", text: text.trim(), at: now() });
/** Claude 답을 대화에 넣는다 */
export function answerPlan(text: string) {
  push({ role: "assistant", text: text.trim(), at: now() });
  if (!useSide.getState().planOpen) useSide.setState({ planUnread: true });
}

/** 이 Mac의 Claude에게 바로 묻는다 */
export async function askPlan(text: string, ctx: { today: string; schedule: Schedule }) {
  if (useSide.getState().planBusy || !text.trim()) return;
  sayPlan(text);
  useSide.setState({ planBusy: Date.now() });
  try {
    await syncFiles(); // 자료 사본이 이 Mac 폴더에 있어야 Claude가 읽는다
    const st = useStore.getState();
    const short = (id: string) => st.subjects.find((s) => s.id === id)?.shortName ?? "";
    const materials = st.materials.filter((m) => m.type === "file").map((m) => ({ id: m.id, name: `${short(m.subjectId)}__${m.fileName || `${m.title}.pdf`}` }));
    const r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: planPrompt(ctx), materials }) });
    const j = await r.json();
    if (!r.ok || !String(j.text ?? "").trim()) throw new Error(j.error || tr("빈 답"));
    answerPlan(j.text);
  } catch (e) {
    push({ role: "assistant", text: tr("답을 받지 못했어요. ({e})", { e: e instanceof Error ? e.message : String(e) }), at: now(), error: true });
    if (!useSide.getState().planOpen) useSide.setState({ planUnread: true });
  } finally {
    useSide.setState({ planBusy: null });
  }
}

/**
 * 지시사항을 받아 AI가 계획을 다시 짠다 (되묻지 않고 한 번에). 제안은 모두 적용하고, 날짜 배치는 처음부터 다시 계산한다.
 * 되돌리기로 한 번에 원래대로 돌아갈 수 있다. 바꿀 게 없으면 AI의 설명을 돌려준다.
 */
export async function replanAI(instruction: string, ctx: { today: string; schedule: Schedule }): Promise<{ applied: number; prose: string }> {
  await syncFiles();
  const st = useStore.getState();
  const base = buildPrompt({ today: ctx.today, subjects: st.subjects, tasks: st.tasks, availability: st.availability, logs: st.logs, schedule: ctx.schedule, materials: st.materials, memo: "", oneShot: true });
  const lastExam = [...st.subjects].map((x) => x.examDate).sort().at(-1) ?? ctx.today;
  const prompt = [base, "", "## 다시 짜기 (가장 우선, 위의 답 형식 대신 이 형식으로)",
    "나는 아래 지시대로 일정을 다시 짜고 싶어. 계산기 대신 네가 날짜별 일정을 직접 짜. 앱은 네 일정을 그대로 쓴다.",
    `JSON 하나로 답해: {"plan":[{"date":"YYYY-MM-DD","slots":[{"taskId":"…","hours":1.5}]}],"changes":[]}`,
    `- plan: 오늘(${ctx.today})부터 마지막 시험(${lastExam}) 전날까지, 공부할 날만 넣어. 지시를 가장 먼저, 글자 그대로 지켜. 지시에 나온 Task는 하나도 빼지 말고 말한 날짜에 넣어.`,
    "- 각 Task의 hours 합은 그 Task의 '남은' 시간과 같게. 남은 시간이 0인 Task는 넣지 마. 오늘 이미 한 공부는 기록에 있으니 넣지 말고 남은 것만.",
    "- 과목의 시험일 당일·이후에는 그 과목을 넣지 마. 한 과목 안에서는 Task 순서대로. 하루에 과목은 2개까지. 시간은 0.5 단위.",
    "- 지시 때문에 그날 공부 가능 시간을 넘어도 괜찮아 (앱이 그날 시간을 늘린다). 지시가 없는 날은 공부 가능 시간 안에서.",
    "- 지시가 없는 부분의 원칙: 시험 전날은 그 과목만, 개념은 시험 3일 전까지, 문제풀이는 2일 전까지, 복습은 시험 직전. 한 과목을 너무 오래 쉬지 않게.",
    "- changes: 예상 시간(update)·시험 날짜(exam)·날짜별 공부 가능 시간(hours)·기본 공부 시간(weekly)·과목 정보를 바꿔야 할 때만. 진도(progress)와 pin은 쓰지 마. 시험 날짜가 바뀌면 plan도 바뀐 날짜 기준으로.",
    "- JSON 앞에 무엇을 어떻게 바꿨는지 한두 문장으로 적어도 돼.",
    instruction.trim() ? `"""\n${instruction.trim()}\n"""` : "(지시 없음: 시험까지 남은 공부가 무리 없이 끝나도록, 경고가 뜬 부분 위주로 다듬어 줘.)",
  ].join("\n");
  const short = (id: string) => st.subjects.find((s) => s.id === id)?.shortName ?? "";
  const materials = st.materials.filter((m) => m.type === "file").map((m) => ({ id: m.id, name: `${short(m.subjectId)}__${m.fileName || `${m.title}.pdf`}` }));
  const r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, materials }) });
  const j = await r.json();
  if (!r.ok || !String(j.text ?? "").trim()) throw new Error(j.error || tr("답을 받지 못했어요."));
  const text = String(j.text);
  const a = text.indexOf("{");
  const prose = (a > 0 ? text.slice(0, a).replace(/```(?:json)?\s*$/, "") : a < 0 ? text : "").trim();
  let changes: Change[] = [];
  try { changes = parseChanges(text, st.tasks, st.subjects).changes.filter((c) => c.op !== "progress" && c.op !== "pin" && c.op !== "unpin"); } catch { /* changes가 없을 수 있다 */ }
  const cur = useStore.getState();
  const next = applyChanges(cur.tasks, changes, () => uid());
  const plan = parsePlan(text, next, ctx.today);
  if (!plan && !changes.length) return { applied: 0, prose };
  const subjects = applySubjectChanges(cur.subjects, changes);
  const pc = applyPlanChanges(cur.pins, cur.availability, next, changes, cur.logs);
  let { availability, pins } = pc;
  if (plan) {
    // 지시 때문에 공부 가능 시간을 넘는 날은 그날 시간을 늘린다 (오늘은 이미 한 공부 포함)
    const overrides = { ...availability.overrides };
    for (const d of plan) {
      const need = d.slots.reduce((x, y) => x + y.hours, 0) + cur.logs.filter((l) => l.date === d.date).reduce((x, l) => x + l.hoursSpent, 0);
      if (need > hoursFor(availability, d.date)) overrides[d.date] = { hours: Math.ceil(need * 2) / 2, note: overrides[d.date]?.note ?? "" };
    }
    availability = { ...availability, overrides };
    // 앞으로의 고정은 AI 일정에 그대로 남은 것만 둔다 (AI가 옮긴 고정이 일정을 되돌리지 않게)
    pins = pins.filter((p) => p.date < ctx.today || plan.some((d) => d.date === p.date && d.slots.some((x) => x.taskId === p.taskId)));
  }
  cur.commit(tr("일정을 다시 짰어요"), { subjects, tasks: next, pins, availability });
  if (plan) {
    const side = useSide.getState();
    const key = planKey({ subjects, tasks: next, availability, logs: cur.logs, pins, today: ctx.today, extraReview: extraReview(side.wrong, side.memos) });
    useStore.getState().savePlan({ key, days: plan, ai: true, at: Date.now() });
  } else useStore.getState().savePlan(undefined); // 날짜 배치는 처음부터 다시
  return { applied: changes.length + (plan ? plan.length : 0), prose };
}
