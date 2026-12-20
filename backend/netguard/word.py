"""Editable English Word reports, built exclusively from the accepted snapshot."""

import base64
from io import BytesIO
from math import cos, sin, tau

from docx import Document
from docx.enum.table import WD_TABLE_DIRECTION
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor
from PIL import Image, ImageDraw, ImageFont


def sanitize_logo(encoded):
    """Decode a bounded PNG and strip metadata before storage or embedding."""
    if not isinstance(encoded, str) or len(encoded) > 350000:
        raise ValueError
    if not encoded:
        return ""
    with Image.open(
        BytesIO(base64.b64decode(encoded, validate=True)), formats=["PNG"]
    ) as image:
        if max(image.size) > 1600 or image.is_animated:
            raise ValueError
        image.thumbnail((420, 180))
        clean = image.convert("RGBA")
        clean.info.clear()
        out = BytesIO()
        clean.save(out, format="PNG")
        return base64.b64encode(out.getvalue()).decode()


def map_png(inventory):
    """Draw only explicit links. Isolated nodes stay isolated."""
    keys = list(inventory["assets"])
    points = {
        k: (490 + 335 * cos(tau * i / len(keys)), 270 + 185 * sin(tau * i / len(keys)))
        for i, k in enumerate(keys)
    }
    canvas = Image.new("RGB", (980, 540), "#f0f6fc")
    draw = ImageDraw.Draw(canvas)
    for link in inventory["links"]:
        draw.line([points[k] for k in link["ends"]], fill="#2587a4", width=6)
    font = ImageFont.load_default(size=26)
    for key, (x, y) in points.items():
        draw.rounded_rectangle(
            (x - 98, y - 39, x + 98, y + 39), radius=14, fill="#103156"
        )
        draw.text((x, y), key, fill="white", anchor="mm", font=font)
    out = BytesIO()
    canvas.save(out, format="PNG")
    return out.getvalue()


def register_row(table, values, position):
    """Keep each record together and repeat the first row when Word paginates."""
    row = table.add_row()
    props = row._tr.get_or_add_trPr()
    props.append(OxmlElement("w:cantSplit"))
    if position == 0:
        props.append(OxmlElement("w:tblHeader"))

    cells = row.cells
    for col, (cell, value) in enumerate(zip(cells, values, strict=True)):
        shade = OxmlElement("w:shd")
        shade.set(
            qn("w:fill"),
            "153756" if not position else ("EAF3FA" if position % 2 else "F6F9FC"),
        )
        cell._tc.get_or_add_tcPr().append(shade)
        paragraph = cell.paragraphs[0]
        fmt = paragraph.paragraph_format
        fmt.space_before = Pt(5)
        fmt.space_after = Pt(5)
        fmt.line_spacing = 1.05
        fmt.keep_with_next = position == 0
        run = paragraph.add_run(value)
        run.bold = not position or col == 0
        run.font.size = Pt(10)
        if not position:
            run.font.color.rgb = RGBColor.from_string("FFFFFF")
    return cells


def register_table(doc, headings, percentages):
    """Use the printable width. Long values must wrap without widening the page."""
    section = doc.sections[-1]
    width = section.page_width - section.left_margin - section.right_margin
    table = doc.add_table(rows=0, cols=len(headings))
    table.autofit = False
    table.table_direction = WD_TABLE_DIRECTION.LTR
    for column, percent in zip(table.columns, percentages, strict=True):
        column.width = round(width * percent / 100)
    register_row(table, headings, 0)
    return table


def asset_register(doc, assets):
    """Keep all observed values in their original language and order."""
    if not assets:
        doc.add_paragraph("No assets in the accepted draft.")
        return
    table = register_table(
        doc, ("Asset", "Names", "Addresses", "Services"), (12, 29, 30, 29)
    )
    for i, (key, asset) in enumerate(assets.items(), 1):
        values = [
            "\n".join(asset[field]) or "—"
            for field in ("names", "addresses", "services")
        ]
        register_row(table, [key, *values], i)


def evidence_index(doc, receipts):
    """Keep the receipt ID and attempt even when two original files hash identically."""
    if not receipts:
        doc.add_paragraph("No evidence in the accepted draft.")
        return
    table = register_table(doc, ("Evidence ID", "Source and integrity"), (23, 77))
    for i, r in enumerate(receipts, 1):
        first, details = register_row(table, (r["number"], r["filename"]), i)
        origin = first.paragraphs[0].add_run(
            f"\nT{r['taskNumber']} / O{r['operation']}\nAttempt {r['attempt']}"
        )
        origin.font.size = Pt(9)
        paragraph = details.paragraphs[0]
        paragraph.runs[0].bold = True
        status = paragraph.add_run(f"   /   Original: {r['original']}")
        status.font.size = Pt(10)
        captured = paragraph.add_run(f"\nCaptured: {r['captured']}")
        captured.font.size = Pt(9)
        # No spaces or hyphens inside the digest, so copy/paste preserves all 64 characters.
        digest = paragraph.add_run("\nSHA-256: " + r["sha256"])
        digest.font.name = "Consolas"
        digest.font.size = Pt(8.5)
        for run in r["runs"]:
            if run["number"] == r["applied"] and run["status"] == "Partial":
                note = paragraph.add_run("\nPartial coverage: " + run.get("reason", ""))
                note.font.size = Pt(10)
                note.font.color.rgb = RGBColor.from_string("934300")


