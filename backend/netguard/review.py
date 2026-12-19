"""Acceptance is exclusive with return. Both take the same engagement lock."""

import json

from . import console, evidence, knowledge, notices
from .engagements import invalid


def initialize(cur):
    """One accepted snapshot and one current Word document per engagement."""
    cur.execute("""CREATE TABLE IF NOT EXISTS report(
        engagement_id uuid PRIMARY KEY REFERENCES engagement,
        draft_id uuid UNIQUE NOT NULL REFERENCES draft_version,
        reviewer uuid NOT NULL REFERENCES account, reviewer_name text NOT NULL,
        accepted timestamptz NOT NULL DEFAULT clock_timestamp(), judgments jsonb NOT NULL,
        working jsonb NOT NULL, version int NOT NULL DEFAULT 1,
        saved timestamptz NOT NULL DEFAULT clock_timestamp(), suggestion text,
        document bytea, digest text, approved timestamptz, approved_by uuid REFERENCES account,
        CHECK((document IS NULL)=(approved IS NULL)))""")
    cur.execute("""CREATE TABLE IF NOT EXISTS report_correction(
        engagement_id uuid NOT NULL REFERENCES report, actor uuid NOT NULL REFERENCES account,
        corrected timestamptz NOT NULL DEFAULT clock_timestamp(), reason text NOT NULL,
        old_digest text NOT NULL,new_digest text NOT NULL)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS report_template(
        singleton boolean PRIMARY KEY CHECK(singleton), settings jsonb NOT NULL)""")
    cur.execute("""INSERT INTO report_template VALUES(true,
        '{"organization":"NetGuard AI","header":"Assessment services","footer":"Confidential","logo":""}')
        ON CONFLICT DO NOTHING""")


def integrity(cur, eid, snapshot):
    """Recheck the exact originals relied on, never substitute newer receipts."""
    cur.execute(
        "SELECT id,original,sha256 FROM evidence WHERE engagement_id=%s ORDER BY serial FOR SHARE",
        (eid,),
    )
    live = {str(uid): (raw, digest) for uid, raw, digest in cur.fetchall()}
    blocked = []
    for receipt in snapshot["receipts"]:
        if receipt["original"] != "Verified":
            # Corrected submissions exclude these values and retain a gap warning.
            continue
        raw, digest = live.get(receipt["id"], (None, None))
        if (
            raw is None
            or digest != receipt["sha256"]
            or evidence.check(evidence.load_original(raw), digest) != "Verified"
        ):
            blocked.append(receipt["number"])
    return blocked


def text_ok(value, limit):
    """Restrict controls to line breaks and exclude invalid XML characters."""
    return (
        isinstance(value, str)
        and len(value) <= limit
        and all(ch == "\n" or ch.isprintable() for ch in value)
    )


def accept(cur, eid, did, snapshot, reviewer, body):
    """Resolve severity conflicts without overwriting either original source."""
    cases = snapshot["inventory"]["cases"]
    choices = body.get("judgments")
    if (
        set(body) != {"action", "judgments"}
        or not isinstance(choices, dict)
        or choices.keys() - cases.keys()
    ):
        return invalid("Judgments must refer to this draft.")
    for key, case in cases.items():
        entry = choices.get(key)
        if entry is None and key not in choices and not case["analysis"]["conflict"]:
            continue
        if (
            not isinstance(entry, dict)
            or set(entry) != {"severity", "priority", "reason"}
            or entry["severity"] not in knowledge.LEVELS
            or entry["priority"]
            not in (
                ("High", "Normal", "Low", "")
                if case["status"] == "Confirmed"
                else ("",)
            )
            or not text_ok(entry["reason"], 500)
            or not entry["reason"].strip()
        ):
            return invalid("Resolve conflicting severity and explain every judgment.")
    blocked = integrity(cur, eid, snapshot)
    if blocked:
        return invalid(
            "Verify the original evidence before accepting: " + ", ".join(blocked), 409
        )
    working = {"summary": "", "recommendations": {}, "map": False}
    cur.execute(
        """INSERT INTO report(engagement_id,draft_id,reviewer,reviewer_name,judgments,working)
        VALUES(%s,%s,%s,%s,%s,%s)""",
        (
            eid,
            did,
            reviewer["id"],
            reviewer["name"],
            json.dumps(choices),
            json.dumps(working),
        ),
    )
    console.record(cur,"Draft accepted",eid)
    notices.notify(cur,eid,"analyst","Draft accepted","Drafts")
    return {"id": str(did), "accepted": True}, 201
