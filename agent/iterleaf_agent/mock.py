"""LLM 없이 배선(도구 호출, 승인 게이트, 기록)만 점검하는 대본 모델. 실제 판단 능력의 증거가 아니다."""
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatGeneration, ChatResult


class ScriptedModel(BaseChatModel):
    script: list

    @property
    def _llm_type(self) -> str:
        return "scripted"

    def bind_tools(self, tools, **kw):
        return self

    def _generate(self, messages, stop=None, run_manager=None, **kw):
        step = sum(isinstance(m, AIMessage) for m in messages)
        msg = self.script[step] if step < len(self.script) else AIMessage(content="처리를 마쳤습니다.")
        return ChatResult(generations=[ChatGeneration(message=msg)])


def _call(i, name, **args):
    return {"name": name, "args": args, "id": f"c{i}"}


def _reads(sub, mat=None):
    calls = [("get_schedule", {}), ("get_learner_profile", {"subject_id": sub}), ("get_materials", {"subject_id": sub}),
             ("get_wrong_answers", {"subject_id": sub}), ("get_study_log", {"subject_id": sub})]
    if mat:
        calls.append(("read_material", {"material_id": mat, "query": ""}))
    return AIMessage(content="", tool_calls=[_call(i, n, **a) for i, (n, a) in enumerate(calls)])


def script_for(event: dict) -> list:
    """현재 상태에서 항목과 근거를 골라 쓴다(특정 이벤트·ID에 묶이지 않음). 판단 능력이 아니라 배선 점검용 규칙:
    선택 자료 알림이면 침묵, 반복 오답 알림이면 복습 제안, 그 밖에는 유형 기준 우선순위 제출."""
    from . import tools as T
    s = T.load()
    sub = event.get("subjectId") or s["subjects"][0]["id"]
    mats = [m for m in s["materials"] if m["subjectId"] == sub]
    logs = [f"log:{e['date']}:{e['task_id']}" for e in s["study_log"] if any(t["id"] == e["task_id"] and t["subjectId"] == sub for t in s["tasks"])]
    wrong = [w for w in T._wrong(s) if w["subjectId"] == sub]
    m = next((m for m in mats if m["id"] == event.get("material_id")), None)
    notice = m or next((x for x in mats if "선택" not in x["title"]), mats[0] if mats else None)
    reads = _reads(sub, notice["id"] if notice else None)
    obs, pers = ["대본 모델: 도구 결과에서 고른 사실"], "대본 모델: 프로필을 읽었다는 표시"
    if m and "선택" in m["title"] + m.get("text", ""):
        return [reads, AIMessage(content="", tool_calls=[_call(10, "decide_no_action", subject_id=sub,
                reason="대본 모델: 선택 자료라 알리지 않습니다.", evidence=[f"material:{m['id']}"] + logs[:1])])]
    evid = ([f"material:{notice['id']}"] if notice else []) + [w["ref"] for w in wrong[:1]] + logs[:1] or ["schedule"]
    if event.get("kind") == "weak_concept" and wrong:
        refs = [w["ref"] for w in wrong if w["streak"] == 0][:3] or [wrong[0]["ref"]]
        act = _call(10, "propose_review", subject_id=sub, wrong_refs=refs, message="대본 모델 제안: 반복 오답을 오늘 복습에 올립니다.",
                    observations=obs, personalization=pers, evidence=evid)
        summary = "대본 모델 제안: 반복해서 틀린 문제를 오늘의 복습에 올립니다."
    else:
        level = {"study": "high", "practice": "low", "review": "medium"}
        pr = [(t["id"], level.get(t["kind"], "medium"), "유형 기준(대본)") for t in s["tasks"] if t["subjectId"] == sub and T.remaining(t) > 0]
        act = _call(10, "submit_priorities", subject_id=sub, rationale="대본 모델 제안", evidence=evid, observations=obs, personalization=pers,
                    priorities=[{"task_id": t, "level": l, "reason": r} for t, l, r in pr])
        summary = "대본 모델 제안: 문제풀이 항목을 낮추고 개념·복습을 우선합니다."
    return [reads, AIMessage(content="", tool_calls=[act]),
            AIMessage(content="", tool_calls=[_call(11, "apply_plan", summary=summary, exam_brief_md="# 시험 전날 요약\n- 근거: " + ", ".join(evid) + "\n")]),
            AIMessage(content="처리를 마쳤습니다.")]
