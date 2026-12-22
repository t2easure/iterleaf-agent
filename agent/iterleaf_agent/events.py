"""로컬 이벤트 재생 + LLM을 부르기 전에 중복·잡담·해결 건을 거르는 사전 차단(침묵)."""
import json, time
from . import tools as T


def get(event_id: str) -> dict:
    return next(e for e in json.loads((T.data_dir() / "events.json").read_text()) if e["id"] == event_id)


def fingerprint(e: dict) -> str:
    # key: 앱이 붙이는 상황 구분값(예: 시험일·부족 구간). 부족이 다시 생기거나 커지면 새 사건이 된다
    return f"{e['kind']}:{e.get('subjectId', '')}:{e.get('material_id', '')}:{e.get('key', '')}"


HOLD_SECONDS = 6 * 3600  # '나중에'는 영구 침묵이 아니라 이만큼 지나면 다시 확인한다


def gate(s: dict, e: dict) -> tuple[bool, str]:
    seen = s["events"].get(fingerprint(e))
    if seen and not (seen["status"] == "held" and time.time() - seen.get("at", 0) > HOLD_SECONDS):
        return False, f"중복: {seen['event']}에서 이미 {seen['status']} 처리됨"
    if e["kind"] == "chatter":
        return False, "학습 일정과 무관한 알림"
    if e["kind"] == "exam_shortage":
        sub = next(x for x in T.schedule_view(s)["subjects"] if x["id"] == e["subjectId"])
        if sub["shortageHours"] <= 0:
            return False, f"{sub['name']} 부족 시간 0h, 이미 충분함"
    if e["kind"] == "material":
        m = next((m for m in s["materials"] if m["id"] == e["material_id"]), None)
        if not m or not m["new"]:
            return False, "새 정보 없음(이미 확인한 자료)"
    return True, "새 사실이 있어 판단 필요"


def mark(s: dict, e: dict, status: str) -> None:
    s["events"][fingerprint(e)] = {"event": e["id"], "status": status, "at": time.time()}


def prompt(s: dict, e: dict) -> str:
    rel = "".join(f"\n- 함께 생긴 일: {r['text']}" for r in e.get("related", []))
    return (f"[이벤트] {e['text']} (subject_id: {e.get('subjectId', '-')}){rel}\n"
            f"오늘: {s['today']}. 학생의 학습 정보는 get_learner_profile로 확인하세요.")
