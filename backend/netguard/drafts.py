"""Engagement-wide previews and immutable submissions. A return never edits a draft."""

import hashlib
import json
from uuid import uuid4

from flask import Blueprint, g, request

from . import asset_samples, assets, console, evidence, notices, review, storage
from .engagements import invalid

routes = Blueprint(
    "drafts", __name__, url_prefix="/api/v1/engagements/<uuid:eid>/drafts"
)


def initialize(cur):
    """Co-locate version and mandatory snapshot. Keep decisions append-only."""
    cur.execute("""CREATE TABLE IF NOT EXISTS draft_version(
        id uuid PRIMARY KEY, engagement_id uuid NOT NULL REFERENCES engagement,
        number integer NOT NULL CHECK(number>0), author uuid NOT NULL REFERENCES account,
        author_name text NOT NULL, submitted timestamptz NOT NULL DEFAULT clock_timestamp(),
        revision text NOT NULL, snapshot jsonb NOT NULL CHECK(jsonb_typeof(snapshot)='object'),
        UNIQUE(engagement_id,number), UNIQUE(engagement_id,revision))""")
    cur.execute("""CREATE TABLE IF NOT EXISTS draft_return(
        draft_id uuid PRIMARY KEY REFERENCES draft_version,
        reviewer uuid NOT NULL REFERENCES account, reviewer_name text NOT NULL,
        decided timestamptz NOT NULL DEFAULT clock_timestamp(),
        reason text NOT NULL CHECK(length(trim(reason))>0),
        notes jsonb NOT NULL CHECK(jsonb_typeof(notes)='array'))""")
    cur.execute("""CREATE OR REPLACE FUNCTION guard_draft() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Submitted drafts and returns are immutable'; END; $$""")
    for table in ("draft_version", "draft_return"):
        cur.execute(f"""CREATE OR REPLACE TRIGGER protect_draft BEFORE DELETE OR UPDATE ON {table}
            FOR EACH ROW EXECUTE FUNCTION guard_draft()""")


def authorize(cur, eid, *, correction=False):
    """Lock the engagement first, then re-check current assignments and session."""
    cur.execute(
        """SELECT e.number,e.data,e.dictionary_version,c.profile->>'name',e.closed_at
        FROM engagement e JOIN client c ON c.id=e.client_id
        WHERE e.id=%s AND approved IS NOT NULL"""
        + (" FOR SHARE OF e" if request.method == "GET" else " FOR UPDATE OF e"),
        (eid,),
    )
    row = cur.fetchone()
    if not row or (row[4] and request.method != "GET" and not correction):
        return None
    cur.execute(
        """SELECT a.role,a.id,u.id,u.display_name,
        u.session_digest=%s AND u.session_expiry>now()
        FROM assignment a JOIN account u ON u.id=a.user_id AND u.role=a.role
        WHERE a.engagement_id=%s AND (a.end_at IS NULL OR a.final_name IS NOT NULL) AND u.active FOR SHARE OF a""",
        (g.key, eid),
    )
    people = {}
    for role, assignment, user, name, valid in cur.fetchall():
        if role == g.user["role"] and (not valid or str(user) != g.user["id"]):
            return None
        people[role] = {"id": str(user), "name": name, "assignment": str(assignment)}
    if g.user["role"] not in people:
        return None
    number, data, dictionary, organization, closed = row
    return {
        "id": str(eid),
        "code": f"E{number:04}",
        "organization": organization,
        "dictionary": dictionary,
        "closed": bool(closed),
        "people": people,
        **{k: data[k] for k in ("name", "start", "end", "scope", "exclusions")},
    }


