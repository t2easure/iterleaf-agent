"""Deep Agents Skills·Memory·Backend 배선 검증. LLM 없이 대본 모델로 본다."""
import json, re
from langchain_core.messages import AIMessage
from iterleaf_agent import agent as A, events as E, tools as T
from iterleaf_agent.mock import ScriptedModel, script_for
from iterleaf_agent.run import run_event


def _mem(s):
    s["memory"] = [{"id": "m1", "text": "행렬식은 줄이지 말 것", "scope": "exam", "subjectId": "linalg", "examDate": "2026-12-24", "protect": ["la-3"]},
                   {"id": "m2", "text": "지난 시험 요청", "scope": "exam", "subjectId": "linalg", "examDate": "2026-10-20"},
                   {"id": "m3", "text": "아침엔 개념", "scope": "always"},
                   {"id": "m4", "text": "경제는 그래프 먼저", "scope": "subject", "subjectId": "econ"}]
    return s


def test_skills_are_valid_and_cover_every_event_kind():
    names = sorted(p.parent.name for p in A.SKILLS_DIR.glob("*/SKILL.md"))
    assert len(names) == 7 and set(T.SKILL_FOR_KIND.values()) <= set(names)
    for n in names:  # Deep Agents는 name·description이 없으면 조용히 건너뛴다
        fm = re.match(r"^---\s*\n(.*?)\n---\s*\n", (A.SKILLS_DIR / n / "SKILL.md").read_text(encoding="utf-8"), re.S).group(1)
        assert f"name: {n}" in fm and re.search(r"^description: .{20,}", fm, re.M), n


def test_memory_follows_app_data_scope_delete_and_condition(monkeypatch):
    s = _mem(T.load())
    md, refs = T.memory_markdown(s, "linalg")
    assert refs == ["profile", "memory:m1", "memory:m3"]  # 이번 시험·항상만. 지난 시험(m2)과 다른 과목(m4)은 빠진다
    assert "행렬식은 줄이지 말 것" in md and "지난 시험 요청" not in md and "경제는 그래프" not in md and "계산 문제에서 실수가 잦음" in md
    assert "Protected tasks, never cut by code" in md  # 보호 항목은 기억에 적히지만 지키는 것은 코드다
    s["memory"] = [m for m in s["memory"] if m["id"] != "m1"]  # 앱에서 지우면 다음 실행의 기억에서 사라진다
    assert "행렬식은 줄이지 말 것" not in T.memory_markdown(s, "linalg")[0]
    monkeypatch.setenv("ITERLEAF_INFO_LEVEL", "A")
    assert T.memory_markdown(s, "linalg") == ("", [])


def test_profile_tool_leaves_long_term_memory_to_memory():
    s = _mem(T.load()); T.save(s); T.clear_reads()
    p = json.loads(T.get_learner_profile.invoke({"subject_id": "linalg"}))
    assert "soft_preferences" not in p and "explicit_requests" not in p and "inferred_traits" in p and "hard_constraints" in p
    assert T.protected_tasks(T.load(), "linalg") == {"la-3": "행렬식은 줄이지 말 것"}  # 기억과 별개로 코드가 보호한다


def test_prompt_keeps_common_rules_and_leaves_situations_to_skills():
    p = A.system_prompt()
    assert "Skill:" in p and "student_memory" in p and "Progress shows how much was studied" not in p and "- propose_test: (only when" not in p
    assert "Give up first what gains least for its time" in p  # 여러 상황에 공통인 판단 원칙은 지침에 남긴다


class Capture(ScriptedModel):
    """모델이 실제로 받는 도구 목록·시스템 지침·대화를 잡아 둔다"""
    seen: dict = {}

    def bind_tools(self, tools, **kw):
        self.seen.setdefault("toolsets", []).append(sorted(getattr(t, "name", None) or t["name"] for t in tools))
        return self

    def _generate(self, messages, **kw):
        self.seen.setdefault("calls", []).append(messages)
        return super()._generate(messages, **kw)


