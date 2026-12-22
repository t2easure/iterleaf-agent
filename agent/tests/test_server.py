import json, threading, time, urllib.error, urllib.request
import pytest
from iterleaf_agent import server as S, tools as T


@pytest.fixture
def srv():
    S.RUNS.clear()
    httpd = S.make_server(0)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()


def call(base, path, body=None):
    req = urllib.request.Request(base + path, data=None if body is None else json.dumps(body).encode(), headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


def snap():
    s = json.loads((T.data_dir() / "sample.json").read_text())
    for k in ("events", "undo_stack", "profile"):
        s.pop(k, None)
    return s


EV = {"e1": {"id": "shortage-linalg", "kind": "exam_shortage", "subjectId": "linalg", "text": "선형대수 시험이 3일 남았는데 시간이 0.8시간 부족해요"},
      "e4": {"id": "chat-1", "kind": "chatter", "text": "학생식당 메뉴 공지"},
      "e7": {"id": "material-m-la-extra", "kind": "material", "subjectId": "linalg", "material_id": "m-la-extra", "text": "선형대수 보충 자료가 올라왔어요"}}


def start(base, ev, snapshot=None):
    code, r = call(base, "/api/events", {"event": EV[ev], "snapshot": snapshot or snap(), "model": "mock"})
    assert code == 200, r
    return r["run_id"]


def wait(base, run_id, status, timeout=15):
    t0 = time.time()
    while time.time() - t0 < timeout:
        v = call(base, f"/api/runs/{run_id}")[1]
        if v["status"] in status:
            return v
        time.sleep(.05)
    raise AssertionError(f"timeout, last={v['status']}")


def test_config_and_profile(srv):
    c = call(srv, "/api/config")[1]
    assert any(m["id"] == "mock" for m in c["models"]) and c["profile"]["max_daily_hours"] == 24
    assert call(srv, "/api/profile", {"goal": "통과", "habits": ["계산 실수가 잦음"]})[0] == 200
    assert call(srv, "/api/config")[1]["profile"]["habits"] == ["계산 실수가 잦음"]
    assert call(srv, "/api/profile", {"goal": "x", "habits": ["a"] * 6})[0] == 400


def test_proposal_waits_then_approve_and_duplicate_is_silent(srv):
    run = start(srv, "e1")
    v = wait(srv, run, {"awaiting"})
    p = v["proposal"]
    assert p["plan_after"] and p["plan_before"] and p["evidence"] and p["cuts"]
    assert call(srv, "/api/events", {"event": EV["e4"], "snapshot": snap(), "model": "mock"})[0] == 409  # 동시 실행 금지
    assert call(srv, f"/api/runs/{run}/decision", {"decision": "approve"})[0] == 200
    assert wait(srv, run, {"done"})["result"]["outcome"] == "applied"
    run2 = start(srv, "e1")  # 같은 알림이 새 스냅샷과 함께 다시 와도
    r = wait(srv, run2, {"done"})["result"]
    assert r["outcome"] == "silent" and "중복" in r["gate"]["reason"]


def test_later_and_revise_validation(srv):
    run = start(srv, "e1")
    wait(srv, run, {"awaiting"})
    assert call(srv, f"/api/runs/{run}/decision", {"decision": "revise", "text": ""})[0] == 400
    assert call(srv, f"/api/runs/{run}/decision", {"decision": "later"})[0] == 200
    assert wait(srv, run, {"done"})["result"]["outcome"] == "held"


def test_rule_silence_and_agent_silence(srv):
    assert wait(srv, start(srv, "e4"), {"done"})["result"]["outcome"] == "silent"
    r = wait(srv, start(srv, "e7"), {"done"})["result"]
    assert r["outcome"] == "silent_agent" and r["silence"]["reason"]


def test_bad_input_and_safety(srv):
    assert call(srv, "/api/events", {"event": EV["e1"], "snapshot": {"subjects": []}, "model": "mock"})[0] == 400
    assert call(srv, "/api/events", {"event": {"id": "x", "kind": "hack", "text": "t"}, "snapshot": snap(), "model": "mock"})[0] == 400
    assert call(srv, "/api/events", {"event": EV["e1"], "snapshot": snap(), "model": "groq:anything"})[0] == 400
    assert call(srv, "/api/record?file=../../etc/passwd")[0] == 404
    wait(srv, start(srv, "e4"), {"done"})
    assert call(srv, "/api/evidence?ref=material:m-la-notice")[1]["kind"] == "공지·자료"
    recs = call(srv, "/api/records")[1]["records"]
    assert recs and all(isinstance(r["tokens"], int) and r["purpose"] in ("final", "dev", "v1") for r in recs)


def test_forget_releases_event_and_records_revert(srv):
    run = start(srv, "e1")
    wait(srv, run, {"awaiting"})
    call(srv, f"/api/runs/{run}/decision", {"decision": "approve"})
    wait(srv, run, {"done"})
    code, r = call(srv, "/api/forget", {"event_id": EV["e1"]["id"], "text": "되돌림", "model": "mock"})
    assert code == 200 and r["released"] == 1
    assert any(x["outcome"] == "reverted" and x["purpose"] == "dev" for x in call(srv, "/api/records")[1]["records"])  # 대본 모델 실행의 되돌림은 개발 기록
    assert wait(srv, start(srv, "e1"), {"awaiting"})  # 되돌린 뒤에는 같은 사건을 다시 확인한다


def test_memory_api_scopes_and_delete(srv):
    assert call(srv, "/api/memory", {"text": "x", "scope": "forever"})[0] == 400
    code, r = call(srv, "/api/memory", {"text": "행렬식은 줄이지 말 것", "scope": "exam", "subjectId": "linalg", "examDate": "2026-12-24"})
    assert code == 200 and call(srv, "/api/memory")[1]["memory"][0]["scope"] == "exam"
    call(srv, "/api/memory/delete", {"id": r["item"]["id"]})
    assert call(srv, "/api/memory")[1]["memory"] == []


def test_proposal_has_readable_evidence_and_explanations(srv):
    v = wait(srv, start(srv, "e1"), {"awaiting"})["proposal"]
    assert v["observations"] and v["personalization"] and all(not x["label"].startswith(("material:", "wrong:", "log:")) for x in v["evidence_labels"])


def test_memory_saved_with_revise_applies_to_the_revised_proposal(srv):
    run = start(srv, "e1")
    wait(srv, run, {"awaiting"})
    assert call(srv, "/api/memory", {"text": "행렬식은 줄이지 마", "scope": "exam", "subjectId": "linalg", "examDate": "2026-12-24", "protect": ["la-3"]})[0] == 200
    assert call(srv, f"/api/runs/{run}/decision", {"decision": "revise", "text": "행렬식은 줄이지 마"})[0] == 200
    v = wait(srv, run, {"awaiting"})  # 수정안
    assert [x["task_id"] for x in v["proposal"]["protected"]] == ["la-3"] and "la-3" not in {c["task_id"] for c in v["proposal"]["cuts"]}


def test_post_without_json_content_type_is_refused(srv):
    req = urllib.request.Request(srv + "/api/memory/reset", data=b"{}", headers={"Content-Type": "text/plain"})
    with pytest.raises(urllib.error.HTTPError) as e:
        urllib.request.urlopen(req)
    assert e.value.code == 415
