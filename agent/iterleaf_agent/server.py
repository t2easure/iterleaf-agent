"""Iterleaf 앱 옆에서 도는 Agent API(표준 라이브러리만). 127.0.0.1에만 열리며 한 번에 하나의 Agent 실행만 허용한다.
앱은 이벤트와 함께 지금 상태(스냅샷)를 보내고, 제안을 받아 사용자가 승인하면 앱이 자기 일정에 반영한다."""
import argparse, json, os, shutil, threading, time, uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from . import events as E, run as R, tools as T

MAX_REVISIONS = 2
WAIT_SECONDS = 1800  # 사용자가 답하지 않으면 '나중에'로 처리
MAX_BODY = 2_000_000
KINDS = {"exam_shortage", "material", "chatter", "weak_concept", "exam_eve", "pace", "understanding_gap"}
SCOPES = {"exam", "subject", "always"}  # 기억 범위: 이번 시험만 / 이 과목 / 항상
LABEL = {"stale": "상태가 바뀌어 다시 확인", "applied": "적용", "held": "나중에", "rejected": "수정 요청 후 종료", "reverted": "되돌림", "superseded": "다른 일정으로 바뀜", "silent_agent": "알리지 않음"}
RUNS: dict[str, "Run"] = {}
LOCK = threading.Lock()


class Run:
    def __init__(self, event_id: str, model: str):
        self.id, self.event_id, self.model = uuid.uuid4().hex[:8], event_id, model
        self.status, self.steps, self.proposal, self.result, self.error = "running", [], None, None, None
        self.revisions, self.decision, self.evt = 0, None, threading.Event()
        self.record_file: str | None = None

    def decide(self, prop: dict) -> str:
        self.proposal, self.status, self.decision = prop, "awaiting", None
        self.evt.clear()
        got = self.evt.wait(WAIT_SECONDS)
        self.proposal, self.status = None, "running"
        return self.decision if got and self.decision else "later"

    def view(self) -> dict:
        return {"id": self.id, "event_id": self.event_id, "model": self.model, "status": self.status, "steps": self.steps[-40:],
                "proposal": self.proposal, "result": self.result, "error": self.error, "revisions": self.revisions, "max_revisions": MAX_REVISIONS}


def model_options() -> list[dict]:
    opts = [{"id": "mock", "label": "대본 모델 (배선 점검용, API 없음)"}]
    key, ok = bool(os.environ.get("GROQ_API_KEY")), os.environ.get("ITERLEAF_ALLOW_GROQ") == "1"
    # 키·허용이 없어도 목록에 보여 켜는 방법을 알린다(막힘 표시가 있으면 화면에서 고를 수 없다)
    why = "" if key and ok else " · 호출 막힘(agent/.env에 GROQ_API_KEY 필요)" if not key else " · 호출 막힘(ITERLEAF_ALLOW_GROQ=1로 실행)"
    opts.insert(0 if key and ok else len(opts), {"id": "groq:openai/gpt-oss-120b", "label": "Groq gpt-oss-120b (무료 등급)" + why})
    # 모델 교체형: 정식 API 키가 있으면 그 모델을, ITERLEAF_EXTRA_MODEL="provider:model"이면 그 모델을 목록 맨 앞에 둔다
    if os.environ.get("ANTHROPIC_API_KEY"):
        opts.insert(0, {"id": "anthropic:claude-haiku-5-5", "label": "Claude Haiku API (ANTHROPIC_API_KEY)"})
    if os.environ.get("ITERLEAF_EXTRA_MODEL"):
        opts.insert(0, {"id": os.environ["ITERLEAF_EXTRA_MODEL"], "label": os.environ["ITERLEAF_EXTRA_MODEL"]})
    if shutil.which("claude") and os.environ.get("ITERLEAF_ALLOW_CLAUDE_CLI") == "1":  # 개인 개발용: 명시적으로 켤 때만
        opts.append({"id": "claude-cli:haiku", "label": "Claude CLI haiku (개발용)"})
    return opts


