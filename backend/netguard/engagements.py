"""Local engagement registry. No network operations."""

import json
import re
from datetime import UTC, datetime
from io import BytesIO
from ipaddress import collapse_addresses, ip_address, ip_network
from uuid import uuid4

from flask import Blueprint, g, request, send_file

from . import console, notices, storage

routes = Blueprint("engagements", __name__, url_prefix="/api/v1")
roles = ("analyst", "reviewer")
client_fields = [
    "name",
    "sector",
    "address",
    "contact",
    "representative",
    "position",
    "phone",
    "email",
    "notes",
]
fields = [
    "name",
    "reference",
    "contractStart",
    "contractEnd",
    "description",
    "notes",
    "start",
    "end",
    "scope",
    "exclusions",
    "analyst",
    "reviewer",
]


def initialize(cur):
    cur.execute("""CREATE TABLE IF NOT EXISTS client(
      id uuid PRIMARY KEY, profile jsonb NOT NULL, created timestamptz DEFAULT now(),
      archived timestamptz, creator uuid REFERENCES account)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS engagement(
      id uuid PRIMARY KEY, number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
      client_id uuid NOT NULL REFERENCES client, manager_id uuid NOT NULL REFERENCES account,
      version int NOT NULL DEFAULT 1, data jsonb NOT NULL, step int NOT NULL,
      approved timestamptz, dictionary_version text, document bytea)""")
    cur.execute("""CREATE TABLE IF NOT EXISTS assignment(
      id uuid PRIMARY KEY, engagement_id uuid NOT NULL REFERENCES engagement,
      user_id uuid NOT NULL REFERENCES account, role text NOT NULL,
      start_at timestamptz NOT NULL DEFAULT now(), end_at timestamptz, reason text)""")
    cur.execute("""CREATE UNIQUE INDEX IF NOT EXISTS current_assignment
      ON assignment(engagement_id,role) WHERE end_at IS NULL""")
    cur.execute("""CREATE TABLE IF NOT EXISTS engagement_event(
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      engagement_id uuid REFERENCES engagement, actor uuid REFERENCES account,
      message text NOT NULL, occurred timestamptz DEFAULT now())""")


def invalid(message, status=400):
    return {"message": message}, status


def clean(data, keys):
    result = {}
    for key in keys:
        value = data.get(key, "")
        if (
            not isinstance(value, str)
            or "\x00" in value
            or len(value) > (8000 if key in ("scope", "exclusions") else 500)
        ):
            raise ValueError("Invalid or oversized " + key)
        result[key] = value.strip()
    return result


@routes.errorhandler(ValueError)
def bad_input(exc):
    return invalid(str(exc))


def moment(value):
    try:
        t = datetime.fromisoformat(value)
        if t.tzinfo:
            return t.astimezone(UTC)
    except (ValueError, OverflowError):
        pass
    raise ValueError("Select both authorization dates and times.")


def period(data, at):
    if at < moment(data["start"]):
        return "Scheduled"
    return "Valid" if at < moment(data["end"]) else "Expired"


def networks(value):
    try:
        if "%" in value:
            raise ValueError()
        return [ip_network(line.strip()) for line in value.splitlines() if line.strip()]
    except ValueError:
        raise ValueError(
            "Use one IP address or aligned CIDR network per line."
        ) from None


def allowed(data, address, at):
    ip = ip_address(address)
    return (
        period(data, at) == "Valid"
        and any(ip in n for n in networks(data["scope"]))
        and not any(ip in n for n in networks(data["exclusions"]))
    )


def validate(data):
    if not data["name"] or not data["reference"]:
        raise ValueError("Enter a name and contract reference.")
    start, end = moment(data["start"]), moment(data["end"])
    if start >= end:
        raise ValueError("Authorization must end after it starts.")
    for field in ("contractStart", "contractEnd"):
        if data[field]:
            try:
                datetime.strptime(data[field], "%Y-%m-%d")
            except ValueError:
                raise ValueError("Invalid contract date.") from None
    if data["contractEnd"] and data["contractStart"] > data["contractEnd"]:
        raise ValueError("Check contract dates.")
    data.update(start=start.isoformat(), end=end.isoformat())
    validate_scope(data)


