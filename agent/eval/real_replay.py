"""실제 데이터 비교 평가 실행기(agent/EVAL.md '실제 데이터 비교 평가'): 과거 시점으로 복원한 실제 학습 상태에서 조건 A·B·C를 같은 모델로 돌린다.
개인 데이터이므로 입력·작업 폴더·실행 기록은 agent/eval/real-private, agent/runs/real-private(git 제외)에만 둔다.
입력은 scripts/real-replay.test.ts가 만든 agent/eval/real-private/<날짜>.json.
사용: .venv/bin/python -m eval.real_replay --model mock --days 2026-12-07,2026-12-13      (배선 점검, 외부 호출 없음)
      .venv/bin/python -m eval.real_replay --model claude-cli:haiku --days 2026-12-07       (실제 LLM: 전송 범위 승인 뒤에만)
결정은 '나중에'로 고정한다(일정을 바꾸지 않고 판단만 본다)."""
import argparse, json, os, shutil, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PRIV = HERE / "real-private"


def pick_event(x: dict, mode: str = "shortage") -> dict:
    """앱과 같은 묶음: 주 사건 + 같은 과목의 다른 사건. shortage: 첫 시간 부족 사건(첫 비교), first: 앱 순서의 첫 사건(추가 평가)"""
    evs = x["events"]
    main = evs[0] if mode == "first" else next(e for e in evs if e["kind"] == "exam_shortage")
    return {**main, "related": [e for e in evs if e is not main and e.get("subjectId") == main["subjectId"]]}


def main():
    from iterleaf_agent import run as R, server as S, events as E
    from eval.run_eval import summarize
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="mock")
    ap.add_argument("--days", required=True)
    ap.add_argument("--levels", default="A,B,C")
    ap.add_argument("--input", default="", help="입력 하위 폴더(예: v2)")
    ap.add_argument("--event", default="shortage", choices=["shortage", "first"])
    ap.add_argument("--repeats", type=int, default=1)
    a = ap.parse_args()
    R.load_dotenv()
    os.environ["ITERLEAF_RUNS"] = str(HERE.parent / "runs" / "real-private")
    os.environ["ITERLEAF_APP_FILES"] = str(HERE.parent / "data" / "real-private" / "files")  # 앱처럼 자료 글자(추출본)를 읽는다. 처음 실행(14:53)은 이 설정이 없어 본문을 못 읽었다
    out = []
    for day in a.days.split(","):
        x = json.loads((PRIV / a.input / f"{day}.json").read_text())
        ev = pick_event(x, a.event)
        for level in [lv for lv in a.levels.split(",") for _ in range(a.repeats)]:
            d = PRIV / "work" / f"{day}-{level}"
            shutil.rmtree(d, ignore_errors=True); d.mkdir(parents=True)
            os.environ.update(ITERLEAF_DATA=str(d), ITERLEAF_OUT=str(d / "out"), ITERLEAF_INFO_LEVEL=level)
            S.set_profile({"goal": "", "habits": []})  # 실제 앱에는 목표·습관이 입력된 적이 없다(조건 B·C 공통)
            S.install(ev, x["snapshot"])
            R.MAX_LLM_CALLS = 9
            if a.model == "mock":
                from iterleaf_agent.mock import ScriptedModel, script_for
                model = ScriptedModel(script=script_for(E.get(ev["id"])))
            else:
                model = R.make_model(a.model)
            rec = R.run_event(ev["id"], ["later"], model, model_name=a.model)
            res = {"day": day, "level": level, "input": a.input, "event": ev["kind"], **summarize(f"{day}-{level}", rec, f"조건 {level}")}
            out.append(res)
            print(f"[{day} {level}] {res['outcome']} · 호출 {res['llm_calls']} · 읽은 것 {len(res['reads'])} · {res['error'] or ''}", flush=True)
            if rec["outcome"] == "error":
                break
    f = PRIV / f"results-{a.model.replace(':', '_')}-{time.strftime('%Y%m%d-%H%M%S')}.json"
    f.write_text(json.dumps({"model": a.model, "results": out}, ensure_ascii=False, indent=1))
    print("결과:", f)


if __name__ == "__main__":
    main()