def active() -> "Run | None":
    return next((r for r in RUNS.values() if r.status in ("running", "awaiting")), None)


def profile_path():
    return T.data_dir() / "profile.json"


def load_profile() -> dict:
    p = profile_path()
    base = json.loads(p.read_text()) if p.exists() else {"goal": "", "habits": []}
    return {**base, "max_daily_hours": 24}  # 하루 공부 가능 시간은 앱 설정(스냅샷의 available_hours)을 따른다


def set_profile(body: dict) -> None:
    goal, habits = body.get("goal", ""), body.get("habits", [])
    if not isinstance(goal, str) or len(goal) > 200:
        raise ValueError("목표는 200자 이하로 적어 주세요")
    if not isinstance(habits, list) or len(habits) > 5 or any(not isinstance(h, str) or len(h) > 80 for h in habits):
        raise ValueError("습관은 최대 5개, 각 80자 이하")
    T.data_dir().mkdir(parents=True, exist_ok=True)
    profile_path().write_text(json.dumps({"goal": goal.strip(), "habits": [h.strip() for h in habits if h.strip()]}, ensure_ascii=False))


def memory() -> list[dict]:
    p = T.data_dir() / "memory.json"
    return json.loads(p.read_text()) if p.exists() else []


def save_memory(items: list[dict]) -> None:
    T.data_dir().mkdir(parents=True, exist_ok=True)
    (T.data_dir() / "memory.json").write_text(json.dumps(items[-30:], ensure_ascii=False))


def past_feedback() -> list[dict]:
    """지난 Agent 제안과 사용자 반응(과목별): 다음 판단에 참고한다. 같은 데이터 폴더의 제출용(실제 모델·사용자) 기록만 쓴다"""
    out = []
    for r in records():
        if r["outcome"] in LABEL and r.get("subjectId") and r["purpose"] == "final" and r.get("data_dir") == T.data_dir().name:
            out.append({"subjectId": r["subjectId"], "date": r["ts"][:10], "situation": r.get("text") or r["event"], "response": LABEL[r["outcome"]],
                        **({"user_request": r["revise"]} if r.get("revise") else {})})
    return out[:12]


def check_event(e) -> None:
    if not isinstance(e, dict) or e.get("kind") not in KINDS or not isinstance(e.get("id"), str) or not isinstance(e.get("text"), str):
        raise ValueError("이벤트 형식이 아니에요")


def install(event: dict, snap: dict) -> None:
    """앱이 보낸 스냅샷을 이번 실행의 상태로 쓴다. 처리한 이벤트 기록(중복 침묵용)은 이전 상태에서 이어받는다."""
    if not isinstance(snap, dict) or not all(isinstance(snap.get(k), list) for k in ("subjects", "tasks", "plan")):
        raise ValueError("스냅샷 형식이 아니에요")
    check_event(event)
    for r in event.get("related", []):
        check_event(r)
    d = T.data_dir()
    d.mkdir(parents=True, exist_ok=True)
    old = T.load() if (d / "state.json").exists() else {}
    s = {"default_hours": 0, "available_hours": {}, "study_log": [], "wrong_answers": [], "materials": [], **snap,
         "events": old.get("events", {}), "undo_stack": [], "profile": load_profile(), "memory": memory(), "past": past_feedback(),
         "event_kind": event["kind"], "event_material": event.get("material_id")}
    T.save(s)
    (d / "draft.json").unlink(missing_ok=True)
    evs = json.loads((d / "events.json").read_text()) if (d / "events.json").exists() else []
    evs = [e for e in evs if e["id"] != event["id"]] + [{k: event[k] for k in ("id", "kind", "text", "subjectId", "material_id", "key", "related") if k in event}]
    (d / "events.json").write_text(json.dumps(evs[-200:], ensure_ascii=False))


