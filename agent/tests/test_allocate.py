"""배분 코드가 e1에 맞춘 하드코딩이 아님을 임의 상태에서 확인한다(불변식)."""
import random
from datetime import date, timedelta
import pytest
from iterleaf_agent import tools as T

KINDS = ["study", "practice", "review"]


def synth(seed: int) -> dict:
    r = random.Random(seed)
    today = date(2026, 12, 21)
    subs = [{"id": f"s{i}", "name": f"과목{i}", "examDate": (today + timedelta(r.randint(2, 9))).isoformat()} for i in range(3)]
    tasks = []
    for sub in subs:
        for k in range(r.randint(2, 5)):
            tasks.append({"id": f"{sub['id']}-{k}", "subjectId": sub["id"], "title": f"t{k}", "estHours": r.choice([1, 1.5, 2, 3, 4]),
                          "doneFraction": r.choice([0, 0, 0.25, 0.5, 1]), "kind": r.choice(KINDS), "order": k})
    s = {"today": today.isoformat(), "default_hours": r.choice([2, 3, 4, 6]), "available_hours": {}, "profile": {"max_daily_hours": r.choice([2, 3, 4, 6]), "habits": [], "goal": ""},
         "subjects": subs, "tasks": tasks, "plan": [], "events": {}, "undo_stack": [], "study_log": [], "wrong_answers": [], "materials": []}
    for d in range(10):
        if r.random() < .3:
            s["available_hours"][(today + timedelta(d)).isoformat()] = r.choice([0, 1, 2, 5])
    for sub in subs[:-1]:  # 다른 과목이 이미 시간을 쓰고 있는 상태를 만든다
        s["plan"], _ = T.allocate(s, sub["id"], {t["id"]: r.choice(list(T.LEVELS)[:3]) for t in tasks if t["subjectId"] == sub["id"]})
    return s


@pytest.mark.parametrize("seed", range(60))
def test_allocate_invariants(seed):
    s = synth(seed)
    r = random.Random(seed + 1000)
    target = s["subjects"][-1]["id"]
    levels = {t["id"]: r.choice(list(T.LEVELS)) for t in s["tasks"] if t["subjectId"] == target}
    plan, cuts = T.allocate(s, target, levels)
    assert not T.validate_plan(s, plan), T.validate_plan(s, plan)  # 시험 전날까지, 하루 상한, 남은 분량
    subj = {t["id"]: t["subjectId"] for t in s["tasks"]}
    other = lambda p: sorted((e["date"], e["task_id"], e["hours"]) for e in p if subj[e["task_id"]] != target)
    assert other(plan) == other(s["plan"])  # 다른 과목 불변
    mine = {t["id"]: t for t in s["tasks"] if t["subjectId"] == target and T.remaining(t) > 0}
    got = {i: sum(e["hours"] for e in plan if e["task_id"] == i) for i in mine}
    for i, t in mine.items():  # 배치 + 포기 = 남은 분량
        assert abs(got[i] + cuts.get(i, 0) - T.remaining(t)) < 1e-3, (i, got[i], cuts)
    free = sum(max(0, T.capacity(s, d) - sum(e["hours"] for e in s["plan"] if subj[e["task_id"]] != target and e["date"] == d))
               for d in T.days_before(s, next(x for x in s["subjects"] if x["id"] == target)["examDate"]))
    assert sum(got.values()) <= free + 1e-3
    assert all(levels[i] != "skip" or got[i] == 0 for i in mine)  # skip은 배치하지 않는다
    # 낮은 등급부터 잘린다: 어떤 항목을 (skip이 아닌데) 잘랐다면 그보다 더 낮은 등급 항목은 전부 잘려 있다
    for a in mine:
        if cuts.get(a, 0) > 1e-3 and levels[a] != "skip":
            for b in mine:
                if T.LEVELS[levels[b]] > T.LEVELS[levels[a]]:
                    assert abs(cuts.get(b, 0) - T.remaining(mine[b])) < 1e-3, (a, b, levels, cuts)
    if sum(T.remaining(t) for i, t in mine.items() if levels[i] != "skip") <= free:
        assert all(levels[i] == "skip" or cuts.get(i, 0) < 1e-6 for i in mine)  # 시간이 충분하면 skip 외에는 자르지 않는다


def _small(pins=(), plan=(), exam="2026-12-24", today="2026-12-21"):
    return {"today": today, "default_hours": 4, "available_hours": {}, "profile": {"max_daily_hours": 4, "habits": [], "goal": ""},
            "subjects": [{"id": "s", "name": "과목", "examDate": exam}, {"id": "x", "name": "시험 당일 과목", "examDate": today}],
            "tasks": [{"id": "a1", "subjectId": "s", "title": "a1", "estHours": 2, "doneFraction": 0, "kind": "study", "order": 0},
                      {"id": "a2", "subjectId": "s", "title": "a2", "estHours": 3, "doneFraction": 0, "kind": "study", "order": 1},
                      {"id": "x1", "subjectId": "x", "title": "x1", "estHours": 1, "doneFraction": 0, "kind": "review", "order": 0}],
            "plan": list(plan), "pins": list(pins), "events": {}, "undo_stack": [], "study_log": [], "wrong_answers": [], "materials": []}


def test_skip_with_pin_places_only_the_pin():
    s = _small(pins=[{"date": "2026-12-21", "task_id": "a2", "hours": 1}])
    plan, cuts = T.allocate(s, "s", {"a1": "high", "a2": "skip"})
    assert sum(e["hours"] for e in plan if e["task_id"] == "a2") == 1  # 고정한 1시간만 남는다
    assert cuts == {"a2": 2}  # 줄인 시간은 고정분을 뺀 2시간


def test_exam_today_subject_does_not_block_other_subject():
    s = _small(plan=[{"date": "2026-12-21", "task_id": "x1", "hours": 1}])
    plan, _ = T.allocate(s, "s", {"a1": "high", "a2": "medium"})
    assert T.validate_plan(s, plan) == []
