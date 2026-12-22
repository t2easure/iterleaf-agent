"""이벤트 1건 처리: 사전 차단 -> Deep Agent(읽기 -> 판단) -> 승인/보류/수정 -> 실행 기록(runs/*.json)."""
import argparse, hashlib, json, os, sys, time
from pathlib import Path
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage, ToolMessage
from langgraph.types import Command
from . import events as E, tools as T

MAX_LLM_CALLS = int(os.environ.get("ITERLEAF_MAX_LLM_CALLS", 14))  # 실행 1건당 실제 LLM 호출 상한(승인 뒤 재개 포함)
DAILY_CAP = int(os.environ.get("ITERLEAF_DAILY_CAP", 90))  # 무료 일일 한도(100)에 여유를 둔 하루 상한
# 요청당 입력 추정 상한은 제공자별로 둔다. Groq 무료 등급은 분당 8,000토큰(입력+출력)이고 v1 실측 출력은 호출당 최대 약 460토큰이라 7,000.
# Claude CLI는 개인 구독 사용량 절약용 상한이다(일일 원장·분당 페이싱은 Groq만 적용).
MAX_INPUT_BY_PROVIDER = {"groq": int(os.environ.get("ITERLEAF_MAX_INPUT_TOKENS", 7000)), "claude-cli": int(os.environ.get("ITERLEAF_CLAUDE_MAX_INPUT_TOKENS", 12000))}
MAX_INPUT_TOKENS = MAX_INPUT_BY_PROVIDER["groq"]
TOOL_TOKENS = 1600  # 요청마다 붙는 도구 정의(측정값 약 1,540)


def estimate_tokens(messages) -> int:
    text = "".join(str(getattr(m, "content", "")) + json.dumps(getattr(m, "tool_calls", None) or [], ensure_ascii=False) for m in messages)
    try:
        import tiktoken
        return len(tiktoken.get_encoding("o200k_base").encode(text)) + TOOL_TOKENS
    except Exception:  # 토크나이저가 없으면 보수적으로 어림한다
        return int(len(text) / 1.5) + TOOL_TOKENS


def runs_dir() -> Path:
    return Path(os.environ.get("ITERLEAF_RUNS", T.ROOT / "runs"))


def load_dotenv() -> None:
    f = T.ROOT / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            k, _, v = line.strip().partition("=")
            if k and v and not line.startswith("#"):
                os.environ.setdefault(k, v.strip().strip("'\""))


def scrub(text: str) -> str:
    """오류 문구·기록에 키 값이 섞여 들어가지 않게 가린다."""
    for k, v in os.environ.items():
        if v and len(v) > 8 and any(w in k for w in ("KEY", "TOKEN", "SECRET")):
            text = text.replace(v, "***")
    return text


def ledger() -> Path:
    return Path(os.environ.get("ITERLEAF_LEDGER", T.ROOT / "runs" / "api_ledger.jsonl"))  # 실제·시연·평가 모두 한 원장(무료 한도는 하나다)


DAILY_TOKEN_CAP = int(os.environ.get("ITERLEAF_DAILY_TOKEN_CAP", 190000))  # Groq 무료 등급 일일 토큰 한도(200,000)보다 낮게


def tokens_today() -> int:
    """최근 24시간 실제 사용 토큰(실행이 끝날 때 원장에 남긴 값)"""
    if not ledger().exists():
        return 0
    since = time.time() - 86400
    ts = lambda r: time.mktime(time.strptime(r["ts"], "%Y-%m-%dT%H:%M:%S"))
    return sum(r.get("tokens", 0) for r in map(json.loads, filter(None, ledger().read_text().splitlines())) if ts(r) >= since)


def used_today() -> int:
    if not ledger().exists():
        return 0
    since = time.time() - 86400  # 무료 한도는 최근 24시간 기준으로 센다
    ts = lambda l: time.mktime(time.strptime(json.loads(l)["ts"], "%Y-%m-%dT%H:%M:%S"))
    return sum(json.loads(l).get("calls", 1) for l in ledger().read_text().splitlines() if l and ts(l) >= since)


