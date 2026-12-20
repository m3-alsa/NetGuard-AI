"""S6 – report handoff, archive visibility and late writes."""

from datetime import datetime, timedelta

from netguard import engagements, storage, worker


def approved(team, prepared):
    """Build a real approved report on isolated synthetic receipts."""
    _, _, analyst, _, _, _, reviewer = team
    url, create = prepared
    create(["atlas"])
    worker.tick()
    path = url + "/drafts"
    vid = analyst.post(
        path, json={"revision": analyst.get(path).json["revision"]}
    ).json["id"]
    assert (
        reviewer.post(
            path + "/" + vid + "/decision", json={"action": "accept", "judgments": {}}
        ).status_code
        == 201
    )
    report = url + "/report"
    working = {"summary": "Original approved text", "recommendations": {}, "map": True}
    assert (
        reviewer.put(
            report + "/working-copy", json={"version": 1, "working": working}
        ).status_code
        == 200
    )
    assert reviewer.post(report + "/approve", json={"version": 2}).status_code == 200
    return url, report, vid


def proof(info):
    # Use the same clock as approval, even when Docker and the host drift.
    with storage.transaction() as cur:
        cur.execute("SELECT clock_timestamp()")
        now = cur.fetchone()[0]
    return {
        "edition": info["edition"],
        "digest": info["digest"],
        "delivered": now.isoformat(),
        "method": "In person",
        "recipient": "Sample contact",
        "notes": "",
    }


def test_delivery_cycle(team, prepared):
    manager, _, analyst, bid, other, _, reviewer = team
    url, report, vid = approved(team, prepared)
    center = "/api/v1/reports"
    info = manager.get(center).json["items"][0]
    assert info["status"] == "Ready for delivery"
    close = url + "/closure"
    delivery = report + "/delivery"
    request = report + "/request-correction"
    confirm = {"edition": 1, "digest": info["digest"], "confirm": True}
    for user in analyst, other, reviewer:
        assert user.get(center).status_code == 403
        assert user.post(delivery, json=proof(info)).status_code == 403
        assert user.post(close, json=confirm).status_code == 403
    assert manager.get(report + "/document").status_code == 200
    assert manager.post(close, json=confirm).status_code == 409
    assert (
        manager.post(delivery, json={**proof(info), "recipient": " "}).status_code
        == 400
    )
    for invalid_time in (
        "2020-01-01",
        info["approved"][:10],
        (datetime.fromisoformat(info["approved"]) - timedelta(seconds=1)).isoformat(),
        (datetime.fromisoformat(info["approved"]) + timedelta(days=1)).isoformat(),
    ):
        assert (
            manager.post(
                delivery, json={**proof(info), "delivered": invalid_time}
            ).status_code
            == 400
        )
    assert (
        manager.post(delivery, json={**proof(info), "delivered": "now"}).status_code
        == 201
    )
    recorded = manager.get(report + "/preview").json["events"][0]
    assert (
        datetime.fromisoformat(info["approved"])
        <= datetime.fromisoformat(recorded["detail"]["delivered"])
        <= datetime.fromisoformat(recorded["time"])
    )
    assert manager.post(delivery, json=proof(info)).status_code == 409
    assert manager.get(url).json["status"] == "Active"
    assert manager.post(close, json={**confirm, "confirm": False}).status_code == 400
    correction = {
        "edition": 1,
        "digest": info["digest"],
        "reason": "Clarify wording",
        "details": "Update summary",
    }
    assert manager.post(request, json=correction).status_code == 201
    assert manager.post(close, json=confirm).status_code == 409
    state = reviewer.get(report).json
    assert state["request"]["reason"] == correction["reason"]
    assert (
        reviewer.put(
            report + "/working-copy",
            json={
                "version": state["version"],
                "working": {**state["working"], "summary": "Replacement"},
            },
        ).status_code
        == 200
    )
    assert "Replacement" not in str(manager.get(report + "/preview").json)
    assert (
        reviewer.post(
            report + "/approve",
            json={"version": state["version"] + 1, "reason": "Updated"},
        ).status_code
        == 200
    )
    current = manager.get(center).json["items"][0]
    assert current["edition"] == 2 and current["status"] == "Ready for delivery"
    assert manager.post(delivery, json=proof(info)).status_code == 409
    assert manager.post(close, json=confirm).status_code == 409
    assert manager.post(delivery, json=proof(current)).status_code == 201
    assert (
        manager.post(
            url + "/assign",
            json={"version": 2, "role": "analyst", "user": bid, "reason": "Transfer"},
        ).status_code
        == 200
    )
    confirm.update(edition=2, digest=current["digest"])
    assert manager.post(close, json=confirm).status_code == 200
    assert manager.post(close, json=confirm).status_code == 409
    assert (
        analyst.get(url).status_code == 404
        and analyst.get(url + "/assets").status_code == 404
    )
    assert not analyst.get("/api/v1/evidence").json["items"]
    closed = other.get(url).json
    assert closed["status"] == "Closed" and closed["permission"] == "Closed"
    assert (
        manager.post(
            url + "/assign",
            json={
                "version": closed["version"],
                "role": "analyst",
                "user": "",
                "reason": "Late",
            },
        ).status_code
        == 409
    )
    ev = "/api/v1/evidence/" + other.get("/api/v1/evidence").json["items"][0]["id"]
    assert (
        other.get(ev).status_code == 200
        and other.post(ev, json={"action": "read"}).status_code == 404
    )
    assert (
        other.get(url + "/assets").status_code == 200
        and other.post(url + "/assets", json={}).status_code == 404
    )
    assert reviewer.get(url + "/drafts/" + vid).status_code == 200
    assert other.post(url + "/drafts", json={}).status_code == 404
    assert reviewer.get(report + "/document").status_code == 200
    assert reviewer.put(report + "/working-copy", json={}).status_code == 404
    assert reviewer.post(report + "/approve", json={}).status_code == 404
    assert reviewer.post(report + "/suggest", json={}).status_code == 404
    with storage.transaction() as cur:
        cur.execute("SELECT count(*) FROM assignment WHERE end_at IS NULL")
        assert cur.fetchone()[0] == 0
    assert (
        reviewer.post(
            report + "/correction",
            json={"version": reviewer.get(report).json["version"]},
        ).status_code
        == 409
    )
    events = manager.get(report + "/preview").json["events"]
    assert [(e["edition"], e["kind"]) for e in events] == [
        (2, "Closed"),
        (2, "Delivered"),
        (2, "Corrected"),
        (1, "Under correction"),
        (1, "Delivered"),
    ]
    assert (
        manager.post(
            request, json={**correction, "edition": 2, "digest": current["digest"]}
        ).status_code
        == 201
    )
    state = reviewer.get(report).json
    assert (
        reviewer.post(
            report + "/correction",
            json={
                "working": {**state["working"], "summary": "Final wording"},
                "version": state["version"],
                "reason": "Approved clarification",
            },
        ).status_code
        == 200
    )
    final = manager.get(center).json["items"][0]
    assert (
        final["edition"] == 3
        and final["closed"]
        and final["status"] == "Ready for delivery"
    )
    assert manager.post(delivery, json=proof(final)).status_code == 201
    assert manager.get(url).json["status"] == "Closed"


