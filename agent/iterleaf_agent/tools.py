"""읽기 도구 4개 + LLM의 두 가지 결론(우선순위 제출 / 침묵) + 승인 게이트가 걸린 적용 도구.
LLM은 무엇이 중요한지 판단하고, 날짜별 시간 배분(allocate)은 코드가 한다."""
import json, os, shutil, threading, time
from datetime import date, timedelta
from pathlib import Path
from typing import Literal
from pydantic import BaseModel
from langchain_core.tools import tool

ROOT = Path(__file__).resolve().parent.parent
EPS = 1e-9
LEVELS = {"high": 0, "medium": 1, "low": 2, "skip": 3}
MAX_INVALID = 2  # 형식·근거 오류 재제출 상한


def data_dir() -> Path:
    return Path(os.environ.get("ITERLEAF_DATA", ROOT / "data"))


def out_dir() -> Path:
    return Path(os.environ.get("ITERLEAF_OUT", ROOT / "out"))


def load() -> dict:
    return json.loads((data_dir() / "state.json").read_text())


def save(s: dict) -> None:
    (data_dir() / "state.json").write_text(json.dumps(s, ensure_ascii=False, indent=1))


_LOCK = threading.RLock()  # 모델이 읽기 도구를 한꺼번에 부르면 도구가 병렬 실행되어 같은 파일을 동시에 고친다


def _write_reads(r: dict) -> None:
    p = data_dir() / "reads.json"
    tmp = p.with_suffix(f".{threading.get_ident()}.tmp")
    tmp.write_text(json.dumps(r))
    os.replace(tmp, p)


def clear_reads() -> None:
    with _LOCK:
        _write_reads({"refs": [], "invalid": 0})


def read_state() -> dict:
    p = data_dir() / "reads.json"
    with _LOCK:
        return json.loads(p.read_text()) if p.exists() else {"refs": [], "invalid": 0}


def _note(refs: list[str]) -> None:
    with _LOCK:
        r = read_state()
        r["refs"] = sorted(set(r["refs"]) | set(refs))
        _write_reads(r)


def reset() -> None:
    shutil.copy(data_dir() / "sample.json", data_dir() / "state.json")
    (data_dir() / "draft.json").unlink(missing_ok=True)
    clear_reads()


def capacity(s: dict, day: str) -> float:
    return min(s["available_hours"].get(day, s["default_hours"]), s["profile"]["max_daily_hours"])


def remaining(t: dict) -> float:
    if "remainingHours" in t:  # Iterleaf 앱이 계산한 남은 시간(속도 보정 포함)을 그대로 쓴다
        return round(t["remainingHours"], 4)
    return round(t["estHours"] * (1 - t["doneFraction"]), 4)


def days_before(s: dict, exam: str) -> list[str]:
    d, end = date.fromisoformat(s["today"]), date.fromisoformat(exam)
    return [(d + timedelta(n)).isoformat() for n in range((end - d).days)]


def schedule_view(s: dict) -> dict:
    subjects = []
    for sub in s["subjects"]:
        cap = sum(capacity(s, d) for d in days_before(s, sub["examDate"]))
        left = [{"id": t["id"], "title": t["title"], "kind": t["kind"], "remainingHours": remaining(t)} for t in s["tasks"]
                if t["subjectId"] == sub["id"] and remaining(t) > 0]
        need = sum(t["remainingHours"] for t in left)
        subjects.append({"id": sub["id"], "name": sub["name"], "examDate": sub["examDate"], "capacityHoursBeforeExam": cap,
                         "remainingHours": round(need, 2), "shortageHours": round(sub["shortageHours"] if "shortageHours" in sub else max(0, need - cap), 2), "remainingTasks": left})
    days = sorted({d for sub in s["subjects"] for d in days_before(s, sub["examDate"])})
    return {"today": s["today"], "dailyCapacity": {d: capacity(s, d) for d in days}, "subjects": subjects,
            "currentPlan": [f"{e['date']} {e['task_id']} {e['hours']}h" for e in sorted(s["plan"], key=lambda e: (e["date"], e["task_id"]))]}


def _wrong(s: dict) -> list[dict]:
    n: dict[str, int] = {}
    out = []
    for w in s["wrong_answers"]:
        i = n.get(w["subjectId"], 0)
        n[w["subjectId"]] = i + 1
        out.append({**w, "ref": f"wrong:{w['subjectId']}:{i}"})
    return out