def worker(run: Run) -> None:
    try:
        if run.model == "mock":
            from .mock import ScriptedModel, script_for
            model = ScriptedModel(script=script_for(E.get(run.event_id)))
        else:
            model = R.make_model(run.model)
        rec = R.run_event(run.event_id, [], model, model_name=run.model, decider=run.decide, on_step=run.steps.append)
        run.record_file = rec.get("record_file")
        keys = ("outcome", "applied", "final_response_ok", "gate", "usage", "provider", "purpose", "summary", "cuts", "diff", "evidence", "error", "final_message")
        run.result = {k: rec.get(k) for k in keys}
        run.result["silence"] = next((c["args"] for c in rec["tool_calls"] if c["name"] == "decide_no_action"), None)
        run.status = "done"
    except Exception as ex:  # 서버가 죽지 않게 하고 원인은 화면에 보여 준다
        run.error, run.status = R.scrub(f"{type(ex).__name__}: {ex}"), "error"


def proposal_kind(names: list) -> str:
    """기록에 남은 도구 호출로 제안 종류를 알린다(화면 문구용)"""
    return "test" if "propose_test" in names else "review" if "propose_review" in names else "plan"


def records() -> list[dict]:
    d = R.runs_dir()
    out = []
    for f in [*d.glob("*.json"), *(d / "dev").glob("*.json")]:
        r = json.loads(f.read_text())
        out.append({"file": str(f.relative_to(d)), "ts": r["ts"], "event": r["event"]["id"], "text": r["event"].get("text"), "outcome": r["outcome"],
                    "subjectId": r["event"].get("subjectId"), "kind": r["event"].get("kind"), "summary": r.get("summary"),
                    "proposal": proposal_kind([c["name"] for c in r.get("tool_calls", [])]), "data_dir": r.get("data_dir"),
                    "revise": next((x[7:] for x in r.get("decisions", []) if x.startswith("revise:")), None),
                    "provider": r.get("provider", "groq"), "purpose": "dev" if f.parent.name == "dev" else r.get("purpose", "v1"),  # purpose 없는 기록 = 옛 구조(v1)
                    "tokens": r["usage"]["total_tokens"],
                    "gate": r["gate"]["reason"], "model": r["model"], "app_applied": r.get("app_applied"),
                    **({"brief": r.get("brief")} if r["outcome"] == "applied" and r.get("brief") and r.get("app_applied") is not False else {})})
    return sorted(out, key=lambda r: r["ts"], reverse=True)[:50]


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code: int, obj) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_BODY:
            raise ValueError("요청이 너무 커요")
        return json.loads(self.rfile.read(n) or b"{}") if n else {}

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        try:
            if u.path == "/api/config":
                run = active()
                today = time.strftime("%Y-%m-%d")
                quiet = sum(1 for r in records() if r["ts"].startswith(today) and r["outcome"] in ("silent", "silent_agent"))
                return self.send(200, {"models": model_options(), "profile": load_profile(), "active_run": run.id if run else None, "silent_today": quiet})
            if u.path.startswith("/api/runs/"):
                run = RUNS.get(u.path.rsplit("/", 1)[1])
                return self.send(200, run.view()) if run else self.send(404, {"error": "없는 실행"})
            if u.path == "/api/evidence":
                r = T.resolve_ref(T.load(), q.get("ref", [""])[0]) if (T.data_dir() / "state.json").exists() else None
                return self.send(200, r) if r else self.send(404, {"error": "근거를 찾을 수 없음"})
            if u.path == "/api/memory":
                return self.send(200, {"memory": memory()})
            if u.path == "/api/records":
                return self.send(200, {"records": records(), "groq_calls_24h": R.used_today(), "daily_cap": R.DAILY_CAP})
            if u.path == "/api/record":
                f = (R.runs_dir() / q.get("file", [""])[0]).resolve()
                if f.suffix != ".json" or f.parent not in (R.runs_dir().resolve(), (R.runs_dir() / "dev").resolve()) or not f.exists():
                    return self.send(404, {"error": "없는 기록"})
                return self.send(200, json.loads(f.read_text()))
            self.send(404, {"error": "not found"})
        except Exception as ex:
            self.send(500, {"error": R.scrub(str(ex))})

    def do_POST(self):
        parts = urlparse(self.path).path.strip("/").split("/")
        # 다른 사이트의 페이지가 브라우저로 보낸 단순 요청(text/plain 등)은 받지 않는다. JSON 요청은 브라우저가 사전 확인을 거치는데 이 서버는 응답하지 않는다
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self.send(415, {"error": "application/json 요청만 받아요"})
        try:
            b = self.body()
            with LOCK:
                if parts == ["api", "events"]:
                    if active():
                        return self.send(409, {"error": "다른 Agent 실행이 진행 중입니다"})
                    if b.get("model") not in {m["id"] for m in model_options()}:
                        return self.send(400, {"error": "사용할 수 없는 모델"})
                    install(b.get("event"), b.get("snapshot"))
                    run = Run(b["event"]["id"], b["model"])
                    RUNS[run.id] = run
                    threading.Thread(target=worker, args=(run,), daemon=True).start()
                    return self.send(200, {"run_id": run.id})
                if parts[:2] == ["api", "runs"] and parts[3:] == ["decision"]:
                    run = RUNS.get(parts[2])
                    if not run or run.status != "awaiting":
                        return self.send(409, {"error": "승인을 기다리는 제안이 없습니다"})
                    d, text = b.get("decision"), (b.get("text") or "").strip()
                    if d == "revise":
                        if not text or len(text) > 300:
                            return self.send(400, {"error": "수정 요청 내용을 1~300자로 적어 주세요"})
                        if run.revisions >= MAX_REVISIONS:
                            return self.send(400, {"error": f"수정 요청은 {MAX_REVISIONS}번까지 가능합니다"})
                        run.revisions += 1
                        run.decision = "revise:" + text
                        if (T.data_dir() / "state.json").exists():  # 수정 요청과 함께 저장한 기억(보호 항목)을 이번 수정안에도 반영한다
                            s = T.load(); s["memory"] = memory(); T.save(s)
                    elif d in ("approve", "later"):
                        run.decision = d
                    else:
                        return self.send(400, {"error": "알 수 없는 결정"})
                    run.evt.set()
                    return self.send(200, {"ok": True})
                if parts[:2] == ["api", "runs"] and parts[3:] == ["confirm"]:  # 앱이 실제로 반영한 결과를 기록에 붙인다
                    run = RUNS.get(parts[2])
                    if not run or not run.record_file:
                        return self.send(409, {"error": "확인할 실행 기록이 없어요"})
                    f = R.runs_dir() / run.record_file
                    rec = json.loads(f.read_text())
                    rec["app_applied"] = bool(b.get("ok"))
                    rec["app_result"] = b.get("result") if isinstance(b.get("result"), dict) else {}
                    f.write_text(json.dumps(rec, ensure_ascii=False, indent=1))
                    return self.send(200, {"ok": True})
                if parts == ["api", "memory", "reset"]:  # 데모를 처음부터: 처리한 이벤트 기록을 비운다(실행 기록은 남긴다)
                    if active():
                        return self.send(409, {"error": "Agent 실행이 끝난 뒤에 해 주세요"})
                    for f in ("state.json", "events.json", "draft.json"):
                        (T.data_dir() / f).unlink(missing_ok=True)
                    return self.send(200, {"ok": True})
                if parts == ["api", "forget"]:  # 앱에서 Agent 제안을 되돌렸다: 처리 기록을 풀고 되돌림을 기록한다
                    eid = b.get("event_id")
                    if not isinstance(eid, str) or not (T.data_dir() / "state.json").exists():
                        return self.send(400, {"error": "event_id가 필요해요"})
                    s = T.load()
                    evs = json.loads((T.data_dir() / "events.json").read_text()) if (T.data_dir() / "events.json").exists() else []
                    ids = {eid} | {r["id"] for e in evs if e["id"] == eid for r in e.get("related", [])}  # 함께 판단한 사건도 함께 푼다
                    gone = {k: v for k, v in s["events"].items() if v["event"] in ids}
                    s["events"] = {k: v for k, v in s["events"].items() if v["event"] not in ids}
                    T.save(s)
                    model = b.get("model") if isinstance(b.get("model"), str) else ""
                    provider = model.split(":")[0] if model else "none"
                    purpose = "final" if provider in ("groq", "none") else "dev"  # 적용했던 실행과 같은 곳에 남긴다
                    rec = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S"), "event": {"id": eid, "text": b.get("text", ""), "subjectId": b.get("subjectId")}, "model": model, "provider": provider,
                           "purpose": purpose, "outcome": b.get("reason") if b.get("reason") in ("reverted", "superseded", "apply_failed", "stale") else "reverted", "applied": False, "final_response_ok": True, "gate": {"act": False, "reason": {"superseded": "다른 일정으로 바뀜", "apply_failed": "앱 반영 실패", "stale": "제안 뒤 상태가 바뀌어 다시 확인"}.get(b.get("reason"), "사용자가 앱에서 되돌림")},
                           "tool_calls": [], "reads": [], "evidence": [], "usage": {"llm_calls": 0, "input_tokens": 0, "output_tokens": 0, "total_tokens": 0}, "released": list(gone)}
                    d = R.runs_dir() / ("dev" if purpose == "dev" else "")
                    d.mkdir(parents=True, exist_ok=True)
                    n = len(list(d.glob("*.json"))) + 1
                    while list(d.glob(f"{n:03d}-*.json")):
                        n += 1
                    rec["data_dir"] = T.data_dir().name
                    (d / f"{n:03d}-{eid}-{rec['outcome']}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=1))
                    return self.send(200, {"ok": True, "released": len(gone)})
                if parts == ["api", "memory"]:  # 사용자가 기억하라고 고른 요청만 저장한다(범위 포함)
                    text, scope = (b.get("text") or "").strip(), b.get("scope")
                    if not text or len(text) > 200 or scope not in SCOPES:
                        return self.send(400, {"error": "기억할 내용(200자 이하)과 범위가 필요해요"})
                    protect = [x for x in (b.get("protect") or []) if isinstance(x, str) and len(x) <= 80][:10]  # 사용자가 직접 고른 '줄이지 않을 항목'
                    item = {"id": uuid.uuid4().hex[:8], "text": text, "scope": scope, "subjectId": b.get("subjectId"), "examDate": b.get("examDate"),
                            "at": time.strftime("%Y-%m-%d"), "source": b.get("source", "수정 요청"), **({"protect": protect} if protect else {})}
                    save_memory(memory() + [item])
                    return self.send(200, {"ok": True, "item": item})
                if parts == ["api", "memory", "delete"]:
                    save_memory([m for m in memory() if m["id"] != b.get("id")])
                    return self.send(200, {"ok": True})
                if parts == ["api", "profile"]:
                    set_profile(b)
                    return self.send(200, {"ok": True, "profile": load_profile()})
            self.send(404, {"error": "not found"})
        except (ValueError, KeyError, StopIteration, json.JSONDecodeError) as ex:
            self.send(400, {"error": R.scrub(str(ex)) or "잘못된 요청"})
        except Exception as ex:
            self.send(500, {"error": R.scrub(f"{type(ex).__name__}: {ex}")})


def make_server(port: int) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    R.load_dotenv()
    os.environ.setdefault("ITERLEAF_DATA", str(T.ROOT / "data" / "live"))  # 앱 연동 상태는 예시 데이터와 따로 둔다
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8765)
    a = p.parse_args()
    print(f"Iterleaf Agent API: http://127.0.0.1:{a.port}  (모델: {[m['id'] for m in model_options()]})")
    make_server(a.port).serve_forever()
