"""Local identities and single-session access for the three roles."""

import hashlib
import hmac
import os
import re
import secrets
from getpass import getpass
from uuid import uuid4

from flask import Blueprint, g, jsonify, request
from werkzeug.security import check_password_hash, generate_password_hash

from . import (
    assets,
    backups,
    catalog,
    console,
    delivery,
    dictionary,
    drafts,
    engagements,
    evidence,
    knowledge,
    review,
    storage,
    tasks,
)

routes = Blueprint("access", __name__, url_prefix="/api/v1")
COOKIE = "__Host-ng"
ROLES = ("manager", "analyst", "reviewer")
HASH = "scrypt:32768:8:3"
DUMMY = generate_password_hash(secrets.token_urlsafe(24), method=HASH)


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def initialize():
    with storage.transaction() as cur:
        cur.execute("""
          CREATE TABLE IF NOT EXISTS account (
            id uuid PRIMARY KEY, login text UNIQUE NOT NULL,
            display_name text NOT NULL, employee text UNIQUE NOT NULL,
            contact text NOT NULL DEFAULT '',
            role text NOT NULL CHECK(role IN ('manager','analyst','reviewer')),
            active boolean NOT NULL DEFAULT true,
            password_hash text NOT NULL, must_change boolean NOT NULL DEFAULT true,
            session_digest text UNIQUE, session_expiry timestamptz,
            recovery_digest text, last_login timestamptz,
            ui_preferences jsonb NOT NULL DEFAULT '{}'::jsonb
          )
        """)
        cur.execute("""
          CREATE TABLE IF NOT EXISTS account_event (
            id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
            actor uuid REFERENCES account, subject uuid REFERENCES account,
            event text NOT NULL, occurred timestamptz NOT NULL DEFAULT now()
          )
        """)
        cur.execute("""
          CREATE TABLE IF NOT EXISTS login_limit (
            key text PRIMARY KEY, attempts int NOT NULL, until_at timestamptz NOT NULL
          )
        """)
        engagements.initialize(cur)
        tasks.initialize(cur)
        evidence.initialize(cur)
        assets.initialize(cur)
        knowledge.initialize(cur)
        drafts.initialize(cur)
        review.initialize(cur)
        delivery.initialize(cur)
        console.initialize(cur)
        catalog.initialize(cur)
        dictionary.initialize(cur)
        backups.initialize(cur)


def audit(cur, event, subject, actor=None):
    cur.execute(
        "INSERT INTO account_event(event,subject,actor) VALUES (%s,%s,%s)",
        (event, subject, actor),
    )


def issue():
    temporary = secrets.token_urlsafe(16)
    recovery = secrets.token_urlsafe(32)
    return temporary, recovery


def bootstrap():
    temporary, recovery = issue()
    with storage.transaction() as cur:
        cur.execute("LOCK TABLE account IN EXCLUSIVE MODE")
        cur.execute("SELECT 1 FROM account LIMIT 1")
        if cur.fetchone():
            raise ValueError("Already initialized")
        uid = uuid4()
        cur.execute(
            """
          INSERT INTO account(id,login,display_name,employee,role,password_hash,recovery_digest)
          VALUES (%s,'manager','Local Manager','M-001','manager',%s,%s)
        """,
            (uid, generate_password_hash(temporary, method=HASH), digest(recovery)),
        )
        audit(cur, "initialized", uid)
    return temporary, recovery


def recover(code):
    temporary, recovery = issue()
    with storage.transaction() as cur:
        cur.execute("LOCK TABLE account IN EXCLUSIVE MODE")
        cur.execute(
            "SELECT id,recovery_digest FROM account WHERE active AND role='manager'"
        )
        rows = cur.fetchall()
        if len(rows) != 1 or not hmac.compare_digest(rows[0][1] or "", digest(code)):
            raise ValueError("Recovery unavailable")
        uid = rows[0][0]
        cur.execute(
            """
          UPDATE account SET password_hash=%s, recovery_digest=%s, must_change=true,
            session_digest=NULL, session_expiry=NULL WHERE id=%s
        """,
            (generate_password_hash(temporary, method=HASH), digest(recovery), uid),
        )
        audit(cur, "recovered", uid)
    return temporary, recovery


def error(code, message, status=400):
    return {"code": code, "message": message}, status


def text(body, key):
    value = body.get(key)
    return value if isinstance(value, str) and chr(0) not in value else ""


def identity(row):
    return {
        "id": str(row[0]),
        "username": row[1],
        "name": row[2],
        "role": row[3],
        "mustChange": row[4],
        "preferences": row[5],
    }


COLUMNS = "id,login,display_name,role,must_change,ui_preferences"