def validate_plan(s: dict, plan: list[dict]) -> list[str]:
    """allocate 결과가 지켜야 하는 불변식(시험 전날까지, 하루 상한, 남은 분량)."""
    errs, tasks = [], {t["id"]: t for t in s["tasks"]}
    exam = {x["id"]: x["examDate"] for x in s["subjects"]}
    per_day: dict[str, float] = {}
    per_task: dict[str, float] = {}
    for e in plan:
        t, h = tasks.get(e.get("task_id")), e.get("hours")
        if t is None or not isinstance(h, (int, float)) or h <= 0:
            errs.append(f"bad entry {e}"); continue
        if not date.fromisoformat(s["today"]) <= date.fromisoformat(e["date"]) < date.fromisoformat(exam[t["subjectId"]]):
            errs.append(f"{e['date']} is outside today..day-before-exam for {t['id']}")
        per_day[e["date"]] = per_day.get(e["date"], 0) + h
        per_task[t["id"]] = per_task.get(t["id"], 0) + h
    errs += [f"{d}: over daily capacity {capacity(s, d)}h ({h}h)" for d, h in per_day.items() if h > capacity(s, d) + 1e-6]
    errs += [f"{i}: over remaining {remaining(tasks[i])}h ({h}h)" for i, h in per_task.items() if h > remaining(tasks[i]) + 1e-6]
    return errs


def allocate(s: dict, subject_id: str, levels: dict[str, str]) -> tuple[list[dict], dict[str, float]]:
    """LLM이 정한 우선순위를 일정으로 바꾼다. 가능 시간보다 분량이 많으면 낮은 등급(skip, low, ...)부터 부족분만큼 잘라낸다.
    다른 과목 일정은 그대로 둔다. 복습 항목은 시험 전날 쪽에, 나머지는 앞날부터 채운다."""
    sub = next(x for x in s["subjects"] if x["id"] == subject_id)
    days = days_before(s, sub["examDate"])
    subj_of = {t["id"]: t["subjectId"] for t in s["tasks"]}
    other = [e for e in s["plan"] if subj_of[e["task_id"]] != subject_id]
    free = {d: round(max(0, capacity(s, d) - sum(e["hours"] for e in other if e["date"] == d)), 4) for d in days}
    tasks = [t for t in s["tasks"] if t["subjectId"] == subject_id and remaining(t) > 0]
    lv = lambda t: levels.get(t["id"], "medium")
    want = {t["id"]: (0 if lv(t) == "skip" else remaining(t)) for t in tasks}
    cuts = {t["id"]: remaining(t) for t in tasks if lv(t) == "skip"}
    over = round(sum(want.values()) - sum(free.values()), 4)
    for t in sorted(tasks, key=lambda t: (-LEVELS[lv(t)], -t["order"])):
        if over <= EPS:
            break
        x = round(min(want[t["id"]], over), 4)
        if x > 0:
            want[t["id"]] = round(want[t["id"]] - x, 4)
            cuts[t["id"]] = round(cuts.get(t["id"], 0) + x, 4)
            over = round(over - x, 4)
    new = []

    def place(t, order):
        need = want[t["id"]]
        for d in order:
            x = round(min(free[d], need), 4)
            if x > EPS:
                new.append({"date": d, "task_id": t["id"], "hours": x})
                free[d], need = round(free[d] - x, 4), round(need - x, 4)

    key = lambda t: (LEVELS[lv(t)], t["order"])
    for t in sorted([t for t in tasks if t["kind"] != "review"], key=key):
        place(t, days)
    for t in sorted([t for t in tasks if t["kind"] == "review"], key=key):
        place(t, days[::-1])
    return sorted(other + new, key=lambda e: (e["date"], e["task_id"])), {k: v for k, v in cuts.items() if v > EPS}


def diff_plans(old: list[dict], new: list[dict]) -> list[str]:
    o = {(e["date"], e["task_id"]): e["hours"] for e in old}
    n = {(e["date"], e["task_id"]): e["hours"] for e in new}
    return [f"{k[0]} {k[1]}: {o.get(k, 0)}h -> {n.get(k, 0)}h" for k in sorted(set(o) | set(n)) if o.get(k) != n.get(k)]