def test_closure_rolls_back_if_history_unavailable(team, prepared, monkeypatch):
    """A late failure must not leave the archive or ended assignments behind."""
    manager, _, analyst, _, _, _, reviewer = team
    url, report, _ = approved(team, prepared)
    info = manager.get(report + "/preview").json["report"]
    assert manager.post(report + "/delivery", json=proof(info)).status_code == 201

    def fail_history(*args):
        raise OSError("Synthetic outage")

    with monkeypatch.context() as patch:
        patch.setattr(engagements, "event", fail_history)
        result = manager.post(
            url + "/closure",
            json={"edition": 1, "digest": info["digest"], "confirm": True},
        )
        assert result.status_code == 503
    for user in (analyst, reviewer):
        assert user.get(url).json["status"] == "Active"
    result = manager.get(report + "/preview").json
    assert result["report"]["status"] == "Delivered"
    assert [e["kind"] for e in result["events"]] == ["Delivered"]


def test_report_editor_cannot_survive_a_gap_in_the_reviewers_assignment(team, prepared):
    """A transfer back is a new editing period, even if no one edited the text."""
    manager, _, analyst, _, _, reviewer_id, reviewer = team
    url, report, _ = approved(team, prepared)
    old = reviewer.get(report).json
    document = reviewer.get(report + "/document").data
    original = reviewer.get(url).json
    assert original["assignmentId"] != analyst.get(url).json["assignmentId"]
    assert "assignmentId" not in manager.get(url).json
    delayed = {
        "version": old["version"],
        "working": {**old["working"], "summary": "Old tab"},
    }

    def handoff(version, uid):
        return manager.post(
            url + "/assign",
            json={
                "version": version,
                "role": "reviewer",
                "user": uid,
                "reason": "QA shift",
            },
        ).status_code

    assert handoff(2, "") == 200
    for path in (url, url + "/drafts", report, report + "/document"):
        assert reviewer.get(path).status_code == 404
    assert reviewer.put(report + "/working-copy", json=delayed).status_code == 404
    assert handoff(3, reviewer_id) == 200
    assert reviewer.get(url).json["assignmentId"] != original["assignmentId"]
    assert reviewer.put(report + "/working-copy", json=delayed).status_code == 409
    assert (
        reviewer.post(
            report + "/approve", json={"version": old["version"], "reason": "Late"}
        ).status_code
        == 409
    )
    new = reviewer.get(report).json
    assert new["version"] > old["version"]
    assert new["working"] == old["working"] and new["saved"] == old["saved"]
    assert reviewer.get(report + "/document").data == document
    assert manager.get("/api/v1/reports").json["items"][0]["edition"] == 1
    assert (
        reviewer.put(
            report + "/working-copy", json={**delayed, "version": new["version"]}
        ).status_code
        == 200
    )
