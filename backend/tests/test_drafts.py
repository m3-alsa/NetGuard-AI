"""S5 – one immutable snapshot per submission, one return per snapshot."""

from uuid import uuid4

from netguard import evidence, worker


def test_draft_cycle(team, prepared):
    manager, aid, analyst, bid, other, _, reviewer = team
    url, create = prepared
    path = url + "/drafts"
    create(["atlas", "ownership", "records"])
    for _ in range(6):
        worker.tick()
    assert manager.get(path).status_code == 403
    assert other.get(path).status_code == 404
    preview = analyst.get(path).json
    assert preview["history"] == []
    assert len(preview["preview"]["receipts"]) == 3
    submit = {"revision": preview["revision"]}
    assert reviewer.post(path, json=submit).status_code == 403
    assert analyst.post(path, json=submit).status_code == 201
    assert analyst.post(path, json=submit).status_code == 409
    first = reviewer.get(path).json["history"][0]
    assert first["authorId"] == aid
    detail = path + "/" + first["id"]
    snapshot = reviewer.get(detail).json
    assert snapshot == preview["preview"]
    assert analyst.get(path).json["preview"] is None
    decision = detail + "/decision"
    assert analyst.post(decision, json={"reason": "Check"}).status_code == 403
    assert reviewer.post(decision, json={"reason": " "}).status_code == 400
    note = {"finding": first["id"] + ":H1/owner-missing", "text": "Verify owner"}
    assert (
        reviewer.post(
            decision,
            json={
                "reason": "Review",
                "notes": [{**note, "finding": str(uuid4()) + ":H1/owner-missing"}],
            },
        ).status_code
        == 400
    )
    body = {"reason": "Review", "notes": [note, note]}
    assert reviewer.post(decision, json=body).status_code == 201
    assert reviewer.post(decision, json=body).status_code == 409
    assert (
        manager.post(
            url + "/assign",
            json={"version": 2, "role": "analyst", "user": bid, "reason": "Transfer"},
        ).status_code
        == 200
    )
    assert analyst.get(detail).status_code == 404
    assert analyst.post(path, json=submit).status_code == 404
    old = other.get(path).json
    assert old["history"][0]["decision"]["notes"] == body["notes"]
    asset = url + "/assets"
    assert (
        other.post(
            asset,
            json={
                "revision": other.get(asset).json["revision"],
                "mode": "importance",
                "target": "H1",
                "value": "High",
                "reason": "Shared",
            },
        ).status_code
        == 200
    )
    assert other.post(path, json={"revision": old["revision"]}).status_code == 409
    current = other.get(path).json
    assert other.post(path, json={"revision": current["revision"]}).status_code == 201
    second, prior = reviewer.get(path).json["history"]
    assert prior == old["history"][0] and second["authorId"] == bid
    assert other.get(detail).json == snapshot
    second_url = path + "/" + second["id"]
    assert (
        other.get(second_url).json["inventory"]["assets"]["H1"]["importance"]["value"]
        == "High"
    )
    assert reviewer.post(second_url + "/decision", json=body).status_code == 400
    assert (
        reviewer.post(
            second_url + "/decision", json={"reason": "General only"}
        ).status_code
        == 201
    )
    assert other.get(path).json["history"][0]["decision"]["notes"] == []


def test_draft_integrity(team, prepared, monkeypatch):
    _, _, analyst, _, _, _, reviewer = team
    url, create = prepared
    path = url + "/drafts"
    create(["atlas"])
    worker.tick()
    original = evidence.load_original
    monkeypatch.setattr(evidence, "load_original", lambda raw: b"")
    data = analyst.get(path).json
    assert data["preview"]["blockers"]
    assert analyst.post(path, json={"revision": data["revision"]}).status_code == 409
    monkeypatch.setattr(evidence, "load_original", original)
    assert not analyst.get(path).json["preview"]["blockers"]
    assert reviewer.get(path).json["history"] == []

    assert (
        analyst.post(
            path, json={"revision": analyst.get(path).json["revision"]}
        ).status_code
        == 201
    )
    first = reviewer.get(path).json["history"][0]
    detail = path + "/" + first["id"]
    monkeypatch.setattr(evidence, "load_original", lambda raw: b"changed")
    assert (
        reviewer.post(
            detail + "/decision", json={"reason": "Original mismatch"}
        ).status_code
        == 201
    )
    correction = analyst.get(path).json
    assert not correction["preview"]["inventory"]["cases"]
    assert correction["preview"]["receipts"][0]["original"] == "Mismatch"
    assert (
        analyst.post(path, json={"revision": correction["revision"]}).status_code == 201
    )
    assert reviewer.get(detail).json["inventory"]["cases"]


def test_draft_rollback(team, prepared):
    """An aborted insert leaves the correction and its return decision intact."""
    from netguard import storage

    _, _, analyst, _, _, _, reviewer = team
    url, create = prepared
    path = url + "/drafts"
    create(["atlas"])
    worker.tick()
    assert (
        analyst.post(
            path, json={"revision": analyst.get(path).json["revision"]}
        ).status_code
        == 201
    )
    first = reviewer.get(path).json["history"][0]
    assert (
        reviewer.post(
            path + "/" + first["id"] + "/decision", json={"reason": "Correct"}
        ).status_code
        == 201
    )
    preview = analyst.get(path).json
    with storage.transaction() as cur:
        cur.execute(
            "ALTER TABLE draft_version ADD CONSTRAINT simulated_failure CHECK(number<2)"
        )
    assert analyst.post(path, json={"revision": preview["revision"]}).status_code == 503
    assert analyst.get(path).json == preview


def test_draft_previous_observation(team, prepared, monkeypatch):
    """Losing a match on re-reading is not evidence of remediation."""
    from netguard import observations

    _, _, analyst, _, _, _, _ = team
    url, create = prepared
    create(["atlas"])
    worker.tick()
    path = url + "/drafts"
    receipt = analyst.get(path).json["preview"]["receipts"][0]
    ev = "/api/v1/evidence/" + receipt["id"]
    monkeypatch.setattr(observations, "parse", lambda _: ({"1": "no match"}, []))
    for action in ("read", "apply"):
        assert (
            analyst.post(
                ev, json={"action": action, "version": analyst.get(ev).json["version"]}
            ).status_code
            == 200
        )
        worker.tick()
    preview = analyst.get(path).json["preview"]
    assert not preview["inventory"]["cases"]
    assert preview["observations"]["H1/owner-missing"][0]["current"] is False