def evidence_errors(evidence: list[str], refs: list[str]) -> list[str]:
    """인용한 근거는 이번 실행에서 읽기 도구가 실제로 돌려준 ref여야 한다."""
    if not evidence:
        return ["evidence is empty"]
    errs = [f"evidence not read in this run: {x} (read it with a read tool first)" for x in evidence if x not in refs]
    other = {r for r in refs if r != "schedule"}
    if other and not set(evidence) & other:
        errs.append(f"cite at least one source besides 'schedule' that you read: {sorted(other)[:6]}")
    return errs


def _bump_invalid(errs: list[str]) -> dict:
    with _LOCK:
        r = read_state()
        r["invalid"] += 1
        _write_reads(r)
    out = {"ok": False, "errors": errs}
    if r["invalid"] >= MAX_INVALID:
        out["stop"] = "retry limit reached: do not call this tool again; reply with one Korean line explaining why you could not finish"
    return out


def resolve_ref(s: dict, ref: str) -> dict | None:
    """근거 ref가 가리키는 원문을 찾아 화면에 보여 준다."""
    if ref == "schedule":
        return {"kind": "일정", "title": "현재 일정과 부족 시간", "text": json.dumps(schedule_view(s)["subjects"], ensure_ascii=False)}
    kind, _, rest = ref.partition(":")
    if kind == "material":
        m = next((m for m in s["materials"] if m["id"] == rest), None)
        return m and {"kind": "공지·자료", "title": m["title"], "text": m["text"]}
    if kind == "wrong":
        w = next((w for w in _wrong(s) if w["ref"] == ref), None)
        return w and {"kind": "오답 노트", "title": w["question"], "text": f"내 답: {w['my_answer']} · 연속 정답 {w['streak']}회"}
    if kind == "log":
        d, _, tid = rest.partition(":")
        e = next((e for e in s["study_log"] if e["date"] == d and e["task_id"] == tid), None)
        return e and {"kind": "공부 기록", "title": f"{e['date']} {e['task_id']} {e['hours']}시간", "text": e["note"]}
    return None


def undo() -> str:
    s = load()
    if not s["undo_stack"]:
        return ""
    u = s["undo_stack"].pop()
    s["plan"] = u["prev_plan"]
    s["events"] = {k: v for k, v in s["events"].items() if v["event"] != u.get("event")}
    save(s)
    return u.get("event", "")


class Priority(BaseModel):
    task_id: str
    level: Literal["high", "medium", "low", "skip"]
    reason: str


def _j(x) -> str:
    return json.dumps(x, ensure_ascii=False)


@tool
def get_schedule() -> str:
    """Read-only. Today, daily capacity, per-subject exam date / remaining hours / capacity before exam / shortage hours / remaining tasks, and the current plan."""
    _note(["schedule"])
    return _j(schedule_view(load()))


@tool
def get_study_log(subject_id: str) -> str:
    """Read-only. Study log of a subject; cite an entry via its ref."""
    s = load()
    ids = {t["id"] for t in s["tasks"] if t["subjectId"] == subject_id}
    out = [dict(e, ref=f"log:{e['date']}:{e['task_id']}") for e in s["study_log"] if e["task_id"] in ids]
    _note([e["ref"] for e in out])
    return _j(out)


@tool
def get_wrong_answers(subject_id: str) -> str:
    """Read-only. Wrong-answer notes of a subject (streak = consecutive correct answers since; 0 means still wrong); cite via ref."""
    out = [w for w in _wrong(load()) if w["subjectId"] == subject_id]
    _note([w["ref"] for w in out])
    return _j(out)


@tool
def get_materials(subject_id: str) -> str:
    """Read-only. Lecture notes / notices of a subject (new=true means newly posted); cite as material:<id>."""
    out = [m for m in load()["materials"] if m["subjectId"] == subject_id]
    _note([f"material:{m['id']}" for m in out])
    return _j(out)


@tool
def decide_no_action(subject_id: str, reason: str, evidence: list[str]) -> str:
    """Stay silent: use when the new information gives the user nothing useful to act on (e.g. optional material, scope already well studied,
    no repeated wrong answers). Changes nothing and notifies nobody. reason: one short Korean sentence; evidence: refs you actually read."""
    errs = evidence_errors(evidence, read_state()["refs"])
    return _j({"silent": True, "reason": reason}) if not errs else _j(_bump_invalid(errs))