def validate_scope(data):
    """Check the authorization boundary, independently of drafts and scheduled dates."""
    included = networks(data["scope"])
    excluded = networks(data["exclusions"])
    if not included:
        raise ValueError("Specify the approved scope.")
    for entry in excluded:
        if not any(entry.version == n.version and entry.subnet_of(n) for n in included):
            raise ValueError("Each exclusion must be inside the scope.")

    blocked = [
        n
        for version in (4, 6)
        for n in collapse_addresses(x for x in excluded if x.version == version)
    ]
    if all(
        any(n.version == x.version and n.subnet_of(x) for x in blocked)
        for n in included
    ):
        raise ValueError("Exclusions cover the entire scope.")

    total = sum(
        n.num_addresses
        for version in (4, 6)
        for n in collapse_addresses(x for x in included if x.version == version)
    )
    excluded_count = sum(x.num_addresses for x in blocked)
    # IPv6 counts may exceed a JS safe integer.
    return {
        "included": str(total),
        "excluded": str(excluded_count),
        "remaining": str(total - excluded_count),
    }


def review_scope(data):
    """Suggest corrections without changing a draft or authorizing more addresses."""
    normalized = {}
    for key in ("scope", "exclusions"):
        lines = []
        for number, line in enumerate(data[key].splitlines(), 1):
            line = line.strip()
            if not line:
                continue
            try:
                if "%" in line:
                    raise ValueError()
                address = (
                    ip_network(line, strict=False) if "/" in line else ip_address(line)
                )
            except ValueError:
                raise ValueError(
                    f"Invalid {key}, line {number}. Enter one IP or CIDR per line."
                ) from None
            lines.append(str(address))
        normalized[key] = "\n".join(lines)
    return {**normalized, **validate_scope(normalized)}


@routes.post("/engagements/scope-review")
def scope_review():
    """Manager-only preview. Approval still requires explicit, aligned network addresses."""
    return review_scope(clean(g.body, ["scope", "exclusions"]))


def event(cur, eid, message):
    cur.execute(
        "INSERT INTO engagement_event(engagement_id,actor,message) VALUES(%s,%s,%s)",
        (eid, g.user["id"], message),
    )


def current(cur, uid):
    cur.execute(
        "SELECT engagement_id,role FROM assignment WHERE user_id=%s AND end_at IS NULL",
        (uid,),
    )
    return cur.fetchall()


def eligible(cur, role, uid):
    cur.execute(
        "SELECT display_name FROM account WHERE id::text=%s AND role=%s AND active",
        (uid, role),
    )
    row = cur.fetchone()
    if not row:
        raise ValueError("Choose an active " + role + ".")
    return row[0]


def assign(cur, eid, role, uid, reason):
    name = eligible(cur, role, uid) if uid else "Unassigned"
    cur.execute(
        """UPDATE assignment SET end_at=now(),reason=%s WHERE engagement_id=%s AND role=%s AND end_at IS NULL RETURNING user_id""",
        (reason, eid, role),
    )
    old = cur.fetchone()
    if (str(old[0]) if old else "") == uid:
        raise ValueError("Choose a different employee.")
    # Revoke old editing versions in this transaction. The approved document,
    # delivery edition, reviewer attribution and saved text remain unchanged.
    if old and role == "reviewer":
        cur.execute("UPDATE report SET version=version+1 WHERE engagement_id=%s", (eid,))
    affected = g.setdefault("assignment_changes", set())
    if old:
        affected.add(str(old[0]))
    if uid:
        affected.add(uid)
        cur.execute(
            "INSERT INTO assignment(id,engagement_id,user_id,role) VALUES(%s,%s,%s,%s)",
            (uuid4(), eid, uid, role),
        )
        notices.notify(cur, eid, role, "Assignment received", "Engagements")
    g.invalidate = True
    event(cur, eid, role.title() + " → " + name + " · " + reason)


def disable(cur, uid, substitute):
    if substitute == str(uid):
        raise ValueError("Choose a different employee.")
    for eid, role in current(cur, uid):
        assign(cur, eid, role, substitute, "Account disabled")
        cur.execute("UPDATE engagement SET version=version+1 WHERE id=%s", (eid,))


@routes.get("/clients")
def clients():
    with storage.transaction() as cur:
        cur.execute(
            "SELECT id,profile,created,archived FROM client ORDER BY created DESC"
        )
        return {
            "items": [
                dict(
                    p,
                    id=str(i),
                    created=t.isoformat(),
                    archived=a.isoformat() if a else "",
                )
                for i, p, t, a in cur.fetchall()
            ]
        }