def _first_call(kind, s=None, **ev):
    """사건 종류 하나로 첫 모델 호출까지 실행해, 그때 모델이 본 (도구, 시스템 지침, 대화)를 돌려준다"""
    T.save(s or _mem(T.load())); T.clear_reads()
    m = Capture(script=[AIMessage(content="끝")], seen={})
    event = {"id": "x", "kind": kind, "subjectId": "linalg", "text": "t", **ev}
    r = A.build_agent(m).invoke(A.run_input(T.load(), event, "[이벤트]"), {"configurable": {"thread_id": "t"}})
    msgs = m.seen["calls"][0]
    return m.seen["toolsets"][-1], next(str(x.content) for x in msgs if x.type == "system"), [str(x.content) for x in msgs if x.type == "human"], r


def test_event_type_pins_its_skill_without_file_tools_or_listing():
    tools, system, human, r = _first_call("exam_shortage")
    assert not {"read_file", "write_file", "edit_file", "ls", "glob", "grep", "execute", "task", "write_todos"} & set(tools)  # 파일·위임·할 일 도구 없음
    assert human[0] == "[이벤트]" and human[1].startswith('<skill name="time-shortage"') and len(human) == 2  # 사건에 맞는 Skill 하나만 대화에 들어온다
    assert "new-material" not in system and "/skills/" not in system  # 다른 Skill은 목록으로도 싣지 않는다
    assert "행렬식은 줄이지 말 것" in system and "edit_file" not in system  # 기억은 올라가고, 기억을 고치라는 기본 안내는 없다
    assert A.skills_used(r["messages"]) == ["time-shortage"]
    assert {"profile", "memory:m1", "memory:m3"} <= set(T.read_state()["refs"])  # 기억도 인용할 수 있는 근거로 남는다


def test_skill_discloses_only_the_actions_its_situation_needs():
    base = {"apply_plan", "decide_no_action", "submit_priorities", "get_schedule", "get_learner_profile", "get_materials", "read_material", "get_wrong_answers", "get_study_log"}
    assert set(_first_call("exam_shortage")[0]) == base  # 시간 부족: 복습·점검 제안 도구는 보이지 않는다
    assert set(_first_call("material")[0]) == base | {"propose_review"}
    assert set(_first_call("pace", related=[{"kind": "weak_concept", "text": "오답"}])[0]) == base | {"propose_review"}  # 함께 생긴 일의 Skill도 들어온다
    s = _mem(T.load()); s["unit_status"] = {"linalg": {"units": []}}
    tools, _, human, _ = _first_call("exam_shortage", s)
    assert set(tools) == base | {"propose_review", "propose_test"} and len(human) == 3  # 단원 상태표가 있으면 그 해석 Skill과 점검 도구가 함께 열린다


def test_run_record_shows_skills_used():
    r = run_event("e1", ["approve"], ScriptedModel(script=script_for(E.get("e1"))), model_name="mock")
    assert r["outcome"] == "applied" and r["skills_used"] == [T.SKILL_FOR_KIND[E.get("e1")["kind"]]]


def test_revision_pins_its_skill_and_later_costs_no_model_call():
    r = run_event("e1", ["revise:최종 복습은 줄이지 말아 줘", "approve"], ScriptedModel(script=script_for(E.get("e1"))), model_name="mock")
    assert r["outcome"] == "applied" and r["skills_used"] == ["time-shortage", "revision-request"]  # 수정 요청으로 재개할 때만 들어온다
    T.reset()
    held = run_event("e1", ["later"], ScriptedModel(script=script_for(E.get("e1"))), model_name="mock")
    T.reset()
    done = run_event("e1", ["approve"], ScriptedModel(script=script_for(E.get("e1"))), model_name="mock")
    assert held["outcome"] == "held" and held["applied"] is False and held["usage"]["llm_calls"] == done["usage"]["llm_calls"]  # 보류는 승인 요청까지만 쓰고 끝난다
    assert T.load()["plan"] != json.loads((T.data_dir() / "sample.json").read_text())["plan"]  # (승인한 실행만 일정을 바꿨다)