def versions(cur, eid):
    """Preserve original author names even after reassignment or account changes."""
    cur.execute(
        """SELECT d.id,d.number,d.author,d.author_name,d.submitted,
            r.reviewer_name,r.decided,r.reason,r.notes,p.accepted
        FROM draft_version d LEFT JOIN draft_return r ON r.draft_id=d.id LEFT JOIN report p ON p.draft_id=d.id
        WHERE d.engagement_id=%s ORDER BY d.number DESC""",
        (eid,),
    )
    return [
        {
            "id": str(uid),
            "number": number,
            "authorId": str(author),
            "accepted": accepted.isoformat() if accepted else None,
            "author": name,
            "time": at.isoformat(),
            "decision": None
            if not decided
            else {
                "reviewer": reviewer,
                "time": decided.isoformat(),
                "reason": reason,
                "notes": notes,
            },
        }
        for uid, number, author, name, at, reviewer, decided, reason, notes, accepted in cur.fetchall()
    ]


def collect_receipt(state, item, rows, history, mapping=None):
    """Record each receipt once per case even when it has been read repeatedly."""
    if not item["usable"] or state["source"] not in asset_samples.PROFILE_NAMES:
        return
    seen = {}
    for run in state["runs"]:
        if run.get("decision") != "Applied":
            continue
        current = run["number"] == state["applied"]
        for row, src in assets.reading_rows(state["id"], state, run, True):
            if current:
                rows.append((row, src))
            if "case" in row:
                key = row["asset"] + "/" + assets.dictionary.normalize(mapping or {},row)["case"]
                seen[key] = {
                    **src,
                    "reading": run["number"],
                    "captured": state["captured"],
                    "current": current,
                }
    for key, entry in seen.items():
        history.setdefault(key, []).append(entry)


def preview(cur, eid, job, correction):
    """Build from authoritative rows, without raw evidence, filters or client-supplied values."""
    cur.execute(
        "SELECT state FROM analyst_task WHERE engagement_id=%s ORDER BY number FOR SHARE",
        (eid,),
    )
    tasks = [row[0] for row in cur.fetchall()]
    cur.execute(
        """SELECT state,original,sha256 FROM evidence WHERE engagement_id=%s
        ORDER BY serial FOR SHARE""",
        (eid,),
    )
    receipts = []
    rows = []
    history = {}
    blockers = []
    warnings = []
    if "reviewer" not in job["people"]:
        blockers.append("No reviewer assigned")
    if not tasks:
        blockers.append("No assessment work to submit")
    for task in tasks:
        if task["status"] != "Completed":
            warnings.append(f"T{task['number']} · {task['status']}")
        for i, op in enumerate(task["operations"], 1):
            if op["status"] == "Skipped":
                warnings.append(f"T{task['number']} · O{i} skipped · coverage gap")
    received=cur.fetchall()
    mapping=assets.dictionary.pinned(cur,eid)
    for state, raw, digest in received:
        item = evidence.view(state, raw, digest, False)
        item["runs"] = [
            {k: v for k, v in run.items() if k != "values"} for run in state["runs"]
        ]
        receipts.append(item)
        collect_receipt(state, item, rows, history, mapping)
        if item["original"] != "Verified":
            # A corrected snapshot can retain a mismatched reference, never its values.
            excluded = correction and item["original"] == "Mismatch"
            target = blockers if item["applied"] and not excluded else warnings
            target.append(
                item["number"]
                + " · original "
                + item["original"]
                + " · values excluded from coverage"
            )
            continue
        if item["attention"] or not item["applied"]:
            warnings.append(
                item["number"] + " · " + (item["attention"] or "Not applied")
            )
        elif item["runs"][item["applied"] - 1]["status"] == "Partial":
            warnings.append(item["number"] + " · partial coverage")
    inventory = assets.project(cur, eid, False, rows=rows)
    # Only the applied edition belongs to a submission. Unpublished comparisons
    # must not be mistaken for observations or invalidate an otherwise stable preview.
    inventory.pop("revision")
    inventory["knowledge"] = {"version": inventory["knowledge"]["version"]}
    for key, case in inventory["cases"].items():
        if case["status"] == "Potential":
            warnings.append(key + " · potential")
        if case["analysis"]["conflict"]:
            warnings.append(key + " · severity conflict")
    for key, field in inventory["fields"].items():
        if len(field["options"]) > 1 and (
            not field["choice"] or field["choice"]["mode"] == "ambiguous"
        ):
            warnings.append(key + " · unresolved values")
    return {
        "job": job,
        "tasks": tasks,
        "receipts": receipts,
        "observations": history,
        "inventory": inventory,
        "blockers": blockers,
        "warnings": warnings,
    }