@routes.post("/clients")
def create_client():
    profile = clean(g.body, client_fields)
    if not profile["name"]:
        return invalid("Client name is required.")
    if profile["email"] and not re.fullmatch(
        r"[^@\s]+@[^@\s]+\.[^@\s]+", profile["email"]
    ):
        return invalid("Enter a valid contact email.")
    if profile["phone"] and not re.fullmatch(
        r"(?=.*[0-9])[0-9+(). #x-]{3,40}", profile["phone"]
    ):
        return invalid("Enter a phone number, including a country code if needed.")
    cid = uuid4()
    with storage.transaction() as cur:
        cur.execute(
            "INSERT INTO client(id,profile,creator) VALUES(%s,%s,%s)",
            (cid, json.dumps(profile), g.user["id"]),
        )
        console.record(cur, "Client created")
    return {"id": str(cid)}, 201


@routes.post("/clients/<uuid:cid>/archive")
def archive(cid):
    with storage.transaction() as cur:
        cur.execute(
            "UPDATE client SET archived=now() WHERE id=%s AND archived IS NULL", (cid,)
        )
        if not cur.rowcount:
            return invalid("Client not available.", 409)
        console.record(cur, "Client archived")
    return {"saved": True}


@routes.get("/engagements")
@routes.get("/engagements/<uuid:eid>")
def listing(eid=None):
    manager = g.user["role"] == "manager"
    with storage.transaction() as cur:
        cur.execute(
            """SELECT e.id,e.number,e.client_id,c.profile->>'name',e.version,e.data,e.step,e.approved,e.dictionary_version,
        e.document IS NOT NULL,e.closed_at,
        (SELECT jsonb_object_agg(role,final_name) FROM assignment WHERE engagement_id=e.id AND final_name IS NOT NULL),
        (SELECT status FROM current_delivery WHERE engagement_id=e.id),
        (SELECT jsonb_object_agg(role,user_id) FROM assignment WHERE engagement_id=e.id AND (end_at IS NULL OR final_name IS NOT NULL)),
        (SELECT jsonb_agg(jsonb_build_object('event',message,'time',occurred,'by',a.display_name) ORDER BY h.id)
          FROM engagement_event h JOIN account a ON h.actor=a.id WHERE engagement_id=e.id AND %s),
        (SELECT jsonb_build_object('number',d.number,'accepted',p.accepted IS NOT NULL,'approved',p.approved IS NOT NULL,'returned',r.draft_id IS NOT NULL,
            'notes',coalesce(jsonb_array_length(r.notes),0))
         FROM draft_version d LEFT JOIN draft_return r ON r.draft_id=d.id LEFT JOIN report p ON p.draft_id=d.id
         WHERE d.engagement_id=e.id ORDER BY d.number DESC LIMIT 1), mine.id
        FROM engagement e JOIN client c ON c.id=e.client_id
        LEFT JOIN assignment mine ON mine.engagement_id=e.id AND mine.user_id=%s AND mine.role=%s
          AND (mine.end_at IS NULL OR mine.final_name IS NOT NULL)
        WHERE (%s OR e.id=%s) AND (%s OR mine.id IS NOT NULL)
        ORDER BY e.number DESC""",
            (manager, g.user["id"], g.user["role"], eid is None, eid, manager),
        )
        items = []
        for (
            i,
            n,
            c,
            name,
            v,
            d,
            step,
            approved,
            dictionary_version,
            pdf,
            closed,
            final_names,
            delivery_status,
            people,
            events,
            draft,
            period_id,
        ) in cur.fetchall():
            if not manager:
                d = {k: d[k] for k in ("name", "start", "end", "scope", "exclusions")}
                d["draft"] = draft
                d["assignmentId"] = str(period_id)
            elif approved:
                d.update(analyst="", reviewer="")
                d.update(people or {})
                d["reportReady"] = bool(draft and draft["approved"])
            if manager or g.user["role"] == "reviewer":
                d["deliveryStatus"] = delivery_status
            items.append(
                dict(
                    d,
                    dictionary=dictionary_version,
                    closedAt=closed.isoformat() if closed else None,
                    finalNames=final_names or {},
                    id=str(i),
                    code=f"E{n:04}",
                    client=str(c),
                    organization=name,
                    version=v,
                    step=step,
                    status="Closed" if closed else "Active" if approved else "Draft",
                    permission="Closed"
                    if closed
                    else period(d, datetime.now(UTC))
                    if approved
                    else "Pending",
                    pdf=manager and pdf,
                    events=events or [],
                )
            )
    if eid:
        return items[0] if items else invalid("Engagement unavailable.", 404)
    return {"items": items}