def authorize():
    if request.method == "OPTIONS":
        return "", 204
    if request.method not in ("GET", "HEAD"):
        if request.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site") or (
            request.headers.get("Origin")
            and request.headers["Origin"]
            not in {request.host_url.rstrip("/"), os.environ.get("NG_UI_ORIGIN")}
        ):
            return error("ORIGIN", "Use the local application.", 403)
        if request.blueprint == "reports":
            request.max_content_length = (
                420000 if request.endpoint == "reports.template" else 64000
            )
        if request.endpoint == "console.export":
            request.max_content_length = 512000
        if request.endpoint == "catalog.upload":
            request.max_content_length = 10 * 1024 * 1024
        if request.blueprint == "knowledge":
            request.max_content_length = 140000
        if request.blueprint in ("engagements", "drafts"):
            request.max_content_length = 32768
        if request.endpoint == "engagements.document" and request.method == "PUT":
            request.max_content_length = 5 * 1024 * 1024
            if request.mimetype != "application/pdf":
                return error("PDF", "Expected PDF.")
            body = {}
        else:
            body = request.get_json(silent=True)
        if not isinstance(body, dict):
            return error("JSON", "Expected a JSON object.")
        g.body = body
    if request.endpoint in (None, "ready", "access.login"):
        return
    token = request.cookies.get(COOKIE, "")
    if not token:
        return error("SESSION", "Please sign in.", 401)
    g.key = digest(token)
    with storage.transaction() as cur:
        cur.execute(
            "SELECT "
            + COLUMNS
            + " FROM account WHERE session_digest=%s AND active AND session_expiry>now()",
            (g.key,),
        )
        row = cur.fetchone()
        if not row:
            return error("SESSION", "Please sign in again.", 401)
        g.user = identity(row)
        if request.endpoint in ("access.session", "access.logout", "access.password"):
            return
        role = g.user["role"]
        allowed = (
            request.endpoint == "access.preferences"
            or request.endpoint == "engagements.listing"
            or request.blueprint == "notices"
            or (
                role == "manager"
                and request.blueprint in ("console", "explorer", "catalog", "dictionary", "backups")
            )
            or (request.blueprint == "delivery" and role == "manager")
            or (
                request.blueprint == "reports"
                and (
                    (
                        role == "manager"
                        and request.endpoint in ("reports.template", "reports.document")
                    )
                    or (role == "reviewer" and request.endpoint != "reports.template")
                )
            )
            or (
                request.blueprint == "drafts"
                and role in ("analyst", "reviewer")
                and (
                    request.method == "GET"
                    or (role == "analyst" and request.endpoint == "drafts.listing")
                    or (role == "reviewer" and request.endpoint == "drafts.detail")
                )
            )
            or (
                request.blueprint == "assets"
                and (role == "analyst" or request.method == "GET")
            )
            or (
                request.blueprint == "evidence"
                and (role == "analyst" or request.method == "GET")
            )
            or (role == "analyst" and request.blueprint == "tasks")
            or (role == "manager" and request.blueprint in ("engagements", "knowledge"))
            or (
                request.endpoint == "access.dashboard"
                and request.view_args["role"] == role
            )
            or (
                role == "manager"
                and request.endpoint
                in (
                    "access.accounts",
                    "access.manage",
                    "access.details",
                    "health",
                    "submit",
                )
            )
        )
        if g.user["mustChange"] or not allowed:
            audit(cur, "denied", row[0], row[0])
            return error("FORBIDDEN", "Access denied.", 403)


def rotate(cur, uid, entering):
    lifetime = console.settings(cur)["sessions"]["value"] * 3600
    token = secrets.token_urlsafe(32)
    cur.execute(
        """UPDATE account SET session_digest=%s,
        session_expiry=now() + (%s * interval '1 second'),
        last_login=CASE WHEN %s THEN now() ELSE last_login END
        WHERE id=%s RETURNING """
        + COLUMNS,
        (digest(token), lifetime, entering, uid),
    )
    response = jsonify(identity(cur.fetchone()))
    response.set_cookie(
        COOKIE,
        token,
        secure=True,
        httponly=True,
        samesite="Strict",
        path="/",
        max_age=lifetime,
    )
    return response


def limited(cur, key, maximum):
    cur.execute("DELETE FROM login_limit WHERE until_at<=now()")
    cur.execute(
        """INSERT INTO login_limit VALUES (%s,1,now()+interval '1 minute')
        ON CONFLICT(key) DO UPDATE SET attempts=login_limit.attempts+1
        RETURNING attempts""",
        (key,),
    )
    return cur.fetchone()[0] > maximum