TPM_BUDGET = int(os.environ.get("ITERLEAF_TPM_BUDGET", 7000))  # 분당 토큰 한도(8,000)보다 낮게: 최근 60초 입력+출력 예상이 넘으면 기다린다
OUT_GUESS = 1500  # 요청 하나의 출력(추론 포함) 예상
_window: list[tuple[float, int]] = []


def pace(est: int) -> float:
    """무료 등급 분당 토큰 한도를 넘지 않게 기다린 시간(초)을 돌려준다. 재시도 대신 미리 기다린다"""
    waited = 0.0
    while True:
        now = time.time()
        _window[:] = [(t, n) for t, n in _window if now - t < 60]
        used = sum(n for _, n in _window)
        if not _window or used + est + OUT_GUESS <= TPM_BUDGET:
            _window.append((now, est + OUT_GUESS))
            return waited
        wait = 60 - (now - _window[0][0]) + 0.5
        time.sleep(wait)
        waited += wait


class CallCap(BaseCallbackHandler):
    """실제 LLM 호출 직전에 실행당 상한과 하루 상한을 확인한다. 넘으면 호출하지 않고 멈춘다(재시도 없음)."""
    raise_error = True

    def __init__(self, run: str, count_daily: bool, max_input: int | None = None):
        self.n, self.run, self.daily, self.est = 0, run, count_daily, []
        self.max_input = max_input or MAX_INPUT_TOKENS

    def on_chat_model_start(self, serialized, messages, **kw):
        self.n += 1
        est = estimate_tokens(messages[0] if messages else [])
        self.est.append(est)
        if est > self.max_input:  # 보내 봐야 거부될 요청은 보내지 않는다
            raise RuntimeError(f"input token budget exceeded (~{est} > {self.max_input}); not calling")
        if self.n > MAX_LLM_CALLS:
            raise RuntimeError(f"per-run LLM call cap reached ({MAX_LLM_CALLS})")
        if self.daily:
            if used_today() >= DAILY_CAP:
                raise RuntimeError(f"daily free-quota guard reached ({DAILY_CAP}); not calling")
            if tokens_today() + est + OUT_GUESS > DAILY_TOKEN_CAP:  # 호출 수보다 일일 토큰 한도가 먼저 찬다
                raise RuntimeError(f"daily token guard reached (~{tokens_today()} used, cap {DAILY_TOKEN_CAP}); not calling")
            self.waited = getattr(self, "waited", 0.0) + pace(est)
            runs_dir().mkdir(exist_ok=True)
            with ledger().open("a") as f:
                f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "run": self.run, "calls": 1}) + "\n")


class Progress(BaseCallbackHandler):
    """UI에 보여 줄 진행 단계(LLM 호출 시작, 도구 실행 시작)를 알려 준다. 판단에는 관여하지 않는다."""

    def __init__(self, on_step):
        self.on_step = on_step

    def on_chat_model_start(self, serialized, messages, **kw):
        self.on_step({"type": "llm"})

    def on_tool_start(self, serialized, input_str, **kw):
        self.on_step({"type": "tool", "name": (serialized or {}).get("name") or kw.get("name")})


def make_model(spec: str):
    if spec.startswith("ollama:"):
        from langchain_ollama import ChatOllama
        return ChatOllama(model=spec[7:], num_ctx=int(os.environ.get("ITERLEAF_NUM_CTX", 16384)), temperature=0)
    if spec.startswith("replay:"):  # 시연 녹화용: 기록된 LLM 응답을 재생(새 호출 없음)
        from .mock import ScriptedModel, replay_script
        return ScriptedModel(script=replay_script(spec[7:]))
    if spec.startswith("claude-cli:"):  # 개발·점검용: Claude Code 구독으로 호출(API 요금 없음)
        from .claude_cli import ClaudeCLIChat
        return ClaudeCLIChat(model=spec[11:])
    if spec.startswith("groq:"):  # 한도 오류는 반복하지 않는다(재시도 2회)
        if os.environ.get("ITERLEAF_ALLOW_GROQ") != "1":  # 개발 중 무료 한도 보호: 명시적으로 허용할 때만
            raise RuntimeError("Groq 호출이 막혀 있어요(ITERLEAF_ALLOW_GROQ=1일 때만 호출)")
        from langchain_groq import ChatGroq
        return ChatGroq(model=spec[5:], temperature=0, max_retries=0, reasoning_effort=os.environ.get("ITERLEAF_REASONING", "low"))
    return spec