@tool
def submit_priorities(subject_id: str, priorities: list[Priority], rationale: str, evidence: list[str]) -> str:
    """Give EVERY remaining task of the subject a level (high / medium / low / skip) with a short reason. Code turns the levels into a dated plan:
    if time is short, it cuts from the lowest levels first ('skip' drops a task; allowed only when there is a shortage). Never compute hours or dates yourself.
    rationale: at most 2 short Korean sentences. evidence: refs you actually read in this run (material:<id>, log:<date>:<task>, wrong:<subject>:<n>, schedule)."""
    s, pr = load(), [p.model_dump() if hasattr(p, "model_dump") else dict(p) for p in priorities]
    sub = next((x for x in schedule_view(s)["subjects"] if x["id"] == subject_id), None)
    errs = []
    if sub is None:
        errs.append(f"unknown subject_id: {subject_id}")
    else:
        ids = {t["id"] for t in sub["remainingTasks"]}
        errs += [f"unknown or finished task: {p['task_id']}" for p in pr if p["task_id"] not in ids]
        errs += [f"invalid level: {p['level']}" for p in pr if p["level"] not in LEVELS]
        if ids - {p["task_id"] for p in pr}:
            errs.append(f"missing levels for: {sorted(ids - {p['task_id'] for p in pr})}")
        if any(p["level"] == "skip" for p in pr) and sub["shortageHours"] <= 0:
            errs.append("'skip' is only allowed when the subject has a shortage")
    errs += evidence_errors(evidence, read_state()["refs"])
    if errs:
        return _j(_bump_invalid(errs))
    new, cuts = allocate(s, subject_id, {p["task_id"]: p["level"] for p in pr})
    bad = validate_plan(s, new)
    if bad:
        return _j({"ok": False, "errors": ["internal check failed: " + "; ".join(bad)], "stop": "do not retry; report briefly"})
    title = {t["id"]: t["title"] for t in s["tasks"]}
    cut_list = [{"task_id": i, "title": title[i], "minutes": round(h * 60)} for i, h in cuts.items()]
    (data_dir() / "draft.json").write_text(_j({"plan": new, "cuts": cut_list, "priorities": pr, "rationale": rationale,
                                               "evidence": evidence, "subject_id": subject_id}))
    return _j({"ok": True, "cutMinutes": cut_list, "diff": diff_plans(s["plan"], new)})


@tool
def apply_plan(summary: str, exam_brief_md: str) -> str:
    """Apply the validated draft as the real plan and save the exam-eve brief. Runs only after the user approves.
    summary: the notification the user reads, Korean, at most 3 sentences: the situation, the evidence in plain words (e.g. which notice / which repeated wrong answers), and the proposed change in minutes (use cutMinutes).
    exam_brief_md (Korean markdown): exam scope, how to study each weak concept (cite refs), what was given up and why, tailored to the user's goal and habits. A schedule table and the given-up minutes are appended automatically; do NOT list the schedule and do NOT invent durations or facts. If the user asked for evidence that does not exist (e.g. no wrong answers), say so plainly."""
    p = data_dir() / "draft.json"
    if not p.exists():
        return _j({"applied": False, "error": "call submit_priorities first and get ok"})
    s, draft = load(), json.loads(p.read_text())
    s["undo_stack"].append({"prev_plan": s["plan"]})
    s["plan"] = draft["plan"]
    save(s)
    p.unlink()
    (out_dir() / "briefs").mkdir(parents=True, exist_ok=True)
    f = out_dir() / "briefs" / f"brief-{int(time.time() * 1000)}.md"
    plan_lines = "\n".join(f"- {e['date']} {e['task_id']} {e['hours']}h" for e in s["plan"])
    cut_lines = "\n".join(f"- {c['title']}: {c['minutes']}분" for c in draft["cuts"]) or "- 없음"
    f.write_text(exam_brief_md.rstrip() + "\n\n## 확정 일정(자동 생성)\n" + plan_lines + "\n\n## 포기한 시간(자동 생성)\n" + cut_lines + "\n\n## 이전 일정 대비 변경(자동 생성)\n"
                 + "\n".join(f"- {x}" for x in diff_plans(s["undo_stack"][-1]["prev_plan"], s["plan"])) + "\n")
    return _j({"applied": True, "brief_file": str(f), "summary": summary})


READ_TOOLS = [get_schedule, get_study_log, get_wrong_answers, get_materials]
ALL_TOOLS = READ_TOOLS + [decide_no_action, submit_priorities, apply_plan]
