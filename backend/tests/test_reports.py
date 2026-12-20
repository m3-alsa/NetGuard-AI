"""S5/S6: manual decisions, immutable sources and a single current Word file."""

import io
import os
from pathlib import Path

from docx import Document
from netguard import assistance, evidence, storage, worker


def test_report_cycle(team, prepared, monkeypatch):
    manager, _, analyst, _, other, _, reviewer = team
    url, create = prepared
    create(["atlas", "ownership", "records"])
    for _ in range(6):
        worker.tick()
    drafts = url + "/drafts"
    report = url + "/report"
    document = report + "/document"
    vid = analyst.post(
        drafts, json={"revision": analyst.get(drafts).json["revision"]}
    ).json["id"]
    map_url = drafts + "/" + vid + "/map.png"
    assert reviewer.get(map_url).data.startswith(b"\x89PNG")
    assert analyst.get(map_url).status_code == 403
    assert manager.get(map_url).status_code == 403
    decision = drafts + "/" + vid + "/decision"
    body = {"action": "accept", "judgments": {}}
    assert reviewer.get(report).status_code == 404
    assert reviewer.post(report + "/suggest", json={}).status_code == 404
    assert analyst.post(decision, json=body).status_code == 403
    original = evidence.load_original
    monkeypatch.setattr(evidence, "load_original", lambda _: None)
    assert reviewer.post(decision, json=body).status_code == 409
    monkeypatch.setattr(evidence, "load_original", original)
    assert reviewer.get(report).status_code == 404
    assert (
        reviewer.post(decision, json={**body, "judgments": {"wrong": {}}}).status_code
        == 400
    )
    assert reviewer.post(decision, json=body).status_code == 201
    assert reviewer.post(decision, json={"reason": "Late"}).status_code == 409
    assert reviewer.post(decision, json=body).status_code == 409
    assert analyst.get(drafts).json["preview"] is None
    for user in manager, analyst, other:
        assert user.get(report).status_code == 403
    assert manager.get(document).status_code == 404
    monkeypatch.setattr(
        assistance, "local_model", lambda _: (_ for _ in ()).throw(TimeoutError())
    )
    assert reviewer.post(report + "/suggest", json={}).status_code == 503
    if os.environ.get("NG_REAL_REHEARSAL") == "1":
        import sys

        sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
        from scripts.check_model import infer

        monkeypatch.setattr(assistance, "local_model", infer)
    else:
        monkeypatch.setattr(
            assistance,
            "local_model",
            lambda _: "Verify ownership with the responsible team.",
        )
    suggestion = reviewer.post(report + "/suggest", json={}).json["text"]
    assert suggestion.startswith("Verify")
    monkeypatch.setattr(assistance, "local_model", lambda _: 1 / 0)
    assert reviewer.post(report + "/suggest", json={}).json["text"] == suggestion
    state = reviewer.get(report).json
    assert not state["working"]["recommendations"]
    working = {
        **state["working"],
        "summary": "Initial review",
        "map": True,
        "recommendations": {"H1/owner-missing": suggestion},
    }
    save = {"version": state["version"], "working": working}
    assert reviewer.put(report + "/working-copy", json=save).status_code == 200
    assert reviewer.put(report + "/working-copy", json=save).status_code == 409
    current = reviewer.get(report).json
    assert (
        reviewer.post(
            report + "/approve", json={"version": current["version"]}
        ).status_code
        == 200
    )
    first = manager.get(document)
    assert first.status_code == 200 and analyst.get(document).status_code == 403
    doc = Document(io.BytesIO(first.data))
    text = " ".join(p.text for p in doc.paragraphs)
    assert "Initial review" in text and suggestion in text and doc.inline_shapes
    assert any(p.text == "Recommendation: " + suggestion for p in doc.paragraphs)
    frozen = reviewer.get(drafts + "/" + vid).json
    assets, receipts = doc.tables
    assert [c.text for c in assets.rows[0].cells] == [
        "Asset",
        "Names",
        "Addresses",
        "Services",
    ]
    for row, (key, asset) in zip(
        assets.rows[1:], frozen["inventory"]["assets"].items(), strict=True
    ):
        assert [c.text for c in row.cells] == [key] + [
            "\n".join(asset[field]) or "—"
            for field in ("names", "addresses", "services")
        ]
    for row, receipt in zip(receipts.rows[1:], frozen["receipts"], strict=True):
        record = "\n".join(cell.text for cell in row.cells)
        for field in ("number", "filename", "captured", "original", "sha256"):
            assert receipt[field] in record
    for case in frozen["inventory"]["cases"].values():
        for source in case["sources"]:
            assert f"{source['number']} L{source['line']}" in text
    if os.environ.get("NG_REAL_REHEARSAL") == "1":
        folder = Path(__file__).resolve().parents[2] / "test-results"
        folder.mkdir(exist_ok=True)
        (folder / "report-demo.docx").write_bytes(first.data)
    current = reviewer.get(report).json
    assert (
        reviewer.put(
            report + "/working-copy",
            json={
                "version": current["version"],
                "working": {**working, "summary": "Revised review", "map": False},
            },
        ).status_code
        == 200
    )
    approve = {"version": reviewer.get(report).json["version"]}
    assert reviewer.post(report + "/approve", json=approve).status_code == 400
    assert manager.get(document).data == first.data
    monkeypatch.setattr(evidence, "load_original", lambda _: b"corrupt")
    assert (
        reviewer.post(
            report + "/approve", json={**approve, "reason": "Recheck"}
        ).status_code
        == 409
    )
    assert manager.get(document).data == first.data
    monkeypatch.setattr(evidence, "load_original", original)
    assert (
        reviewer.post(
            report + "/approve", json={**approve, "reason": "Correct scope wording"}
        ).status_code
        == 200
    )
    new = Document(io.BytesIO(manager.get(document).data))
    assert not new.inline_shapes and "Revised review" in [
        p.text for p in new.paragraphs
    ]
    with storage.transaction() as cur:
        cur.execute("SELECT old_digest,new_digest FROM report_correction")
        old, new_hash = cur.fetchone()
        assert old != new_hash


