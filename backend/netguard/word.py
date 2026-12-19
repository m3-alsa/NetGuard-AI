"""Editable English Word reports, built exclusively from the accepted snapshot."""

import base64
from io import BytesIO
from math import cos, sin, tau

from docx import Document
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
    for key, asset in inventory["assets"].items():
        doc.add_paragraph(
            "   /   ".join(
                [key, *asset["names"], *asset["addresses"], *asset["services"]]
            )
        )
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
                doc.add_paragraph("Recommendation:").runs[0].bold = True
                doc.add_paragraph(note)
    for key in snapshot["observations"].keys() - cases.keys():
        doc.add_paragraph(key + " was previously observed. Resolution is unverified.")
    doc.add_heading("Evidence index", 1)
    for r in snapshot["receipts"]:
        doc.add_paragraph(
            f"{r['number']}   /   {r['filename']}   /   {r['original']}   /   {r['captured']}"
        )
        doc.add_paragraph("SHA-256: " + r["sha256"])
        for run in r["runs"]:
            if run["number"] == r["applied"] and run["status"] == "Partial":
                doc.add_paragraph("Partial coverage: " + run.get("reason", ""))
    output = BytesIO()
    doc.save(output)
    return output.getvalue()
