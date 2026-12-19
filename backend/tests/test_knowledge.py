"""S6 – preview, version isolation and human judgement."""

from pathlib import Path

from netguard import worker


def test_knowledge(team, prepared):
    manager, _, analyst, _, other, _, reviewer = team
    url, create = prepared
    create(["atlas", "ownership", "records"])
    for _ in range(6):
        worker.tick()
    path = url + "/assets"
    kb = "/api/v1/knowledge"
    raw = (
        Path(__file__).parents[2] / "tests/fixtures/knowledge-update.jsonl"
    ).read_text()
    body = {"filename": "sample.jsonl", "source": "Demo", "raw": raw + raw + "{}"}
    for user in analyst, other, reviewer:
        assert user.post(kb, json=body).status_code == 403
    preview = manager.post(kb, json=body).json
    assert preview["counts"] == {"new": 0, "updated": 1, "duplicate": 1, "rejected": 1}
    assert manager.get(kb).json["version"] == 1
    body.update(token=preview["token"])
    assert manager.post(kb, json={**body, "raw": raw}).status_code == 409
    assert manager.post(kb, json=body).json["version"] == 2
    assert manager.post(kb, json=body).status_code == 409
    before = analyst.get(path).json
    assert before["knowledge"]["version"] == 1
    refresh = {"mode": "refresh", "revision": before["revision"]}
    for user in manager, reviewer, other:
        assert user.post(path, json=refresh).status_code in (403, 404)
    after = analyst.post(path, json=refresh).json
    assert after["cases"]["H1/owner-missing"]["analysis"]["conflict"]
    assert after["cases"]["H2/date-missing"]["analysis"]["priority"] is None
    assert analyst.post(path, json=refresh).status_code == 409
    change = {
        "mode": "importance",
        "target": "H1",
        "value": "High",
        "reason": "",
        "revision": after["revision"],
    }
    assert analyst.post(path, json=change).status_code == 400
    change["reason"] = "Shared asset"
    assert reviewer.post(path, json=change).status_code == 403
    assert analyst.post(path, json=change).status_code == 200
    assert reviewer.get(path).json["assets"]["H1"]["importance"]["value"] == "High"