def parse(d: str) -> dict:
    if d.startswith("revise:"):
        return {"type": "reject", "message": "수정 요청: " + d[7:]}
    if d in ("hold", "later"):
        return {"type": "reject", "message": "보류: 사용자가 나중에 보기로 했습니다. 아무것도 적용하지 말고 이유만 정리해 끝내세요."}
    return {"type": "approve"}


def ask(args: dict, draft: dict, diff: list[str]) -> str:
    print("\n=== 알림 ===\n" + args["summary"], "\n\n포기하는 시간:", [f"{c['title']} {c['minutes']}분" for c in draft["cuts"]] or "없음",
          "\n변경점:\n  " + "\n  ".join(diff), "\n근거:", draft["evidence"])
    a = input("[변경 내용 확인은 위 내용] 승인(a) / 수정 요청(r 내용) / 나중에(l) > ").strip()
    return "approve" if a.startswith("a") else "later" if a.startswith("l") else "revise:" + a[1:].strip()


def fill(rec: dict, msgs: list) -> None:
    rec["tool_calls"] = [{"name": c["name"], "args": c["args"]} for m in msgs if isinstance(m, AIMessage) for c in m.tool_calls]
    u = [m.usage_metadata for m in msgs if isinstance(m, AIMessage) and m.usage_metadata]
    rec["usage"] = {"llm_calls": sum(isinstance(m, AIMessage) for m in msgs),
                    "input_tokens": sum(x.get("input_tokens", 0) for x in u), "output_tokens": sum(x.get("output_tokens", 0) for x in u),
                    "total_tokens": sum(x.get("total_tokens", 0) for x in u)}
    rec["trace"] = [{"role": m.type, "name": getattr(m, "name", None), "content": m.content,
                     "tool_calls": getattr(m, "tool_calls", None) or None,
                     "finish_reason": (getattr(m, "response_metadata", {}) or {}).get("finish_reason"),
                     "usage": getattr(m, "usage_metadata", None)} for m in msgs]
    cost = [(getattr(m, "response_metadata", {}) or {}).get("cost_usd") for m in msgs if isinstance(m, AIMessage)]
    if any(cost):  # Claude CLI: 구독 사용량을 달러로 환산한 값(별도 청구 아님)
        rec["usage"]["cost_usd_equivalent"] = round(sum(c or 0 for c in cost), 4)
    if msgs:
        rec["final_message"] = str(msgs[-1].content)


def _tool_ok(msgs: list, name: str, marker: str) -> bool:
    return any(isinstance(m, ToolMessage) and m.name == name and marker in str(m.content) for m in msgs)


