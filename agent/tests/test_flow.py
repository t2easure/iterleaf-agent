import json, time
import pytest
from iterleaf_agent import events as E, run as R, tools as T
from iterleaf_agent.agent import build_agent
from iterleaf_agent.mock import ScriptedModel, script_for
from iterleaf_agent.run import run_event


def go(eid, decisions, model_name="mock"):
    return run_event(eid, decisions, ScriptedModel(script=script_for(E.get(eid))), model_name=model_name)


def sub_plan(plan, prefix):
    return [e for e in plan if e["task_id"].startswith(prefix)]


def test_approve_applies_judgment_and_keeps_other_subject():
    before = T.load()["plan"]
    r = go("e1", ["approve"])
    after = T.load()["plan"]
    assert r["outcome"] == "applied" and r["applied"] and r["final_response_ok"]
    assert sub_plan(after, "ec") == sub_plan(before, "ec")  # 다른 과목은 코드가 건드리지 않는다
    assert r["cuts"] == [{"task_id": "la-3", "title": "행렬식 계산 연습", "minutes": 48}]
    assert {"schedule"} | {x for x in r["evidence"]} <= set(r["reads"]) | {"schedule"}


def test_state_unchanged_until_approval():
    s0 = T.load()
    agent = build_agent(ScriptedModel(script=script_for(E.get("e1"))))
    out = agent.invoke({"messages": [{"role": "user", "content": E.prompt(s0, E.get("e1"))}]}, {"configurable": {"thread_id": "t"}})
    assert out["__interrupt__"] and (T.data_dir() / "draft.json").exists()
    assert T.load()["plan"] == s0["plan"] and T.load()["undo_stack"] == []


def test_later_and_revise_leave_state_untouched():
    before = T.load()["plan"]
    assert go("e1", ["later"])["outcome"] == "held" and T.load()["plan"] == before
    T.reset()
    r = go("e1", ["revise:오답 위주로 다시"])
    assert r["outcome"] == "rejected" and not r["applied"] and T.load()["plan"] == before


def test_code_silence_and_agent_silence():
    go("e1", ["approve"])
    for eid in ("e2", "e4", "e5", "e6"):
        assert run_event(eid, [], None)["outcome"] == "silent", eid  # 모델 없이도 LLM을 부르지 않는다
    before = T.load()["plan"]
    r = go("e7", [])
    assert r["outcome"] == "silent_agent" and T.load()["plan"] == before and not r["applied"]
    assert run_event("e7", [], None)["outcome"] == "silent"  # 판단한 뒤에는 같은 건을 다시 묻지 않는다


def test_undo_restores_plan_and_reopens_event():
    before = T.load()["plan"]
    go("e1", ["approve"])
    assert T.undo() == "e1" and T.load()["plan"] == before and E.gate(T.load(), E.get("e1"))[0]


def test_evidence_must_be_read_in_this_run():
    T.clear_reads()
    pr = [{"task_id": t, "level": "medium", "reason": "x"} for t in ("la-1", "la-2", "la-3", "la-4")]
    call = lambda ev: json.loads(T.submit_priorities.invoke({"subject_id": "linalg", "priorities": pr, "rationale": "r", "evidence": ev}))
    out = call(["material:m-la-notice"])  # 아직 읽지 않음
    assert not out["ok"] and any("not read" in e for e in out["errors"])
    T.get_schedule.invoke({}); T.get_materials.invoke({"subject_id": "linalg"})
    out = call(["schedule"])  # 읽은 다른 출처가 있는데 schedule만 인용
    assert not out["ok"] and "stop" in out  # 두 번째 오류 -> 재제출 상한
    assert call(["material:m-la-notice"])["ok"] is True


def test_no_records_does_not_block_and_nothing_is_invented():
    s = T.load()
    s["materials"], s["wrong_answers"], s["study_log"] = [], [], []
    T.save(s); T.clear_reads()
    T.get_schedule.invoke({}); T.get_materials.invoke({"subject_id": "linalg"}); T.get_wrong_answers.invoke({"subject_id": "linalg"})
    pr = [{"task_id": t, "level": "medium", "reason": "기록 없음"} for t in ("la-1", "la-2", "la-3", "la-4")]
    ok = json.loads(T.submit_priorities.invoke({"subject_id": "linalg", "priorities": pr, "rationale": "r", "evidence": ["schedule"]}))
    assert ok["ok"]  # 읽은 근거가 schedule뿐이면 schedule로 충분하다
    bad = json.loads(T.submit_priorities.invoke({"subject_id": "linalg", "priorities": pr, "rationale": "r", "evidence": ["wrong:linalg:0"]}))
    assert not bad["ok"]  # 없는 오답을 근거로 지어낼 수 없다


