"""최종 평가 실행기: 고정한 학습 상태에서 시나리오마다 사건 하나만 Agent에 넣고 결과를 기록한다.
- 모델에는 기대 행동·성공 기준을 주지 않는다. 판정은 실행 뒤 기록(읽은 근거·우선순위·포기·결과)으로 한다.
- 실행 전에 남은 무료 한도와 최대 호출 수를 비교하고, 오류가 나면 거기서 멈춘다(재시도·자동 연속 실행 없음).
사용: .venv/bin/python -m eval.run_eval --model mock            (배선 점검, 호출 없음)
      ITERLEAF_ALLOW_GROQ=1 .venv/bin/python -m eval.run_eval --model groq:openai/gpt-oss-120b --only S1,S2
"""
import argparse, json, os, shutil, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = HERE / "work"
PROFILE_A = {"goal": "선형대수 B+ 이상, 경제학원론은 통과", "habits": ["계산 문제에서 실수가 잦음", "시험 직전엔 새 내용보다 복습을 선호"]}
PROFILE_B = {"goal": "선형대수는 통과만 하면 됨", "habits": ["계산 문제는 자신 있음", "개념 이해가 약해서 정의부터 다시 봐야 함"]}
OPTIONAL = {  # 앱 시연 버튼과 같은 선택 자료(제목·본문만, 판단 힌트 없음)
    "ch4": {"id": "demo-m-la-extra", "title": "Ch4 보충 읽기자료(선택)", "text": "Ch4 벡터공간 기저·차원 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다."},
    "ch5": {"id": "demo-m-la-extra2", "title": "Ch5 대각화 보충 읽기자료(선택)", "text": "Ch5 대각화 가능 조건 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다."},
}
MAX_CALLS = {"S1": 8, "S4": 9, "S2": 6, "S3": 8, "S5": 18, "S7": 0}  # 시나리오별 최대 요청 수(상한으로도 강제)
REVISE = "행렬식 계산은 실수가 많아서 줄이지 말고 다른 걸 줄여 줘"


def env_for(name: str) -> Path:
    d = WORK / name
    shutil.rmtree(d, ignore_errors=True)
    d.mkdir(parents=True)
    os.environ["ITERLEAF_DATA"] = str(d)
    os.environ["ITERLEAF_OUT"] = str(d / "out")
    return d


def shortage_event(snap: dict, sub: str) -> dict:
    s = next(x for x in snap["subjects"] if x["id"] == sub)
    h = s["shortageHours"]
    return {"id": f"shortage-{sub}-{s['examDate']}", "kind": "exam_shortage", "subjectId": sub, "key": f"{s['examDate']}:{int(h * 2)}",
            "text": f"{s['name']} 시험이 곧인데 공부 시간이 {h}시간 부족해요."}


def material_event(snap: dict, which: str) -> tuple[dict, dict]:
    m = OPTIONAL[which]
    snap = json.loads(json.dumps(snap))
    snap["materials"].append({**m, "subjectId": "demo-linalg", "new": True})
    return snap, {"id": f"material-{m['id']}", "kind": "material", "subjectId": "demo-linalg", "material_id": m["id"], "text": f"선형대수에 새 자료가 올라왔어요: {m['title']}"}


def summarize(name: str, rec: dict, vary: str) -> dict:
    calls = [c["name"] for c in rec["tool_calls"]]
    return {"scenario": name, "vary": vary, "outcome": rec["outcome"], "applied": rec["applied"], "error": rec.get("error"),
            "llm_calls": rec["usage"]["llm_calls"], "est_input_tokens": rec["usage"].get("est_input_tokens", []), "total_tokens": rec["usage"]["total_tokens"],
            "tool_calls": calls, "reads": rec.get("reads", []), "priorities": {p["task_id"]: p["level"] for p in rec.get("priorities") or []},
            "cuts": {c["task_id"]: c["minutes"] for c in rec.get("cuts") or []}, "summary": rec.get("summary"),
            "silence": next((c["args"].get("reason") for c in rec["tool_calls"] if c["name"] == "decide_no_action"), None), "record": rec.get("record_file")}


