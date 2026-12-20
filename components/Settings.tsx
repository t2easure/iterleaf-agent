"use client";
import { useEffect, useState } from "react";
import { StateCard } from "./States";
import { AIConnect, useAIStatus } from "./AIConnect";
import { PatternHint } from "./Review";
import { useSide } from "@/lib/side";
import { hoursFor } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { fmtDay, fmtH } from "@/lib/format";
import { exportJson, exportZip, importJson, importZip } from "@/lib/files";
import { Icon, Segmented, Sheet, ui } from "./ui";
import { lang, setLang, t, type Lang } from "@/lib/i18n";

export default function Settings({ today }: { today: string }) {
  const { availability, commit, setOverride } = useStore();
  const [weekday, setWeekday] = useState(String(availability.weekday));
  const [weekend, setWeekend] = useState(String(availability.weekend));
  const [editDate, setEditDate] = useState<string | null>(null);
  const entries = Object.entries(availability.overrides)
    .filter(([d, o]) => d >= today && (o.note || o.hours !== hoursFor({ ...availability, overrides: {} }, d)))
    .sort(([a], [b]) => a.localeCompare(b));
  const ai = useAIStatus();
  const dirty = +weekday !== availability.weekday || +weekend !== availability.weekend;

  return (
    <div className="space-y-3">
      <h1 className={ui.h1}>{t("설정")}</h1>
      <LangPicker />
      <PatternHint today={today} />
      <section className="space-y-2 pb-2">
        <h2 className={ui.h2}>{t("AI 연결")}</h2>
        <p className="text-[13px] text-neutral-500">{t("정리본 만들기·시간 계산·질문하기·계획 조정에 쓸 AI예요. 내 계정의 플랜으로 돌아가고, 유료 API 키는 쓰지 않아요.")}</p>
        <AIConnect {...ai} full />
      </section>
      <QuitApp />
      <ThemePicker />
      <div className="grid items-start gap-4 @2xl:grid-cols-2">
      <section className="space-y-3">
        <h2 className={ui.h2}>{t("공부 가능 시간")}</h2>
        <div className={`${ui.card} p-4`}>
          <div className="grid gap-3 grid-cols-2">
            <div><label className={ui.label} htmlFor="wd">{t("평일")}</label>
              <div className="flex items-center gap-2"><input id="wd" className={ui.input} inputMode="decimal" value={weekday} onChange={(e) => setWeekday(e.target.value.replace(/[^\d.]/g, ""))} /><span className="text-neutral-500">{t("시간")}</span></div></div>
            <div><label className={ui.label} htmlFor="we">{t("주말")}</label>
              <div className="flex items-center gap-2"><input id="we" className={ui.input} inputMode="decimal" value={weekend} onChange={(e) => setWeekend(e.target.value.replace(/[^\d.]/g, ""))} /><span className="text-neutral-500">{t("시간")}</span></div></div>
          </div>
          {dirty && (
            <div className="mt-4 flex justify-end gap-2">
              <button className={ui.ghost} onClick={() => { setWeekday(String(availability.weekday)); setWeekend(String(availability.weekend)); }}>{t("취소")}</button>
              <button className={ui.primary} onClick={() => commit(t("공부 시간을 바꿨어요"), { availability: { ...availability, weekday: Math.min(24, +weekday || 0), weekend: Math.min(24, +weekend || 0) } })}>{t("저장")}</button>
            </div>
          )}
        </div>

        <div className={`${ui.card} py-1`}>
          <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-1.5">
            <h3 className="text-sm font-semibold">{t("날짜별 공부 시간")}</h3>
            <button className={ui.ghost} onClick={() => setEditDate("")}><Icon name="plus" className="h-4 w-4" />{t("날짜 추가")}</button>
          </div>
          <ul className="divide-y divide-neutral-100">
            {entries.map(([d, o]) => (
              <li key={d}>
                <button className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-neutral-50" onClick={() => setEditDate(d)}>
                  <span className="w-24 shrink-0 whitespace-nowrap font-medium">{fmtDay(d)}</span>
                  <span className="min-w-0 flex-1 truncate text-neutral-600">{o.note}</span>
                  <span className="whitespace-nowrap tabular-nums">{o.hours ? fmtH(o.hours) : t("쉬는 날")}</span>
                  <Icon name="chevronRight" className="h-4 w-4 text-neutral-300" />
                </button>
              </li>
            ))}
            {!entries.length && <li className="px-4 py-3 text-sm text-neutral-600">{t("약속이 있는 날처럼 공부 시간이 다른 날을 추가해 주세요.")}</li>}
          </ul>
        </div>
      </section>

      <Backup />
      </div>

      {editDate !== null && (
        <OverrideSheet
          date={editDate}
          today={today}
          hours={editDate ? hoursFor(availability, editDate) : availability.weekday}
          note={editDate ? availability.overrides[editDate]?.note ?? "" : ""}
          exists={!!editDate && !!availability.overrides[editDate]}
          onSave={(d, h, n) => setOverride(d, h, n)}
          onRemove={(d) => setOverride(d, null)}
          onClose={() => setEditDate(null)}
        />
      )}
    </div>
  );
}