def test_skip_only_with_shortage():
    T.clear_reads(); T.get_schedule.invoke({}); T.get_materials.invoke({"subject_id": "econ"})
    pr = [{"task_id": "ec-2", "level": "skip", "reason": "x"}, {"task_id": "ec-3", "level": "high", "reason": "x"}, {"task_id": "ec-4", "level": "low", "reason": "x"}]
    out = json.loads(T.submit_priorities.invoke({"subject_id": "econ", "priorities": pr, "rationale": "r", "evidence": ["material:m-ec-notice"]}))
    assert not out["ok"] and any("shortage" in e for e in out["errors"])


def test_per_run_llm_cap_separates_applied_from_final_response(monkeypatch):
    monkeypatch.setattr(R, "MAX_LLM_CALLS", 3)  # 읽기, 제출, 적용까지만 허용 -> 마무리 응답에서 상한 초과
    r = go("e1", ["approve"])
    assert r["applied"] and r["outcome"] == "applied" and r["final_response_ok"] is False and "cap" in r["error"]
    assert T.load()["undo_stack"][-1]["event"] == "e1"


def test_daily_guard_blocks_and_counts(monkeypatch):
    now = time.strftime("%Y-%m-%dT%H:%M:%S")
    R.runs_dir().mkdir(exist_ok=True)
    R.ledger().write_text(json.dumps({"ts": now, "calls": 90}) + "\n")
    with pytest.raises(RuntimeError, match="daily"):
        R.CallCap("e1", True).on_chat_model_start({}, [])
    R.ledger().write_text("")
    R.CallCap("e1", True).on_chat_model_start({}, [])
    assert R.used_today() == 1


def test_profile_reaches_prompt_and_levels_change_the_plan():
    s = T.load()
    s["profile"]["habits"] = ["계산 실수가 잦음"]
    assert "계산 실수가 잦음" in E.prompt(s, E.get("e1"))
    calc_first = T.allocate(s, "linalg", {"la-1": "high", "la-2": "high", "la-3": "high", "la-4": "low"})[1]
    weight_first = T.allocate(s, "linalg", {"la-1": "high", "la-2": "high", "la-3": "low", "la-4": "medium"})[1]
    assert calc_first != weight_first and "la-4" in calc_first and "la-3" in weight_first  # 같은 상태, 다른 판단 -> 다른 포기


def test_parallel_read_tools_do_not_corrupt_reads():
    from concurrent.futures import ThreadPoolExecutor
    T.clear_reads()
    calls = [lambda: T.get_schedule.invoke({}), lambda: T.get_materials.invoke({"subject_id": "linalg"}),
             lambda: T.get_wrong_answers.invoke({"subject_id": "linalg"}), lambda: T.get_study_log.invoke({"subject_id": "linalg"})] * 25
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(lambda f: f(), calls))
    refs = T.read_state()["refs"]
    assert "schedule" in refs and "material:m-la-notice" in refs and "wrong:linalg:0" in refs and "log:2026-12-18:la-2" in refs


def test_claude_cli_adapter_parses_tool_calls_and_never_passes_api_key(monkeypatch):
    import subprocess
    from langchain_core.messages import HumanMessage, SystemMessage
    from iterleaf_agent.claude_cli import ClaudeCLIChat, render
    seen = {}

    def fake_run(cmd, input, env, **kw):
        seen.update(cmd=cmd, input=input, env=env)
        out = {"structured_output": {"tool_calls": [{"name": "get_schedule", "arguments": {}}], "message": ""},
               "usage": {"input_tokens": 5, "cache_read_input_tokens": 100, "output_tokens": 7}, "total_cost_usd": 0.001, "is_error": False}
        return subprocess.CompletedProcess(cmd, 0, stdout=json.dumps(out), stderr="")
    monkeypatch.setattr("iterleaf_agent.claude_cli.subprocess.run", fake_run)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-should-not-leak")
    m = ClaudeCLIChat(model="haiku").bind_tools(T.READ_TOOLS)
    r = m.invoke([SystemMessage(content="sys"), HumanMessage(content="hi")])
    assert r.tool_calls[0]["name"] == "get_schedule" and r.usage_metadata["input_tokens"] == 105
    assert "ANTHROPIC_API_KEY" not in seen["env"] and "get_wrong_answers" in " ".join(seen["cmd"]) and seen["input"].startswith("[USER]") and "HOST NOTE" in seen["input"]