def run_event(event_id: str, decisions: list[str], model, interactive: bool = False, model_name: str = "", decider=None, on_step=None) -> dict:
    """decider(proposal) -> 'approve' | 'later' | 'revise:<요청>' : 승인 대기를 웹 UI 같은 외부에서 받을 때 쓴다."""
    s, ev = T.load(), E.get(event_id)
    # 함께 생긴 일 중 하나라도 새것이면 판단한다(주 사건이 중복이라고 묶인 새 사건까지 묻히지 않게)
    act, reason = E.gate(s, ev)
    if not act:
        fresh = next((r for r in ev.get("related", []) if E.gate(s, r)[0]), None)
        if fresh:
            act, reason = True, f"함께 생긴 새 일: {fresh['text']}"
    provider = model_name.split(":")[0] if model_name else "none"
    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "event": ev, "model": model_name, "provider": provider,
           "purpose": "dev" if provider in ("claude-cli", "mock", "replay") else "final",  # 개발용: 구독 CLI·대본 모델. 정식 API·로컬 모델·LLM 없는 침묵은 제출용
           "profile": s["profile"],
           "gate": {"act": act, "reason": reason}, "tool_calls": [], "decisions": [], "evidence": [], "diff": [],
           "applied": False, "final_response_ok": True, "reads": [],
           "usage": {"llm_calls": 0, "input_tokens": 0, "output_tokens": 0, "total_tokens": 0}}
    if not act:
        rec["outcome"] = "silent"
    else:
        from .agent import build_agent, run_input, skills_used, system_prompt
        rec["system_prompt_sha"] = hashlib.sha1(system_prompt().encode()).hexdigest()[:8]  # 실제로 쓴 지침
        T.clear_reads()
        agent = build_agent(model)
        revise = {"pinned_skills": ["revision-request"]}  # 수정 요청으로 재개할 때만 그 절차 Skill을 넣는다
        cap = CallCap(event_id, count_daily=model_name.startswith("groq:"), max_input=MAX_INPUT_BY_PROVIDER.get(model_name.split(":")[0], 12000))  # Groq 외 제공자는 분당 8,000 제한이 없다
        cfg = {"configurable": {"thread_id": f"{event_id}-{time.time()}"}, "callbacks": [cap] + ([Progress(on_step)] if on_step else []), "recursion_limit": 60}
        msgs: list = []
        try:
            result = agent.invoke(run_input(s, ev, E.prompt(s, ev)), cfg)
            todo = list(decisions)
            while True:
                if not result.get("__interrupt__"):
                    # 모델이 검증을 통과한 제안(draft)을 만들고 승인 요청 없이 멈췄다: 코드가 승인 단계로 넘긴다(기록에 표시)
                    dpath = T.data_dir() / "draft.json"
                    asked = not rec["decisions"] or rec["decisions"][-1].startswith("revise:")  # 이미 '나중에'·승인한 제안은 다시 띄우지 않는다
                    if not asked or not dpath.exists() or _tool_ok(result["messages"], "apply_plan", '"applied": true'):
                        break
                    draft = json.loads(dpath.read_text())
                    st = T.load()
                    diff = T.diff_plans(st["plan"], draft["plan"])
                    note = draft.get("rationale") or ""
                    brief = "\n".join(f"- {o}" for o in draft.get("observations", []))
                    prop = {"kind": draft.get("kind", "plan"), "summary": note, "brief": brief, "evidence": draft["evidence"], "diff": diff,
                            "evidence_labels": [{"ref": r, "label": T.ref_label(st, r, T.read_state()["refs"])} for r in draft["evidence"]],
                            "personal_reads": [{"ref": r, "label": T.ref_label(st, r)} for r in T.read_state()["refs"] if r.startswith(("trait:", "memory:", "profile"))],
                            "observations": draft.get("observations", []), "personalization": draft.get("personalization", ""), "review": draft.get("review", []), "test": draft.get("test"),
                            "cuts": draft["cuts"], "priorities": draft.get("priorities"), "subject_id": draft.get("subject_id"), "plan_before": st["plan"], "plan_after": draft["plan"],
                            "protected": draft.get("protected", []), "unplaced": draft.get("unplaced", []), "tradeoffs": draft.get("tradeoffs", []), "why_now": draft.get("why_now")}
                    rec.update(why_now=draft.get("why_now"), tradeoffs=draft.get("tradeoffs", []))
                    rec.update(evidence=draft["evidence"], diff=diff, cuts=draft["cuts"], priorities=draft.get("priorities"), summary=note, brief=brief, finalized_by="code")
                    d = todo.pop(0) if todo else (decider(prop) if decider else "hold")
                    rec["decisions"].append(d)
                    if d == "approve":
                        T.apply_plan.invoke({"summary": note, "exam_brief_md": brief})  # 사용자가 승인했다: LLM 호출 없이 반영
                        result = {"messages": result["messages"] + [ToolMessage(content='{"applied": true}', name="apply_plan", tool_call_id="code-finalize")]}
                        break
                    if d.startswith("revise:"):
                        (T.data_dir() / "draft.json").unlink(missing_ok=True)
                        with T._LOCK:
                            rs0 = T.read_state(); rs0["invalid"] = 0; T._write_reads(rs0)
                        result = agent.invoke({"messages": [{"role": "user", "content": "수정 요청: " + d[7:]}], **revise}, cfg)
                        continue
                    break  # 나중에
                args = result["__interrupt__"][0].value["action_requests"][0]["args"]
                dpath = T.data_dir() / "draft.json"
                draft = json.loads(dpath.read_text()) if dpath.exists() else {"plan": [], "evidence": [], "cuts": []}
                diff = T.diff_plans(T.load()["plan"], draft["plan"])
                rec.update(why_now=draft.get("why_now"), tradeoffs=draft.get("tradeoffs", []))
                rec.update(evidence=draft["evidence"], diff=diff, cuts=draft["cuts"], priorities=draft.get("priorities"),
                           summary=args["summary"], brief=args["exam_brief_md"])
                st = T.load()
                prop = {"kind": draft.get("kind", "plan"), "summary": args["summary"], "brief": args["exam_brief_md"], "evidence": draft["evidence"], "diff": diff,
                        "evidence_labels": [{"ref": r, "label": T.ref_label(st, r, T.read_state()["refs"])} for r in draft["evidence"]],
                        "observations": draft.get("observations", []), "personalization": draft.get("personalization", ""), "review": draft.get("review", []), "test": draft.get("test"),
                        "personal_reads": [{"ref": r, "label": T.ref_label(st, r)} for r in T.read_state()["refs"] if r.startswith(("trait:", "memory:", "profile"))],
                        "cuts": draft["cuts"], "priorities": draft.get("priorities"), "subject_id": draft.get("subject_id"),
                        "protected": draft.get("protected", []), "unplaced": draft.get("unplaced", []), "tradeoffs": draft.get("tradeoffs", []), "why_now": draft.get("why_now"),
                        "plan_before": st["plan"], "plan_after": draft["plan"]}
                d = todo.pop(0) if todo else (decider(prop) if decider else ask(args, draft, diff) if interactive else "hold")
                rec["decisions"].append(d)
                if d.startswith("revise:"):  # 수정 요청 뒤에는 재제출 상한을 새로 센다
                    with T._LOCK:
                        rs0 = T.read_state(); rs0["invalid"] = 0; T._write_reads(rs0)
                elif d != "approve":
                    break  # 나중에: 재개하지 않는다. 거절 뒤 모델이 마무리 글만 쓰는 호출 1회를 아낀다(반영된 것은 없다)
                result = agent.invoke(Command(resume={"decisions": [parse(d)]}, update=revise if d.startswith("revise:") else None), cfg)
            msgs = result["messages"]
        except Exception as ex:  # 실패도 기록으로 남긴다(원인 분석용). 적용 여부는 도구 결과로 따로 판정한다.
            rec["error"] = scrub(f"{type(ex).__name__}: {ex}")
            rec["final_response_ok"] = False
            msgs = agent.get_state(cfg).values.get("messages", [])
        rs = T.read_state()
        rec["reads"], rec["invalid_submits"] = rs["refs"], rs["invalid"]
        rec["skills_used"] = skills_used(msgs)
        rec["applied"] = _tool_ok(msgs, "apply_plan", '"applied": true')
        if rec["applied"]:
            rec["outcome"] = "applied"
        elif rec["decisions"]:  # 사용자 결정이 먼저다(보류 뒤 모델이 침묵 도구를 불러도 '나중에'로 남긴다)
            rec["outcome"] = "held" if not rec["decisions"][-1].startswith("revise") else "rejected"
        elif _tool_ok(msgs, "decide_no_action", '"silent": true'):
            rec["outcome"] = "silent_agent"
        elif "error" in rec:
            rec["outcome"] = "error"
        elif rs["invalid"] >= T.MAX_INVALID:
            rec["outcome"] = "failed_validation"
        else:
            rec["outcome"] = "no_action"
        fill(rec, msgs)
        rec["usage"]["est_input_tokens"] = cap.est  # 요청마다 보낸 입력의 추정 토큰(o200k)
        if cap.daily and rec["usage"]["total_tokens"]:  # 실제 토큰을 실행별로 원장에 누적한다(호출 수는 이미 요청마다 기록)
            runs_dir().mkdir(exist_ok=True)
            with ledger().open("a") as f:
                f.write(json.dumps({"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "run": event_id, "calls": 0, "tokens": rec["usage"]["total_tokens"]}) + "\n")
        if rec["outcome"] != "error":
            s = T.load()
            for e in [ev, *ev.get("related", [])]:  # 함께 판단한 사건도 같은 결과로 표시한다
                E.mark(s, e, rec["outcome"])
            if rec["applied"] and s["undo_stack"]:  # 복습 제안은 일정을 바꾸지 않아 되돌릴 일정이 없다
                s["undo_stack"][-1]["event"] = event_id
            T.save(s)
    d = runs_dir() / ("dev" if rec["purpose"] == "dev" else "")  # claude-cli·mock 기록은 runs/dev/ 에 따로 둔다
    d.mkdir(parents=True, exist_ok=True)
    n = len(list(d.glob("*.json"))) + 1
    while list(d.glob(f"{n:03d}-*.json")):  # 지워진 번호가 있어도 기존 기록을 덮어쓰지 않는다
        n += 1
    name = f"{n:03d}-{event_id}-{rec['outcome']}.json"
    rec["data_dir"] = T.data_dir().name  # 같은 데이터(실제·시연·평가)의 기록만 지난 반응으로 쓴다
    rec["record_file"] = str((d / name).relative_to(runs_dir()))
    (d / name).write_text(json.dumps(rec, ensure_ascii=False, indent=1))
    return rec


def main():
    load_dotenv()
    p = argparse.ArgumentParser()
    p.add_argument("cmd", choices=["reset", "event", "undo"])
    p.add_argument("event_id", nargs="?")
    p.add_argument("--relaxed", action="store_true", help="reset 전용: 시간 부족이 없는 상태(침묵 판단 시험용, e7·e8)")
    p.add_argument("--decisions", default="", help="쉼표로 구분: approve,later,revise:텍스트 (비우면 터미널에서 물음)")
    p.add_argument("--model", default=os.environ.get("ITERLEAF_MODEL"), help="예: groq:openai/gpt-oss-120b")
    p.add_argument("--mock", action="store_true")
    p.add_argument("--max-hours", type=float)
    p.add_argument("--goal")
    p.add_argument("--habits", help="세미콜론으로 구분")
    a = p.parse_args()
    if a.cmd == "reset":
        T.reset()
        if a.relaxed:
            s = T.load(); s["available_hours"] = {}; T.save(s)
        print("상태를 샘플로 되돌렸습니다." + (" (시간 부족 없음)" if a.relaxed else "")); return
    if a.cmd == "undo":
        print("되돌린 이벤트:", T.undo() or "없음"); return
    s = T.load()
    if a.max_hours: s["profile"]["max_daily_hours"] = a.max_hours
    if a.goal: s["profile"]["goal"] = a.goal
    if a.habits is not None: s["profile"]["habits"] = [h for h in a.habits.split(";") if h]
    T.save(s)
    if a.mock:
        from .mock import ScriptedModel, script_for
        model, name = ScriptedModel(script=script_for(E.get(a.event_id))), "mock"
    elif a.model:
        model, name = make_model(a.model), a.model
    else:
        sys.exit("--model 또는 ITERLEAF_MODEL이 필요합니다(또는 --mock).")
    rec = run_event(a.event_id, [d for d in a.decisions.split(",") if d], model, interactive=sys.stdin.isatty(), model_name=name)
    print(f"[{rec['event']['id']}] {rec['outcome']} - {rec['gate']['reason']} | applied={rec['applied']} final_ok={rec['final_response_ok']} | tokens {rec['usage']['total_tokens']}"
          + (f" | {rec['error']}" if 'error' in rec else ''))


if __name__ == "__main__":
    main()
