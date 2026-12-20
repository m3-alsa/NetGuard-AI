"""Exercise task subscription boundaries and manager-owned presentation templates."""

from uuid import uuid4

from netguard import access, storage, tasks


def test_live_version_is_bound_to_session_and_assignment_period(team, prepared):
    _, create = prepared
    _, aid, analyst, _, other, _, reviewer = team
    tid = create(["inventory", "labels"])
    cookie = access.digest(analyst.get_cookie(access.COOKIE).value)
    with storage.transaction() as cur:
        revision, period = tasks.stream_revision(cur, tid, cookie)
        assert revision == analyst.get("/api/v1/tasks").json["items"][0]["version"]
        for denied in (other, reviewer):
            token = access.digest(denied.get_cookie(access.COOKIE).value)
            assert tasks.stream_revision(cur, tid, token) is None
        assert tasks.stream_revision(cur, uuid4(), cookie) is None
        cur.execute(
            "UPDATE assignment SET end_at=now() WHERE id=%s AND user_id=%s",
            (period, aid),
        )
        assert tasks.stream_revision(cur, tid, cookie) is None


def test_named_report_templates_are_isolated_and_versioned(team):
    storage.initialize()
    manager, _, analyst, _, _, _, reviewer = team
    url = "/api/v1/catalog/reader-profiles"
    data = {
        "name": "Local summary",
        "layout": "Summary",
        "grouping": "Status",
        "limit": 25,
        "revision": 0,
    }
    contract = manager.get("/api/v1/openapi.json").json
    assert "tasks/{tid}/stream" in contract["x-events"]
    template = contract["paths"]["/catalog/reader-profiles"]["put"]
    schema = template["requestBody"]["content"]["application/json"]["schema"]
    assert set(schema["required"]) == set(data)
    assert schema["properties"]["revision"]["type"] == "integer"
    for user in (analyst, reviewer):
        assert user.get(url).status_code == 403
        assert user.put(url, json=data).status_code == 403
    for patch in (
        {"limit": True},
        {"limit": 1001},
        {"name": "  "},
        {"layout": "Other"},
        {"revision": True},
        {"extra": True},
    ):
        assert manager.put(url, json={**data, **patch}).status_code == 400
    default = manager.get("/api/v1/catalog/profile").json
    response = manager.put(url, json=data)
    assert response.status_code == 201
    created = response.json
    assert created["revision"] == 1
    assert manager.put(url, json=data).status_code == 409
    assert manager.put(url, json={**created, "limit": 100}).status_code == 200
    assert manager.put(url, json=created).status_code == 409
    row = next(
        item for item in manager.get(url).json["items"] if item["name"] == data["name"]
    )
    assert row["limit"] == 100 and row["revision"] == 2
    assert manager.get("/api/v1/catalog/profile").json == default