def render(snapshot, number, judgments, working, brand, reviewer):
    """Create a self-contained document. No external images, HTML or field codes."""
    doc = Document()
    job = snapshot["job"]
    inventory = snapshot["inventory"]
    cases = inventory["cases"]
    section = doc.sections[0]
    section.left_margin = section.right_margin = Inches(0.85)
    normal = doc.styles["Normal"]
    normal.font.name = "Calibri"
    normal.font.size = Pt(11)
    normal.font.color.rgb = RGBColor.from_string("173450")
    head = section.header.paragraphs[0]
    if brand["logo"]:
        head.add_run().add_picture(
            BytesIO(base64.b64decode(brand["logo"])), height=Inches(0.36)
        )
    head.add_run(
        "   " + brand["organization"] + "   /   " + brand["header"]
    ).bold = True
    section.footer.paragraphs[0].text = (
        brand["footer"] + "   |   " + job["code"] + "   /   NetGuard AI"
    )
    doc.core_properties.author = brand["organization"]
    doc.core_properties.title = "Assessment report " + job["code"]
    doc.add_heading("Security assessment", 0)
    doc.add_paragraph(job["organization"] + "   /   " + job["name"], "Subtitle")
    doc.add_paragraph(
        f"Reference {job['code']}   |   Accepted draft v{number}   |   Reviewer: {reviewer}"
    )
    doc.add_heading("Executive summary", 1)
    doc.add_paragraph(working["summary"])
    confirmed = sum(c["status"] == "Confirmed" for c in cases.values())
    doc.add_paragraph(
        f"{len(inventory['assets'])} assets   /   {confirmed} confirmed findings   /   {len(cases) - confirmed} potential findings"
    )
    doc.add_heading("Scope and coverage", 1)
    doc.add_paragraph(job["scope"])
    doc.add_paragraph("Exclusions: " + (job["exclusions"] or "None recorded"))
    doc.add_paragraph(f"Period: {job['start']} to {job['end']}")
    for task in snapshot["tasks"]:
        doc.add_paragraph(
            f"T{task['number']}   {task['name']}   /   {task['status']}", "Heading 2"
        )
        for i, op in enumerate(task["operations"], 1):
            doc.add_paragraph(
                f"O{i}   {op['name']}   /   {op['status']}   /   Attempts: {len(op['attempts'])}",
                "List Bullet",
            )
            for a in op["attempts"]:
                if d := a.get("decision"):
                    doc.add_paragraph(f"{d['action']}: {d['reason']} {d['note']}")
    for warning in snapshot["warnings"]:
        doc.add_paragraph(warning, "List Bullet")
    doc.add_heading("Asset register", 1)
    asset_register(doc, inventory["assets"])
    if working["map"]:
        doc.add_heading("Verified relationships", 2)
        doc.add_picture(BytesIO(map_png(inventory)), width=Inches(6))
    doc.add_heading("Findings and recommendations", 1)
    for state in ("Confirmed", "Potential"):
        doc.add_heading(state, 2)
        for key, case in cases.items():
            if case["status"] != state:
                continue
            doc.add_heading(key, 3)
            decision = judgments.get(key, {})
            ref = case["analysis"]["reference"] or {}
            doc.add_paragraph(
                f"Service: {case['service'] or 'Unspecified'}   |   Observed severity: {case['severity'] or 'Unrated'}"
            )
            doc.add_paragraph(
                f"Reference: {ref.get('source', 'Unavailable')}   /   Knowledge v{inventory['knowledge']['version']}   /   Severity: {ref.get('severity') or 'Unrated'}"
            )
            if decision:
                doc.add_paragraph(
                    "Reviewer severity: "
                    + decision["severity"]
                    + "   /   "
                    + decision["reason"]
                )
            if state == "Confirmed":
                doc.add_paragraph(
                    "Priority: "
                    + (
                        decision.get("priority")
                        or case["analysis"]["priority"]
                        or "Unassigned"
                    )
                )
            else:
                doc.add_paragraph(case["missing"] or "Requires verification")
            doc.add_paragraph(
                "Evidence: "
                + ", ".join(f"{s['number']} L{s['line']}" for s in case["sources"])
            )
            if note := working["recommendations"].get(key):
                # Keep the heading and the first words together at page boundaries.
                recommendation = doc.add_paragraph()
                recommendation.paragraph_format.widow_control = True
                recommendation.add_run("Recommendation: ").bold = True
                recommendation.add_run(note)
    for key in snapshot["observations"].keys() - cases.keys():
        doc.add_paragraph(key + " was previously observed. Resolution is unverified.")
    doc.add_heading("Evidence index", 1)
    evidence_index(doc, snapshot["receipts"])
    output = BytesIO()
    doc.save(output)
    return output.getvalue()