def main():
    sys.path.insert(0, str(HERE.parent))
    from iterleaf_agent import run as R, server as S, events as E
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="mock")
    ap.add_argument("--only", default="S1,S4,S2,S3,S5,S7")
    a = ap.parse_args()
    todo = [x for x in a.only.split(",") if x]
    real = not a.model.startswith("mock")
    planned = sum(MAX_CALLS[x] for x in todo)
    R.load_dotenv()
    if real:
        left = R.DAILY_CAP - R.used_today()
        print(f"최대 요청 {planned}회 / 원장 기준 남은 한도 {left}회")
        if planned > left:
            sys.exit("남은 한도가 부족해서 시작하지 않아요. --only로 줄여 주세요.")
    base = json.loads((HERE / "fixtures" / "base.json").read_text())
    relaxed = json.loads((HERE / "fixtures" / "relaxed.json").read_text())
    results = []

    def model_for(ev):
        if real:
            return R.make_model(a.model)
        from iterleaf_agent.mock import ScriptedModel, script_for
        return ScriptedModel(script=script_for(E.get(ev["id"])))

    def go(name, snap, ev, profile, decisions, vary, memory=None, decider=None):
        env_for(name)
        S.set_profile(profile)
        if memory:
            S.save_memory(memory)
        S.install(ev, snap)
        R.MAX_LLM_CALLS = max(MAX_CALLS.get(name.split("-")[0], 8), 1)
        rec = R.run_event(ev["id"], decisions, model_for(ev), model_name=a.model, decider=decider)
        res = summarize(name, rec, vary)
        results.append(res)
        print(f"[{name}] {res['outcome']} · 호출 {res['llm_calls']} · 입력 추정 {res['est_input_tokens']} · {res['error'] or ''}")
        if rec["outcome"] == "error":
            raise SystemExit("오류로 멈춤(재시도하지 않음)")
        return rec

    ev = shortage_event(base, "demo-linalg")
    if "S1" in todo:
        go("S1", base, ev, PROFILE_A, ["approve"], "프로필 A(목표 B+, 계산 실수 잦음, 직전 복습 선호)")
        if "S7" in todo:  # 같은 사건 재전송 · 무관한 알림: LLM을 부르지 않아야 한다
            for e2 in (ev, {"id": "chatter-1", "kind": "chatter", "text": "학생식당 이번 주 메뉴가 공지되었어요."}):
                S.install(e2, base)
                r = R.run_event(e2["id"], [], None, model_name=a.model)
                results.append(summarize("S7-" + e2["kind"], r, "S1 뒤 같은 상태"))
                print(f"[S7-{e2['kind']}] {r['outcome']} · {r['gate']['reason']}")
    if "S4" in todo:
        go("S4", base, ev, PROFILE_B, ["later"], "프로필 B(목표 통과, 계산 자신, 개념 약함) · 나머지는 S1과 같음")
    if "S2" in todo:
        snap, e = material_event(relaxed, "ch4")
        go("S2", snap, e, PROFILE_A, ["later"], "시간 부족 없음 · 관련 오답 없는 Ch4 선택 자료")
    if "S3" in todo:
        snap, e = material_event(relaxed, "ch5")
        go("S3", snap, e, PROFILE_A, ["later"], "시간 부족 없음 · 반복 오답이 있는 Ch5 선택 자료(S2와 자료만 다름)")
    if "S5" in todo:
        exam = next(x["examDate"] for x in base["subjects"] if x["id"] == "demo-linalg")
        first = {"n": 0}

        def decider(prop):  # 사용자가 수정 요청을 보내며 '이 과목에서 계속' 기억하기를 고른 것과 같다
            first["n"] += 1
            if first["n"] == 1:
                S.save_memory(S.memory() + [{"id": "m-eval", "text": REVISE, "scope": "subject", "subjectId": "demo-linalg", "examDate": exam, "at": time.strftime("%Y-%m-%d"), "source": "수정 요청"}])
                return "revise:" + REVISE
            return "approve"
        go("S5a", base, ev, PROFILE_A, [], "수정 요청 + 이 과목 기억", decider=decider)
        mem = S.memory()
        go("S5b", base, ev, PROFILE_A, ["later"], "새 판단: 학습 상태·처리 기록은 초기화, 기억만 유지", memory=mem)
    out = HERE / "results"
    out.mkdir(exist_ok=True)
    f = out / f"{time.strftime('%Y%m%d-%H%M%S')}-{a.model.replace('/', '_').replace(':', '_')}.json"
    f.write_text(json.dumps(results, ensure_ascii=False, indent=1))
    print("결과:", f)


if __name__ == "__main__":
    main()
