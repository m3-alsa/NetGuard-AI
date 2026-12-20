"""S2. Named operations remain separate, even for repeated local profiles."""

from uuid import uuid4

from netguard import worker

TASKS = "/api/v1/tasks"


def test_sequence_aliases_and_replay(team, prepared):
    url, _ = prepared
    analyst = team[2]
    payload = {
        "id": str(uuid4()),
        "engagement": url.split("/")[-1],
        "name": "Compare records",
        "operations": [
            {"profile": "inventory", "label": "  Baseline  "},
            {"profile": "inventory", "label": "مراجعة"},
            "labels",
        ],
    }

    def save(ops):
        return analyst.post(TASKS, json={**payload, "operations": ops})

    for invalid in (
        {"profile": "unknown"},
        {"profile": {}, "label": "A"},
        {"profile": "labels", "status": "Completed"},
        {"profile": "labels", "label": "x" * 61},
        {"profile": "labels", "label": "line\nbreak"},
        {"profile": "labels", "label": 5},
        {"profile": "labels", "label": "test\u202e"},
    ):
        assert save([invalid]).status_code == 400
    assert save(["inventory"] * 21).status_code == 400
    assert analyst.get(TASKS).json["items"] == []
    created = save(payload["operations"])
    assert created.status_code == 201
    t = created.json
    assert t["number"] == 1 and t["status"] == "Ready"
    assert [op.get("label", "") for op in t["operations"]] == ["Baseline", "مراجعة", ""]
    assert all(
        op["status"] == "Waiting" and not op["attempts"] for op in t["operations"]
    )
    assert save(payload["operations"]).status_code == 200
    assert save(["inventory", "inventory", "labels"]).status_code == 409
    assert save(payload["operations"][::-1]).status_code == 409
    path = TASKS + "/" + t["id"]
    assert (
        analyst.post(path, json={"version": True, "action": "start"}).status_code == 409
    )
    assert (
        analyst.post(
            path, json={"version": t["version"], "action": "start"}
        ).status_code
        == 200
    )
    for _ in range(6):
        worker.tick()
    finished = analyst.get(TASKS).json["items"][0]
    assert finished["status"] == "Completed"
    first, second, third = finished["operations"]
    assert first["label"] == "Baseline" and second["label"] == "مراجعة"
    assert first["attempts"][0]["evidence"] != second["attempts"][0]["evidence"]
    assert [op["attempts"][0]["result"] for op in (first, second, third)] == [3, 3, 2]


def test_decision_reasons_match_action(team, prepared):
    _, create = prepared
    tid = create(["missing"])
    analyst = team[2]
    t = analyst.get(TASKS).json["items"][0]
    assert t["status"] == "Needs decision"
    for action, reason in (("retry", "Coverage accepted"), ("skip", "Input restored")):
        body = {"action": action, "reason": reason, "version": t["version"]}
        assert analyst.post(TASKS + "/" + tid, json=body).status_code == 400
        assert analyst.get(TASKS).json["items"][0] == t