@routes.route("", methods=["GET", "POST"])
def listing(eid):
    """Serialize all transitions. A replay cannot create a second version."""
    with storage.transaction() as cur:
        job = authorize(cur, eid)
        if not job:
            return invalid("Engagement unavailable.", 404)
        history = versions(cur, eid)
        latest = history[0] if history else None
        pending = latest and not latest["decision"]
        data = None if pending else preview(cur, eid, job, bool(latest))
        revision = hashlib.sha256(
            json.dumps([latest, data], sort_keys=True).encode()
        ).hexdigest()
        if request.method == "GET":
            return {"history": history, "preview": data, "revision": revision}
        if not data or data["blockers"] or revision != g.body.get("revision"):
            return invalid("Submission unavailable. Review the refreshed preview.", 409)
        uid = uuid4()
        author = job["people"]["analyst"]
        cur.execute(
            """INSERT INTO draft_version(id,engagement_id,number,author,author_name,revision,snapshot)
            VALUES(%s,%s,%s,%s,%s,%s,%s)""",
            (
                uid,
                eid,
                len(history) + 1,
                author["id"],
                author["name"],
                revision,
                json.dumps(data),
            ),
        )
        console.record(cur, "Draft submitted", eid)
        notices.notify(cur, eid, "reviewer", "Draft submitted", "Drafts")
        return {"id": str(uid)}, 201


def valid_text(text):
    return (
        isinstance(text, str)
        and 0 < len(text) <= 500
        and bool(text.strip())
        and not any(
            ch != "\n" and ord(ch) < 32 or 0xD800 <= ord(ch) <= 0xDFFF for ch in text
        )
    )


@routes.get("/<uuid:did>")
@routes.post("/<uuid:did>/decision")
def detail(eid, did):
    """Bind every optional note to a finding in this exact frozen version."""
    with storage.transaction() as cur:
        job = authorize(cur, eid)
        if not job:
            return invalid("Engagement unavailable.", 404)
        cur.execute(
            "SELECT snapshot FROM draft_version WHERE engagement_id=%s AND id=%s",
            (eid, did),
        )
        row = cur.fetchone()
        if not row:
            return invalid("Draft unavailable.", 404)
        snapshot = row[0]
        if request.method == "GET":
            return snapshot
        current = versions(cur, eid)[0]
        if current["id"] != str(did) or current["decision"] or current["accepted"]:
            return invalid("Draft already reviewed.", 409)
        if g.body.get("action") == "accept":
            return review.accept(
                cur, eid, did, snapshot, job["people"]["reviewer"], g.body
            )
        reason = g.body.get("reason")
        notes = g.body.get("notes", [])
        keys = {f"{did}:{k}" for k in snapshot["inventory"]["cases"]}
        if (
            set(g.body) - {"reason", "notes"}
            or not valid_text(reason)
            or not isinstance(notes, list)
            or any(
                not isinstance(n, dict)
                or set(n) != {"finding", "text"}
                or not isinstance(n["finding"], str)
                or n["finding"] not in keys
                or not valid_text(n["text"])
                for n in notes
            )
        ):
            return invalid("Provide a return reason and valid notes on this version.")
        reviewer = job["people"]["reviewer"]
        cur.execute(
            """INSERT INTO draft_return(draft_id,reviewer,reviewer_name,reason,notes)
            VALUES(%s,%s,%s,%s,%s)""",
            (did, reviewer["id"], reviewer["name"], reason.strip(), json.dumps(notes)),
        )
        console.record(cur, "Draft returned", eid)
        notices.notify(cur, eid, "analyst", "Draft returned", "Drafts")
        return {"id": str(did)}, 201
