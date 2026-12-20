"""Reviewer working copy, manual approval and manager-only distribution of approved files."""

import hashlib
import json
from io import BytesIO

from flask import Blueprint, g, request, send_file
from PIL import Image

from . import assistance, console, drafts, notices, review, storage, word
from .engagements import invalid

routes = Blueprint("reports", __name__, url_prefix="/api/v1")
BASE = "/engagements/<uuid:eid>/report"


def branding(cur):
    cur.execute("SELECT settings FROM report_template WHERE singleton FOR SHARE")
    return cur.fetchone()[0]


@routes.route("/report-template", methods=["GET", "POST"])
def template():
    """Manager-owned presentation settings never change an existing approved file."""
    with storage.transaction() as cur:
        if request.method == "GET":
            return branding(cur)
        body = g.body
        if (
            set(body) != {"organization", "header", "footer", "logo"}
            or not all(
                review.text_ok(body[k], 100)
                for k in ("organization", "header", "footer")
            )
            or not body["organization"].strip()
        ):
            return invalid("Check the organization and template text.")
        try:
            body["logo"] = word.sanitize_logo(body["logo"])
        except (ValueError, OSError, SyntaxError, Image.DecompressionBombError):
            return invalid("Use a small static PNG logo.")
        cur.execute(
            "UPDATE report_template SET settings=%s WHERE singleton",
            (json.dumps(body),),
        )
        console.record(cur, "Report template updated", category="System")
        return body


def read(cur, eid, *, correction=False):
    """Resolve a report only through the current reviewer assignment."""
    job = drafts.authorize(cur, eid, correction=correction)
    if not job:
        return None
    cur.execute(
        """SELECT d.snapshot,d.number,p.version,p.working,p.judgments,p.saved,
        p.approved,p.digest,p.suggestion,p.reviewer_name
        FROM report p JOIN draft_version d ON p.draft_id=d.id AND p.engagement_id=d.engagement_id
        WHERE p.engagement_id=%s""",
        (eid,),
    )
    row = cur.fetchone()
    if not row:
        return None
    (
        snapshot,
        number,
        version,
        working,
        judgments,
        saved,
        approved,
        digest,
        suggestion,
        reviewer,
    ) = row
    cur.execute(
        "SELECT correction FROM current_delivery WHERE engagement_id=%s", (eid,)
    )
    pending = cur.fetchone()
    return snapshot, {
        "closed": job["closed"],
        "request": pending[0] if pending else None,
        "number": number,
        "version": version,
        "working": working,
        "judgments": judgments,
        "saved": saved.isoformat(),
        "approved": approved.isoformat() if approved else None,
        "digest": digest,
        "suggestion": suggestion,
        "reviewer": reviewer,
    }


@routes.get(BASE)
def editor(eid):
    with storage.transaction() as cur:
        record = read(cur, eid)
        if not record:
            return invalid("No accepted draft available.", 404)
        snapshot, state = record
        state["brand"] = branding(cur)
        state["modelConfigured"] = console.model_configured()
        state["blocked"] = review.integrity(cur, eid, snapshot)
        cur.execute(
            """SELECT corrected,reason,old_digest,new_digest,a.display_name FROM report_correction c
            JOIN account a ON a.id=c.actor WHERE engagement_id=%s ORDER BY corrected DESC""",
            (eid,),
        )
        state["corrections"] = [
            {
                "time": t.isoformat(),
                "reason": reason,
                "old": old,
                "new": new,
                "actor": actor,
            }
            for t, reason, old, new, actor in cur.fetchall()
        ]
        return state


def valid_copy(data, snapshot):
    if not isinstance(data, dict) or set(data) != {"summary", "recommendations", "map"}:
        return False
    notes = data["recommendations"]
    return (
        review.text_ok(data["summary"], 4000)
        and isinstance(data["map"], bool)
        and (not data["map"] or bool(snapshot["inventory"]["assets"]))
        and isinstance(notes, dict)
        and all(
            key in snapshot["inventory"]["cases"] and review.text_ok(text, 1600)
            for key, text in notes.items()
        )
    )