@routes.post("/login")
def login():
    username = text(g.body, "username").strip().lower()
    secret = text(g.body, "password")
    key = "login:" + digest(username)
    with storage.transaction() as cur:
        if limited(cur, "local", 60) or limited(cur, key, 5):
            return error(
                "LIMIT", "Too many attempts. Wait a minute and try again.", 429
            )
        cur.execute(
            "SELECT id,password_hash,active FROM account WHERE login=%s FOR UPDATE",
            (username,),
        )
        row = cur.fetchone()
        valid = check_password_hash(row[1] if row else DUMMY, secret)
        if not valid or not row or not row[2]:
            audit(cur, "login_failed", row[0] if row else None)
            return error("INVALID", "Invalid username or password.", 401)
        cur.execute("DELETE FROM login_limit WHERE key=%s", (key,))
        old = request.cookies.get(COOKIE)
        if old:
            cur.execute(
                "UPDATE account SET session_digest=NULL,session_expiry=NULL WHERE session_digest=%s",
                (digest(old),),
            )
        audit(cur, "signed_in", row[0], row[0])
        return rotate(cur, row[0], True)


@routes.get("/session")
def session():
    return g.user


@routes.post("/logout")
def logout():
    with storage.transaction() as cur:
        cur.execute(
            "UPDATE account SET session_digest=NULL,session_expiry=NULL WHERE session_digest=%s",
            (g.key,),
        )
        audit(cur, "signed_out", g.user["id"], g.user["id"])
    response = jsonify({})
    response.status_code = 204
    response.delete_cookie(
        COOKIE, path="/", secure=True, httponly=True, samesite="Strict"
    )
    return response


@routes.post("/password")
def password():
    current = text(g.body, "current")
    new = text(g.body, "password")
    if not 15 <= len(new) <= 128 or new == current or not new.strip():
        return error("PASSWORD", "Use a different password with 15–128 characters.")
    uid = g.user["id"]
    with storage.transaction() as cur:
        if limited(cur, "change:" + uid, 5):
            return error("LIMIT", "Wait a minute and try again.", 429)
        cur.execute(
            "SELECT password_hash FROM account WHERE session_digest=%s AND active AND session_expiry>now() FOR UPDATE",
            (g.key,),
        )
        row = cur.fetchone()
        if not row or not check_password_hash(row[0], current):
            return error("CURRENT", "Check your current password.")
        cur.execute(
            "UPDATE account SET password_hash=%s,must_change=false WHERE id=%s",
            (generate_password_hash(new, method=HASH), uid),
        )
        audit(cur, "password_changed", uid, uid)
        return rotate(cur, uid, False)


def profile(row):
    return {
        "id": str(row[0]),
        "username": row[1],
        "name": row[2],
        "employee": row[3],
        "contact": row[4],
        "role": row[5],
        "active": row[6],
        "lastLogin": row[7].isoformat() if row[7] else None,
        "session": bool(row[8]),
        "mustChange": row[9],
    }


@routes.route("/accounts", methods=["GET", "POST"])
def accounts():
    with storage.transaction() as cur:
        if request.method == "GET":
            cur.execute("""SELECT id,login,display_name,employee,contact,role,active,last_login,
                session_expiry>now() AND session_digest IS NOT NULL,must_change
                FROM account ORDER BY lower(display_name),login""")
            return {"items": [profile(row) for row in cur.fetchall()]}
        name, username, employee, role, contact = [
            text(g.body, k).strip()
            for k in ("name", "username", "employee", "role", "contact")
        ]
        username = username.lower()
        if (
            not 1 <= len(name) <= 80
            or not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{2,39}", username)
            or not 1 <= len(employee) <= 32
            or role not in ROLES
            or len(contact) > 120
        ):
            return error("FIELDS", "Check the name, employee ID, username and role.")
        uid = uuid4()
        secret = secrets.token_urlsafe(16)
        cur.execute(
            """INSERT INTO account(id,login,display_name,employee,contact,role,password_hash)
            VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT DO NOTHING RETURNING id""",
            (
                uid,
                username,
                name,
                employee,
                contact,
                role,
                generate_password_hash(secret, method=HASH),
            ),
        )
        if not cur.fetchone():
            return error("CONFLICT", "Username or employee ID already exists.", 409)
        audit(cur, "created", uid, g.user["id"])
        return {"id": str(uid), "temporary": secret}, 201