def test_template_and_reviewer_controls(team, prepared):
    """A valid logo is embedded. A potential finding cannot be assigned priority."""
    import base64

    from PIL import Image

    manager, _, analyst, _, _, _, reviewer = team
    path = "/api/v1/report-template"
    assert reviewer.get(path).status_code == 403
    settings = manager.get(path).json
    assert manager.post(path, json={**settings, "logo": "not-png"}).status_code == 400
    logo = io.BytesIO()
    Image.new("RGB", (100, 50), "blue").save(logo, format="PNG")
    settings.update(
        header="Review team", logo=base64.b64encode(logo.getvalue()).decode()
    )
    assert manager.post(path, json=settings).status_code == 200
    url, create = prepared
    create(["atlas", "records"])
    for _ in range(5):
        worker.tick()
    drafts = url + "/drafts"
    vid = analyst.post(
        drafts, json={"revision": analyst.get(drafts).json["revision"]}
    ).json["id"]
    decision = drafts + "/" + vid + "/decision"
    choice = {"severity": "High", "priority": "High", "reason": "Review"}
    assert (
        reviewer.post(
            decision,
            json={"action": "accept", "judgments": {"H2/date-missing": choice}},
        ).status_code
        == 400
    )
    assert (
        reviewer.post(
            decision,
            json={"action": "accept", "judgments": {"H1/owner-missing": choice}},
        ).status_code
        == 201
    )
    report = url + "/report"
    working = {
        "summary": "Sample assessment",
        "recommendations": {"invalid": "test"},
        "map": False,
    }
    assert (
        reviewer.put(
            report + "/working-copy", json={"version": 1, "working": working}
        ).status_code
        == 400
    )
    working["recommendations"] = {}
    assert (
        reviewer.put(
            report + "/working-copy", json={"version": 1, "working": working}
        ).status_code
        == 200
    )
    assert reviewer.post(report + "/approve", json={"version": 2}).status_code == 200
    result = manager.get(report + "/document")
    doc = Document(io.BytesIO(result.data))
    header = doc.sections[0].header.paragraphs[0]
    assert "Review team" in header.text and "drawing" in header._p.xml
    assert "Reviewer severity: High" in " ".join(p.text for p in doc.paragraphs)
    assert manager.get(url).json["reportReady"]
    assert (
        manager.post(path, json={**settings, "header": "New template"}).status_code
        == 200
    )
    assert manager.get(report + "/document").data == result.data


def test_lm_studio_boundary(monkeypatch):
    """Exercise the HTTP adapter without a real key or an external request."""
    import json

    monkeypatch.setenv("LM_API_TOKEN", "test-local")
    monkeypatch.setenv("NG_LM_MODEL", "fixture")

    class Local:
        def __init__(self, host, port, timeout):
            assert (host, port) == ("host.docker.internal", 1234) and timeout < 50

        def request(self, method, path, body, headers):
            assert method == "POST" and path == "/v1/chat/completions"
            assert headers["Authorization"] == "Bearer test-local"
            assert json.loads(body)["messages"][0]["content"].startswith("An asset")

        def getresponse(self):
            self.status = 200
            return self

        def read(self, size):
            return b'{"choices":[{"message":{"content":"Verify ownership with the team."}}]}'

        def close(self):
            pass

    monkeypatch.setattr(assistance.http.client, "HTTPConnection", Local)
    assert (
        assistance.suggest_owner(assistance.local_model).text
        == "Verify ownership with the team."
    )