@routes.put(BASE + "/working-copy")
@routes.post(BASE + "/approve")
@routes.post(BASE + "/correction")
def save(eid):
    """Only an explicit manager request permits a report-only correction in the archive."""
    correction = request.path.endswith("/correction")
    with storage.transaction() as cur:
        record = read(cur, eid, correction=correction)
        if not record:
            return invalid("No accepted draft available.", 404)
        snapshot, state = record
        if (
            type(g.body.get("version")) is not int
            or state["version"] != g.body["version"]
        ):
            return invalid("Report changed. Reload before editing.", 409)
        if correction:
            if not state["closed"] or not state["request"]:
                return invalid("No authorized archive correction.", 409)
            if not valid_copy(g.body.get("working"), snapshot):
                return invalid("Invalid correction.")
            state["working"] = g.body["working"]
        if request.method == "PUT":
            data = g.body.get("working")
            if not valid_copy(data, snapshot):
                return invalid("Check summary, map and finding references.")
            cur.execute(
                """UPDATE report SET working=%s,version=version+1,saved=clock_timestamp()
                WHERE engagement_id=%s""",
                (json.dumps(data), eid),
            )
        else:
            reason = g.body.get("reason", "")
            if state["approved"] and (
                not review.text_ok(reason, 500) or not reason.strip()
            ):
                return invalid("Explain this correction.")
            if not state["working"]["summary"].strip():
                return invalid("Provide an English summary before approval.")
            if review.integrity(cur, eid, snapshot):
                return invalid("Original evidence unavailable. Approval blocked.", 409)
            raw = word.render(
                snapshot,
                state["number"],
                state["judgments"],
                state["working"],
                branding(cur),
                g.user["name"],
            )
            digest = hashlib.sha256(raw).hexdigest()
            if state["approved"]:
                cur.execute(
                    """INSERT INTO report_correction(engagement_id,actor,reason,old_digest,new_digest)
                    VALUES(%s,%s,%s,%s,%s)""",
                    (eid, g.user["id"], reason.strip(), state["digest"], digest),
                )
            cur.execute(
                """UPDATE report SET document=%s,digest=%s,approved=clock_timestamp(),
                approved_by=%s,working=%s,saved=clock_timestamp(),version=version+1 WHERE engagement_id=%s""",
                (raw, digest, g.user["id"], json.dumps(state["working"]), eid),
            )
            notices.notify(cur, eid, "manager", "Report ready for delivery", "Reports")
            console.record(
                cur,
                "Report corrected" if state["approved"] else "Report approved",
                eid,
                sensitive=True,
            )
        return {"version": state["version"] + 1}


@routes.get("/engagements/<uuid:eid>/drafts/<uuid:did>/map.png")
def frozen_map(eid, did):
    """Render the same verified edges as the optional Word image."""
    with storage.transaction() as cur:
        if not drafts.authorize(cur, eid):
            return invalid("Draft unavailable.", 404)
        cur.execute(
            "SELECT snapshot FROM draft_version WHERE engagement_id=%s AND id=%s",
            (eid, did),
        )
        row = cur.fetchone()
        if not row or not row[0]["inventory"]["assets"]:
            return invalid("Map unavailable.", 404)
        return send_file(
            BytesIO(word.map_png(row[0]["inventory"])), mimetype="image/png"
        )


@routes.get(BASE + "/document")
def document(eid):
    """Never expose the working copy as an approved deliverable."""
    with storage.transaction() as cur:
        if g.user["role"] == "reviewer" and not drafts.authorize(cur, eid):
            return invalid("Report unavailable.", 404)
        cur.execute(
            """SELECT p.document,p.digest,e.number FROM report p
            JOIN engagement e ON e.id=p.engagement_id WHERE engagement_id=%s AND p.approved IS NOT NULL""",
            (eid,),
        )
        row = cur.fetchone()
        if not row:
            return invalid("No approved document.", 404)
        raw, digest, number = row
        if hashlib.sha256(raw).hexdigest() != digest:
            return invalid("File verification failed.", 409)
        return send_file(
            BytesIO(bytes(raw)),
            as_attachment=True,
            download_name=f"NetGuard-E{number:04}.docx",
            mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )


@routes.post(BASE + "/suggest")
def suggest(eid):
    """Serialize inference per acceptance without holding an engagement lock during inference."""
    with storage.transaction() as cur:
        record = read(cur, eid)
        if not record:
            return invalid("No accepted draft available.", 404)
        snapshot, state = record
        if not any(
            c["definition"] == "owner-missing" and c["status"] == "Confirmed"
            for c in snapshot["inventory"]["cases"].values()
        ):
            return invalid("No supported confirmed finding.")
        if state["suggestion"]:
            return {"text": state["suggestion"]}
    with storage.transaction() as cur:
        cur.execute(
            "SELECT pg_try_advisory_xact_lock(hashtextextended(%s,0))", (str(eid),)
        )
        if not cur.fetchone()[0]:
            return invalid("A suggestion is already being generated.", 409)
        cur.execute("SELECT suggestion FROM report WHERE engagement_id=%s", (eid,))
        text = cur.fetchone()[0]
        if not text:
            result = assistance.suggest_owner(assistance.local_model)
            if not result.text:
                console.record(cur,"Local suggestion unavailable",eid,category="Errors")
                return invalid(
                    "Local suggestion unavailable. Continue editing manually.", 503
                )
            if not drafts.authorize(cur, eid):
                return invalid("Report unavailable.", 404)
            text = result.text
            cur.execute(
                "UPDATE report SET suggestion=%s WHERE engagement_id=%s", (text, eid)
            )
    with storage.transaction() as cur:
        if not drafts.authorize(cur, eid):
            return invalid("Report unavailable.", 404)
        return {"text": text}
