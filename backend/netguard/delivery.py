"""External delivery records, documented corrections and irreversible closure."""

import base64
import hashlib
import json
from datetime import UTC, datetime
from io import BytesIO

from docx import Document
from docx.opc.constants import RELATIONSHIP_TYPE
from flask import Blueprint, g

from . import engagements, notices, review, storage
from .engagements import invalid

routes = Blueprint("delivery", __name__, url_prefix="/api/v1")
BASE = "/engagements/<uuid:eid>"


def initialize(cur):
    """Keep archive permissions on the actual assignment periods that ended at closure."""
    cur.execute("ALTER TABLE engagement ADD COLUMN IF NOT EXISTS closed_at timestamptz")
    cur.execute(
        "ALTER TABLE engagement ADD COLUMN IF NOT EXISTS closed_by uuid REFERENCES account"
    )
    cur.execute("ALTER TABLE assignment ADD COLUMN IF NOT EXISTS final_name text")
    cur.execute("""CREATE TABLE IF NOT EXISTS delivery_event(
      engagement_id uuid NOT NULL REFERENCES report,
      edition integer NOT NULL CHECK(edition>0), kind text NOT NULL CHECK(kind IN ('Delivered','Under correction','Closed')),
      actor uuid NOT NULL REFERENCES account, actor_name text NOT NULL,
      occurred timestamptz NOT NULL DEFAULT clock_timestamp(), digest text NOT NULL, detail jsonb NOT NULL,
      PRIMARY KEY(engagement_id,edition,kind))""")
    cur.execute("""CREATE OR REPLACE TRIGGER protect_delivery BEFORE UPDATE OR DELETE ON delivery_event
        FOR EACH ROW EXECUTE FUNCTION guard_draft()""")
    # The working-copy counter also advances on saves. Only replacements advance the delivery edition.
    cur.execute("""CREATE OR REPLACE VIEW current_delivery AS
        SELECT p.engagement_id, n.edition,
          CASE WHEN correction.detail IS NOT NULL THEN 'Under correction'
            WHEN proof.detail IS NOT NULL THEN 'Delivered' ELSE 'Ready for delivery' END AS status,
          correction.detail AS correction
        FROM report p CROSS JOIN LATERAL
          (SELECT count(*)::integer+1 AS edition FROM report_correction c WHERE c.engagement_id=p.engagement_id) n
        LEFT JOIN delivery_event correction ON correction.engagement_id=p.engagement_id
          AND correction.edition=n.edition AND correction.kind='Under correction'
        LEFT JOIN delivery_event proof ON proof.engagement_id=p.engagement_id
          AND proof.edition=n.edition AND proof.kind='Delivered'
        WHERE p.approved IS NOT NULL""")


def listing(cur, eid=None):
    """Return the current approved edition of each report, excluding pending drafts."""
    cur.execute(
        """SELECT e.id,e.number,e.data->>'name',c.profile->>'name',e.closed_at,
        r.approved,r.digest,u.display_name,v.edition,v.status
        FROM current_delivery v JOIN report r USING(engagement_id)
        JOIN engagement e ON e.id=r.engagement_id JOIN client c ON c.id=e.client_id
        JOIN account u ON u.id=r.approved_by WHERE (%s OR e.id=%s) ORDER BY r.approved DESC""",
        (eid is None, eid),
    )
    return [
        {
            "id": str(i),
            "code": f"E{num:04}",
            "name": name,
            "client": client,
            "closed": closed.isoformat() if closed else None,
            "approved": approved.isoformat(),
            "digest": digest,
            "reviewer": reviewer,
            "edition": edition,
            "status": status,
        }
        for i, num, name, client, closed, approved, digest, reviewer, edition, status in cur.fetchall()
    ]


@routes.get("/reports")
def center():
    with storage.transaction() as cur:
        return {"items": listing(cur)}


@routes.get(BASE + "/report/preview")
def preview(eid):
    """Read the verified, approved Word file. Never leak subsequent working edits."""
    with storage.transaction() as cur:
        cur.execute("SELECT id FROM engagement WHERE id=%s FOR SHARE", (eid,))
        items = listing(cur, eid)
        if not items:
            return invalid("No approved report.", 404)
        cur.execute("SELECT document FROM report WHERE engagement_id=%s", (eid,))
        raw = bytes(cur.fetchone()[0])
        if hashlib.sha256(raw).hexdigest() != items[0]["digest"]:
            return invalid("Approved file verification failed.", 409)
        cur.execute(
            """SELECT kind,edition,actor_name,occurred,detail,digest FROM delivery_event
            WHERE engagement_id=%s ORDER BY occurred DESC""",
            (eid,),
        )
        events = [
            {
                "kind": k,
                "edition": n,
                "actor": a,
                "time": t.isoformat(),
                "detail": d,
                "digest": h,
            }
            for k, n, a, t, d, h in cur.fetchall()
        ]
        cur.execute(
            """SELECT corrected,reason,old_digest,new_digest,a.display_name FROM report_correction c
            JOIN account a ON a.id=c.actor WHERE engagement_id=%s ORDER BY corrected""",
            (eid,),
        )
        for n, (time, reason, old, new, actor) in enumerate(cur.fetchall(), 2):
            events.append(
                {
                    "kind": "Corrected",
                    "edition": n,
                    "actor": actor,
                    "time": time.isoformat(),
                    "detail": {"reason": reason, "previous": old},
                    "digest": new,
                }
            )
    doc = Document(BytesIO(raw))
    image = next(
        (
            base64.b64encode(r.target_part.blob).decode()
            for r in doc.part.rels.values()
            if r.reltype == RELATIONSHIP_TYPE.IMAGE and not r.is_external
        ),
        None,
    )
    return {
        "report": items[0],
        "events": sorted(events, key=lambda x: x["time"], reverse=True),
        "paragraphs": [
            {"style": p.style.name, "text": p.text}
            if p.text
            else {"style": "Map", "text": ""}
            for p in doc.paragraphs
            if p.text or p._p.xpath(".//w:drawing")
        ],
        "map": image,
    }


