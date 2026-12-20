"""Formatting contracts independent of the database or a Word installation."""

from io import BytesIO

from docx import Document
from docx.oxml.ns import qn
from netguard import word


def sample_report(assets, receipts):
    """Use only frozen local values, including an explicit no-data case."""
    raw = word.render(
        {
            "job": {
                "code": "E0001",
                "organization": "Example",
                "name": "Review",
                "scope": "192.0.2.0/24",
                "exclusions": "",
                "start": "2026",
                "end": "2027",
            },
            "inventory": {"assets": assets, "cases": {}},
            "receipts": receipts,
            "warnings": [],
            "tasks": [],
            "observations": {},
        },
        1,
        {},
        {"summary": "Synthetic test", "map": False, "recommendations": {}},
        {
            "organization": "Test",
            "logo": "",
            "header": "Confidential",
            "footer": "Review",
        },
        "Reviewer",
    )
    return Document(BytesIO(raw))


def test_registers_preserve_sources_in_long_bilingual_reports():
    assets = {
        "H1": {
            "names": ["Atlas", "مخزن البيانات"],
            "addresses": ["192.0.2.1"],
            "services": [],
        }
    }
    row = {
        "filename": "دليل.jsonl",
        "original": "Verified",
        "captured": "2026-12-20T07:00:00+00:00",
        "taskNumber": 1,
        "operation": 2,
        "attempt": 3,
        "sha256": "a" * 64,
        "applied": 2,
        "runs": [
            {"number": 1, "status": "Partial", "reason": "Earlier reading"},
            {"number": 2, "status": "Partial", "reason": "Accepted with gaps"},
        ],
    }
    receipts = [dict(row, number=f"E0001-EV-{i:03}") for i in range(1, 41)]
    doc = sample_report(assets, receipts)
    register, index = doc.tables
    assert [c.text for c in register.rows[1].cells] == [
        "H1",
        "Atlas\nمخزن البيانات",
        "192.0.2.1",
        "—",
    ]
    assert len(index.rows) == 41
    for table in doc.tables:
        assert not table.autofit and table.table_direction is False
        assert table.rows[0]._tr.find(".//" + qn("w:tblHeader")) is not None
        assert all(
            r._tr.find(".//" + qn("w:cantSplit")) is not None for r in table.rows
        )
        section = doc.sections[0]
        width = section.page_width - section.left_margin - section.right_margin
        assert sum(c.width for c in table.columns) <= width + 635
    for item, record in zip(receipts, index.rows[1:], strict=True):
        text = " ".join(c.text for c in record.cells)
        for value in (
            item["number"],
            row["sha256"],
            row["filename"],
            "T1 / O2",
            "Attempt 3",
            "Accepted with gaps",
        ):
            assert value in text
        assert "Earlier reading" not in text


def test_empty_registers_do_not_suggest_missing_measurements():
    doc = sample_report({}, [])
    assert not doc.tables
    paragraphs = [p.text for p in doc.paragraphs]
    assert "No assets in the accepted draft." in paragraphs
    assert "No evidence in the accepted draft." in paragraphs