@routes.post("/accounts/<uuid:uid>/<action>")
def manage(uid, action):
    if str(uid) == g.user["id"]:
        return error("SELF", "Use your own account menu.", 403)
    with storage.transaction() as cur:
        cur.execute("LOCK TABLE account IN SHARE ROW EXCLUSIVE MODE")
        cur.execute(
            "SELECT 1 FROM account WHERE session_digest=%s AND active AND role='manager' AND session_expiry>now()",
            (g.key,),
        )
        if not cur.fetchone():
            return error("SESSION", "Sign in again.", 401)
        cur.execute("SELECT active,role FROM account WHERE id=%s FOR UPDATE", (uid,))
        row = cur.fetchone()
        if not row:
            return error("MISSING", "Account not found.", 404)
        result = {"id": str(uid)}
        if action == "role" and (
            g.body.get("role") not in ROLES or g.body["role"] == row[1]
        ):
            return error("ROLE", "Choose a different valid role.")
        if action == "role" and engagements.current(cur, uid):
            return error("ASSIGNED", "Reassign current engagements first.", 409)
        if action == "disable":
            try:
                engagements.disable(cur, uid, text(g.body, "substitute"))
            except ValueError as exc:
                return error("ASSIGNED", str(exc), 409)
        if row[0] and row[1] == "manager" and action in ("role", "disable"):
            cur.execute(
                "SELECT id FROM account WHERE active AND role='manager' ORDER BY id FOR UPDATE"
            )
            other = [user_id for (user_id,) in cur.fetchall() if user_id != uid]
            if not other:
                return error("LAST_MANAGER", "An active manager is required.", 409)
            if len(other) == 1 and (
                action == "disable" or g.body.get("role") != "manager"
            ):
                recovery = secrets.token_urlsafe(32)
                cur.execute(
                    "UPDATE account SET recovery_digest=%s WHERE id=%s",
                    (digest(recovery), other[0]),
                )
                result["recovery"] = recovery
        if action == "reset" and row[0]:
            secret = secrets.token_urlsafe(16)
            cur.execute(
                "UPDATE account SET password_hash=%s,must_change=true WHERE id=%s",
                (generate_password_hash(secret, method=HASH), uid),
            )
            result["temporary"] = secret
        elif action in ("disable", "enable"):
            cur.execute(
                "UPDATE account SET active=%s WHERE id=%s", (action == "enable", uid)
            )
        elif action == "role":
            cur.execute(
                "UPDATE account SET role=%s, ui_preferences='{}'::jsonb, recovery_digest=NULL WHERE id=%s",
                (g.body["role"], uid),
            )
        elif action != "terminate":
            return error("ACTION", "Unsupported account action.")
        cur.execute(
            "UPDATE account SET session_digest=NULL,session_expiry=NULL WHERE id=%s",
            (uid,),
        )
        if action in ("role", "disable", "enable"):
            before = row[1] if action == "role" else row[0]
            after = g.body["role"] if action == "role" else action == "enable"
            console.record(
                cur,
                "Account role" if action == "role" else "Account active",
                detail={"subject": str(uid), "before": before, "after": after},
                category="System",
                sensitive=True,
            )
        audit(cur, action, uid, g.user["id"])
    return result


@routes.get("/accounts/<uuid:uid>")
def details(uid):
    with storage.transaction() as cur:
        cur.execute(
            """SELECT event,occurred FROM account_event WHERE subject=%s
                       ORDER BY id DESC LIMIT 30""",
            (uid,),
        )
        return {
            "events": [{"event": e, "time": t.isoformat()} for e, t in cur.fetchall()]
        }


@routes.get("/dashboard/<role>")
def dashboard(role):
    with storage.transaction() as cur:
        cur.execute(
            """SELECT event,occurred FROM account_event WHERE subject=%s AND event!='denied'
            ORDER BY id DESC LIMIT 30""",
            (g.user["id"],),
        )
        events = [{"event": e, "time": t.isoformat()} for e, t in cur.fetchall()]
    return {"role": role, "events": events}


@routes.post("/preferences")
def preferences():
    import json

    card_count = {"manager": 8, "analyst": 6, "reviewer": 7}[g.user["role"]]
    body = g.body
    if (
        set(body) != {"light", "collapsed", "cards"}
        or any(type(body[k]) is not bool for k in ("light", "collapsed"))
        or not isinstance(body["cards"], list)
        or not all(type(x) is int and 0 <= x < card_count for x in body["cards"])
        or len(set(body["cards"])) != len(body["cards"])
    ):
        return error("PREFERENCES", "Invalid preferences.")
    with storage.transaction() as cur:
        cur.execute(
            "UPDATE account SET ui_preferences=%s WHERE session_digest=%s",
            (json.dumps(body), g.key),
        )
    return {"saved": True}


if __name__ == "__main__":
    import json
    import sys

    try:
        if sys.argv[1:] == ["init"]:
            print(json.dumps(dict(zip(("temporary", "recovery"), bootstrap()))))
        elif sys.argv[1:] == ["recover"]:
            print(
                json.dumps(
                    dict(
                        zip(
                            ("temporary", "recovery"),
                            recover(getpass("Recovery code: ")),
                        )
                    )
                )
            )
        else:
            raise SystemExit("Use init or recover")
    except ValueError as exc:
        raise SystemExit(str(exc)) from None