@routes.post("/engagements")
@routes.post("/engagements/<uuid:eid>/<action>")
def save(eid=None, action="draft"):
    with storage.transaction() as cur:
        cur.execute("LOCK TABLE account IN SHARE ROW EXCLUSIVE MODE")
        cur.execute(
            "SELECT 1 FROM account WHERE session_digest=%s AND active AND role='manager' AND session_expiry>now()",
            (g.key,),
        )
        if not cur.fetchone():
            return invalid("Session expired.", 401)
        if eid:
            cur.execute(
                "SELECT version,approved,client_id FROM engagement WHERE id=%s AND closed_at IS NULL FOR UPDATE",
                (eid,),
            )
            row = cur.fetchone()
            if not row or row[0] != g.body.get("version"):
                return invalid("Record changed. Refresh and reopen.", 409)
            if action == "assign" and row[1]:
                change = clean(g.body, ["role", "reason", "user"])
                if change["role"] not in roles or not change["reason"]:
                    return invalid("Select a role and enter a reason.")
                assign(cur, eid, change["role"], change["user"], change["reason"])
                cur.execute(
                    "UPDATE engagement SET version=version+1 WHERE id=%s", (eid,)
                )
                return {"saved": True}
            if row[1] or action not in ("approve", "draft"):
                return invalid("Approved scope is locked.", 409)
        data = clean(g.body, fields)
        if action == "draft" and (data["scope"] or data["exclusions"]):
            validate_scope(data)
        step = g.body.get("step", 0)
        if type(step) != int or not 0 <= step <= 4:
            return invalid("Invalid step.")
        cid = clean(g.body, ["client"])["client"]
        cur.execute(
            "SELECT id FROM client WHERE id::text=%s AND archived IS NULL FOR UPDATE",
            (cid,),
        )
        if not cur.fetchone():
            return invalid("Select an active client.", 409)
        approve = action == "approve"
        if approve:
            validate(data)
            for role in roles:
                eligible(cur, role, data[role])
        if not eid:
            eid = uuid4()
            cur.execute(
                "INSERT INTO engagement(id,client_id,manager_id,data,step) VALUES(%s,%s,%s,%s,%s)",
                (eid, cid, g.user["id"], json.dumps(data), step),
            )
        else:
            cur.execute(
                """UPDATE engagement SET client_id=%s,data=%s,step=%s,version=version+1,
                document=CASE WHEN client_id=%s THEN document ELSE NULL END,
                approved=CASE WHEN %s THEN now() END,dictionary_version=CASE WHEN %s THEN (SELECT 'local-v'||max(version) FROM dictionary_edition) END
                WHERE id=%s""",
                (cid, json.dumps(data), step, cid, approve, approve, eid),
            )
        event(cur, eid, "Approved" if approve else "Draft saved")
        if approve:
            for role in roles:
                assign(cur, eid, role, data[role], "Approval")
        return {"id": str(eid)}, 200


@routes.route("/engagements/<uuid:eid>/contract.pdf", methods=["GET", "PUT"])
def document(eid):
    with storage.transaction() as cur:
        if request.method == "GET":
            cur.execute("SELECT document FROM engagement WHERE id=%s", (eid,))
            row = cur.fetchone()
            if not row or not row[0]:
                return invalid("No attachment.", 404)
            return send_file(
                BytesIO(row[0]),
                mimetype="application/octet-stream",
                as_attachment=True,
                download_name="contract.pdf",
            )
        data = request.get_data()
        if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-1024:]:
            return invalid("Expected a PDF.")
        cur.execute(
            """UPDATE engagement SET document=%s,version=version+1
          WHERE id=%s AND approved IS NULL AND version::text=%s""",
            (data, eid, request.headers.get("If-Match", "")),
        )
        if not cur.rowcount:
            return invalid("Draft changed. Refresh first.", 409)
        event(cur, eid, "Contract attached")
        return {"saved": True}
