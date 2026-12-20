"""Read-only authorization review and manager tool settings."""

from netguard import engagements


def test_scope_review():
    data = {"scope": "192.0.2.1/24\n192.0.2.3", "exclusions": "192.0.2.250"}
    result = engagements.review_scope(data)
    assert result["scope"] == "192.0.2.0/24\n192.0.2.3"
    assert result["included"] == "256" and result["excluded"] == "1"
    assert result["remaining"] == "255"
    assert data["scope"].startswith("192.0.2.1/")


def test_manager_validation(team):
    manager, _, analyst, _, _, _, reviewer = team
    review = "/api/v1/engagements/scope-review"
    path = "/api/v1/catalog/readers"
    valid = {"scope": "2001:db8::/64", "exclusions": "2001:db8::10"}
    for other in (analyst, reviewer):
        assert other.post(review, json=valid).status_code == 403
        assert other.get(path).status_code == 403
        assert other.put(path, json={}).status_code == 403
    assert manager.post(review, json=valid).json["remaining"] == str(2**64 - 1)
    for bad in ("bad", "192.0.2.5", valid["scope"]):
        assert (
            manager.post(review, json={**valid, "exclusions": bad}).status_code == 400
        )
    assert (
        manager.post(
            "/api/v1/clients", json={"name": "Sample", "email": "bad"}
        ).status_code
        == 400
    )
    assert (
        manager.get("/api/v1/catalog/profile").json
        == manager.get("/api/v1/catalog").json["profile"]
    )
    current = manager.get(path).json
    assert current["nmap"] and current["nuclei"]
    for extra in (
        {"command": "none"},
        {"nmap": "false"},
        {"limit": 0},
        {"limit": True},
    ):
        assert manager.put(path, json={**current, **extra}).status_code == 400
    change = {**current, "nuclei": False, "limit": 2}
    assert manager.put(path, json=change).status_code == 200
    assert manager.put(path, json=change).status_code == 409
    assert manager.get(path).json == {**change, "revision": current["revision"] + 1}
