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
        if callable(msg):  # 앞선 대화(예: 수정 요청)에 따라 다음 응답을 정한다
            msg = msg(messages)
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
    why = {k: "대본 모델: 형식 점검용" for k in ("relevance", "novelty", "urgency", "utility")}
    if m and "선택" in m["title"] + m.get("text", ""):
        return [reads, AIMessage(content="", tool_calls=[_call(10, "decide_no_action", subject_id=sub,
                reason="대본 모델: 선택 자료라 알리지 않습니다.", evidence=[f"material:{m['id']}"] + logs[:1])])]
    evid = ([f"material:{notice['id']}"] if notice else []) + [w["ref"] for w in wrong[:1]] + logs[:1] or ["schedule"]
    if event.get("kind") == "weak_concept" and wrong:
        refs = [w["ref"] for w in wrong if w["streak"] == 0][:3] or [wrong[0]["ref"]]
        act = _call(10, "propose_review", subject_id=sub, wrong_refs=refs, message="대본 모델 제안: 반복 오답을 오늘 복습에 올립니다.",
                    observations=obs, personalization=pers, evidence=evid, why_now=why)
        summary = "대본 모델 제안: 반복해서 틀린 문제를 오늘의 복습에 올립니다."
        pr = []
    else:
        level = {"study": "high", "practice": "low", "review": "medium"}
        pr = [(t["id"], level.get(t["kind"], "medium"), "유형 기준(대본)") for t in s["tasks"] if t["subjectId"] == sub and T.remaining(t) > 0]
        act = _call(10, "submit_priorities", subject_id=sub, rationale="대본 모델 제안", evidence=evid, observations=obs, personalization=pers, why_now=why,
                    priorities=[{"task_id": t, "level": l, "reason": r} for t, l, r in pr])
        summary = "대본 모델 제안: 문제풀이 항목을 낮추고 개념·복습을 우선합니다."
    apply = lambda i, text: AIMessage(content="", tool_calls=[_call(i, "apply_plan", summary=text, exam_brief_md="# 시험 전날 요약\n- 근거: " + ", ".join(evid) + "\n")])

    def after_reject(messages):  # 수정 요청이면 요청에 나온 항목을 지켜 다시 제출(배선 점검용 단순 규칙)
        last = next((m for m in reversed(messages) if m.type == "tool"), None)  # 사용자 결정은 마지막 도구 응답에 담긴다
        req = str(last.content).split("수정 요청:", 1)[1] if last is not None and "수정 요청:" in str(last.content) else ""
        if not req or event.get("kind") == "weak_concept":
            return AIMessage(content="처리를 마쳤습니다.")
        words = [w for w in req.split() if len(w) >= 2]
        pr2 = [{"task_id": t, "level": "high" if any(w[:2] in title for w in words) else l, "reason": "수정 요청 반영(대본)" if any(w[:2] in title for w in words) else r}
               for (t, l, r), title in zip(pr, [next(x["title"] for x in s["tasks"] if x["id"] == t) for t, _, _ in pr])]
        return AIMessage(content="", tool_calls=[_call(20, "submit_priorities", subject_id=sub, rationale="대본 모델: 수정 요청 반영", evidence=evid,
                                                       observations=obs, personalization="대본 모델: 수정 요청을 반영", why_now=why, priorities=pr2)])
    return [reads, AIMessage(content="", tool_calls=[act]), apply(11, summary), after_reject,
            apply(21, "대본 모델 수정안: 요청한 항목을 지키고 다시 맞췄습니다."), AIMessage(content="처리를 마쳤습니다.")]


def replay_script(record_path: str) -> list:
    """실행 기록(trace)에 저장된 LLM 응답을 순서대로 돌려준다. 새 LLM 호출 없이 같은 실행을 화면에서 다시 보여 줄 때만 쓴다(시연 녹화용)."""
    import json
    trace = json.load(open(record_path, encoding="utf-8"))["trace"]
    return [AIMessage(content=m.get("content") or "", tool_calls=[{"name": c["name"], "args": c["args"], "id": c["id"], "type": "tool_call"} for c in (m.get("tool_calls") or [])])
            for m in trace if m["role"] == "ai"]