def details(kind, info, now):
    """Validate the external occurrence independently of the server recording time."""
    if kind == "Closed":
        return {} if g.body.get("confirm") is True else None
    names = (
        ("reason", "details")
        if kind == "Under correction"
        else ("delivered", "recipient", "method", "notes")
    )
    data = {}
    for key in names:
        value = g.body.get(key, "")
        if not review.text_ok(
            value, {"recipient": 160, "method": 120}.get(key, 500)
        ) or (key not in ("notes", "details") and not value.strip()):
            return None
        data[key] = value.strip()
    if kind == "Delivered":
        try:
            # The workstation and container clocks can differ. Explicit historic times
            # still require the approval bound and a timezone.
            at = (
                now
                if data["delivered"] == "now"
                else datetime.fromisoformat(data["delivered"])
            )
            if (
                not at.tzinfo
                or not datetime.fromisoformat(info["approved"]) <= at <= now
            ):
                return None
            data["delivered"] = at.astimezone(UTC).isoformat()
        except (ValueError, OverflowError):
            return None
    return data


@routes.post(BASE + "/closure", defaults={"kind": "Closed"})
@routes.post(BASE + "/report/delivery", defaults={"kind": "Delivered"})
@routes.post(BASE + "/report/request-correction", defaults={"kind": "Under correction"})
def record(eid, kind):
    """Serialize against approval and assignment changes. Download never invokes this path."""
    with storage.transaction() as cur:
        cur.execute("LOCK TABLE account IN SHARE ROW EXCLUSIVE MODE")
        cur.execute(
            """SELECT 1 FROM account WHERE id=%s AND active AND role='manager'
            AND session_digest=%s AND session_expiry>now()""",
            (g.user["id"], g.key),
        )
        if not cur.fetchone():
            return invalid("Session expired.", 401)
        cur.execute("SELECT id FROM engagement WHERE id=%s FOR UPDATE", (eid,))
        items = listing(cur, eid)
        if not items:
            return invalid("An approved report is required.", 409)
        info = items[0]
        if (
            type(g.body.get("edition")) is not int
            or g.body["edition"] != info["edition"]
            or g.body.get("digest") != info["digest"]
        ):
            return invalid("Report replaced. Review the current file.", 409)
        if (
            info["status"] == "Under correction"
            or (kind == "Closed" and (info["closed"] or info["status"] != "Delivered"))
            or (kind == "Delivered" and info["status"] != "Ready for delivery")
        ):
            return invalid("Action unavailable. Refresh the report.", 409)
        cur.execute("SELECT clock_timestamp()")
        detail = details(kind, info, cur.fetchone()[0])
        if detail is None:
            return invalid("Check required fields and delivery time against approval.")
        if kind == "Under correction":
            cur.execute(
                """SELECT 1 FROM assignment a JOIN account u ON a.user_id=u.id
                WHERE a.engagement_id=%s AND (a.end_at IS NULL OR a.final_name IS NOT NULL)
                AND a.role='reviewer' AND u.role=a.role AND u.active""",
                (eid,),
            )
            if not cur.fetchone():
                return invalid("An authorized reviewer is required.", 409)
        if kind == "Closed":
            cur.execute(
                """UPDATE engagement SET closed_at=clock_timestamp(),closed_by=%s,version=version+1
                WHERE id=%s RETURNING closed_at""",
                (g.user["id"], eid),
            )
            when = cur.fetchone()[0]
            cur.execute(
                """UPDATE assignment a SET final_name=u.display_name,end_at=%s,reason='Closed'
                FROM account u WHERE a.user_id=u.id AND a.engagement_id=%s AND a.end_at IS NULL""",
                (when, eid),
            )
        cur.execute(
            """INSERT INTO delivery_event(engagement_id,edition,kind,actor,actor_name,digest,detail)
            VALUES(%s,%s,%s,%s,%s,%s,%s)""",
            (
                eid,
                info["edition"],
                kind,
                g.user["id"],
                g.user["name"],
                info["digest"],
                json.dumps(detail),
            ),
        )
        if kind == "Under correction":
            notices.notify(
                cur, eid, "reviewer", "Report correction requested", "Drafts"
            )
        elif kind == "Closed":
            for role in ("reviewer", "analyst"):
                notices.notify(cur, eid, role, "Engagement closed", "Engagements")
        engagements.event(cur, eid, f"Report v{info['edition']} · {kind}")
        return {"recorded": True}, 200 if kind == "Closed" else 201
