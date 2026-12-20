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


def _reads(sub):
    return AIMessage(content="", tool_calls=[_call(i, n, **a) for i, (n, a) in enumerate(
        [("get_schedule", {}), ("get_materials", {"subject_id": sub}), ("get_wrong_answers", {"subject_id": sub}),
         ("get_study_log", {"subject_id": sub})])])


def script_for(event: dict) -> list:
    """현재 상태에서 항목과 근거를 골라 쓴다(특정 이벤트·ID에 묶이지 않음). 선택 자료 알림이면 침묵한다."""
    from . import tools as T
    s = T.load()
    sub = event.get("subjectId") or s["subjects"][0]["id"]
    mats = [m for m in s["materials"] if m["subjectId"] == sub]
    logs = [f"log:{e['date']}:{e['task_id']}" for e in s["study_log"] if any(t["id"] == e["task_id"] and t["subjectId"] == sub for t in s["tasks"])]
    wrong = [w["ref"] for w in T._wrong(s) if w["subjectId"] == sub]
    m = next((m for m in mats if m["id"] == event.get("material_id")), None)
    if m and "선택" in m["title"] + m.get("text", ""):
        return [_reads(sub), AIMessage(content="", tool_calls=[_call(10, "decide_no_action", subject_id=sub,
                reason="선택 자료이고 시험과 직접 관련이 없어 알리지 않습니다.", evidence=[f"material:{m['id']}"] + logs[:1])]), AIMessage(content="침묵했습니다.")]
    level = {"study": "high", "practice": "low", "review": "medium"}
    pr = [(t["id"], level.get(t["kind"], "medium"), "유형 기준(대본)") for t in s["tasks"] if t["subjectId"] == sub and T.remaining(t) > 0]
    notice_m = m or next((x for x in mats if "선택" not in x["title"]), mats[0] if mats else None)
    evid = ([f"material:{notice_m['id']}"] if notice_m else []) + wrong[:1] + logs[:1] or ["schedule"]
    notice = "대본 모델 제안: 문제풀이 항목을 낮추고 개념·복습을 우선합니다."
    return [_reads(sub),
            AIMessage(content="", tool_calls=[_call(10, "submit_priorities", subject_id=sub, rationale=notice, evidence=evid,
                      priorities=[{"task_id": t, "level": l, "reason": r} for t, l, r in pr])]),
            AIMessage(content="", tool_calls=[_call(11, "apply_plan", summary=notice, exam_brief_md="# 시험 전날 요약\n- 근거: " + ", ".join(evid) + "\n")]),
            AIMessage(content="승인된 일정을 적용했습니다.")]