function OverrideSheet({ date, today, hours, note, exists, onSave, onRemove, onClose }: {
  date: string; today: string; hours: number; note: string; exists: boolean;
  onSave: (d: string, h: number, n: string) => void; onRemove: (d: string) => void; onClose: () => void;
}) {
  const [d, setD] = useState(date || today);
  const [h, setH] = useState(String(hours));
  const [n, setN] = useState(note);
  return (
    <Sheet title={date ? t("{date} 공부 시간", { date: fmtDay(date) }) : t("날짜 추가")} onClose={onClose}>
      <div className="space-y-4">
        {!date && <div><label className={ui.label} htmlFor="od">{t("날짜")}</label><input id="od" type="date" className={ui.input} value={d} min={today} onChange={(e) => setD(e.target.value)} /></div>}
        <div><label className={ui.label} htmlFor="oh">{t("공부 가능 시간")}</label>
          <div className="flex items-center gap-2"><input id="oh" className={ui.input} inputMode="decimal" value={h} onChange={(e) => setH(e.target.value.replace(/[^\d.]/g, ""))} /><span className="text-neutral-500">{t("시간")}</span></div></div>
        <div><label className={ui.label} htmlFor="on">{t("메모")} <span className="font-normal text-neutral-400">{t("(선택)")}</span></label>
          <input id="on" className={ui.input} value={n} placeholder={t("예: 저녁 약속")} onChange={(e) => setN(e.target.value)} /></div>
      </div>
      <div className="mt-7 flex gap-2">
        {exists && <button className={ui.danger} onClick={() => { onRemove(date); onClose(); }}>{t("기본값으로")}</button>}
        <button className={`${ui.primary} flex-1`} disabled={!d} onClick={() => { onSave(d, Math.min(24, +h || 0), n.trim()); onClose(); }}>{t("저장")}</button>
      </div>
    </Sheet>
  );
}

function Backup() {
  const [usage, setUsage] = useState("");
  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => setUsage(t("{mb}MB 사용 중", { mb: ((e.usage ?? 0) / 1e6).toFixed(1) }))).catch(() => {});
  }, []);
  const run = (f: (file: File) => Promise<void>) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !confirm(t("지금 데이터를 백업 파일 내용으로 바꿀까요? 지금 데이터는 사라져요."))) return;
    try { await f(file); alert(t("백업을 불러왔어요.")); } catch (err) { alert((err as Error).message || t("불러오지 못했어요.")); }
  };
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className={ui.h2}>{t("백업")}</h2>
        {usage && <span className="text-[13px] text-neutral-500">{usage}</span>}
      </div>
      <p className="text-sm text-neutral-600">{t("데이터는 이 브라우저에만 저장돼요. 가끔 백업해 두세요.")}</p>
      <div className="grid gap-3">
        <div className={`${ui.card} p-4`}>
          <h3 className="text-sm font-semibold">{t("전체 백업")}</h3>
          <p className="mt-1 text-[13px] text-neutral-600">{t("자료함 파일까지 모두 담아요. 다른 기기로 옮길 때 써요.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={ui.secondary} onClick={() => exportZip().catch((e) => alert(e.message))}><Icon name="download" className="h-4 w-4" />{t("내보내기")}</button>
            <label className={`${ui.ghost} cursor-pointer`}><Icon name="upload" className="h-4 w-4" />{t("불러오기")}<input type="file" accept=".zip" className="sr-only" onChange={run(importZip)} /></label>
          </div>
        </div>
        <div className={`${ui.card} p-4`}>
          <h3 className="text-sm font-semibold">{t("기록만 백업")}</h3>
          <p className="mt-1 text-[13px] text-neutral-600">{t("과목, 일정, 기록을 담아요. 첨부 파일은 포함되지 않아요.")}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button className={ui.secondary} onClick={exportJson}><Icon name="download" className="h-4 w-4" />{t("내보내기")}</button>
            <label className={`${ui.ghost} cursor-pointer`}><Icon name="upload" className="h-4 w-4" />{t("불러오기")}<input type="file" accept=".json" className="sr-only" onChange={run(importJson)} /></label>
          </div>
        </div>
      </div>
    </section>
  );
}

function LangPicker() {
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3">
      <h2 className={ui.h2}>언어 / Language</h2>
      <Segmented label="언어 / Language" value={lang} onChange={(v: Lang) => setLang(v)}
        options={[{ value: "ko", label: "한국어" }, { value: "en", label: "English" }]} />
    </section>
  );
}

function ThemePicker() {
  const theme = useSide((s) => s.theme);
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3">
      <h2 className={ui.h2}>{t("화면")}</h2>
      <Segmented label={t("화면 모드")} value={theme} onChange={(v) => useSide.setState({ theme: v })}
        options={[{ value: "auto", label: t("자동") }, { value: "light", label: t("낮") }, { value: "night", label: t("밤") }]} />
      <p className="text-[12.5px] text-neutral-500">{theme === "auto" ? t("밤 10시부터 아침 6시까지 어둡게 바뀌어요.") : theme === "night" ? t("항상 어두운 화면이에요.") : t("항상 밝은 화면이에요.")}</p>
    </section>
  );
}

/** 바탕화면 아이콘으로 켠 경우에만: 뒤에서 도는 서버를 끈다 */
function QuitApp() {
  const [can, setCan] = useState(false);
  const [off, setOff] = useState(false);
  useEffect(() => { fetch("/api/app").then((r) => r.json()).then((j) => setCan(!!j.canQuit)).catch(() => {}); }, []);
  if (!can) return null;
  if (off) return <StateCard tone="success" icon="moon" title={t("Iterleaf를 껐어요")} desc={t("이 창은 닫아도 돼요. 다시 쓰려면 바탕화면의 Iterleaf 아이콘을 누르세요.")} />;
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3">
      <p className="flex-1 text-[13.5px] text-neutral-600">{t("Iterleaf는 창을 닫아도 뒤에서 켜져 있어요(정리본이 계속 만들어지도록). 다 썼으면 끌 수 있어요.")}</p>
      <button className={ui.secondary} onClick={() => confirm(t("Iterleaf를 끌까요? 만드는 중인 정리본이 있으면 멈춰요.")) && fetch("/api/app", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "quit" }) }).then(() => setOff(true))}>{t("Iterleaf 끄기")}</button>
    </div>
  );
}
