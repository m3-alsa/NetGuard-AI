"""Build a manager-only, offline description from registered Flask operations."""

import re

from flask import Blueprint, current_app

routes = Blueprint("explorer", __name__, url_prefix="/api/v1")
TRY = {
    "/health",
    "/settings",
    "/reports",
    "/clients",
    "/engagements",
    "/knowledge",
    "/notifications",
}
# Mandatory JSON fields and optional/conditional fields for each write.
INPUT = {
    "/dictionary": ("action revision", "entry editing target suggestion"),
    "/backups": ("action", "revision policy id token files"),
    "/engagements/scope-review": ("scope", "exclusions"),
    "/catalog/readers": ("revision nmap nuclei limit", ""),
    "/catalog/import": ("filename raw source", "token"),
    "/catalog/profile": ("revision layout grouping limit", ""),
    "/catalog/reader-profiles": ("name revision layout grouping limit", ""),
    "/login": ("username password", ""),
    "/password": ("current password", ""),
    "/preferences": ("light collapsed cards", ""),
    "/accounts": ("name username employee role", "contact"),
    "/accounts/{uid}/{action}": ("", "substitute role"),
    "/clients": (
        "name",
        "sector address contact representative position phone email notes",
    ),
    "/engagements": (
        "client",
        "step name reference contractStart contractEnd description notes scope exclusions start end analyst reviewer",
    ),
    "/engagements/{eid}/{action}": (
        "version",
        "client step name reference contractStart contractEnd description notes scope exclusions start end analyst reviewer role user reason",
    ),
    "/tasks": ("id engagement name operations", "description"),
    "/tasks/{tid}": ("version action", "reason note"),
    "/evidence/{evid}": ("version action", "reason"),
    "/knowledge": ("raw source filename", "token"),
    "/settings/{section}": ("revision value", ""),
    "/checks": ("id", ""),
    "/audit/export": ("ids", ""),
    "/report-template": ("organization header footer logo", ""),
    "/engagements/{eid}/assets": ("mode", "target reason value basis"),
    "/engagements/{eid}/drafts": ("revision", ""),
    "/engagements/{eid}/drafts/{did}/decision": ("", "action judgments reason notes"),
    "/engagements/{eid}/closure": ("edition digest confirm", ""),
    "/engagements/{eid}/report/delivery": (
        "edition digest delivered method recipient",
        "notes",
    ),
    "/engagements/{eid}/report/request-correction": (
        "edition digest reason",
        "details",
    ),
    "/engagements/{eid}/report/working-copy": ("version working", ""),
    "/engagements/{eid}/report/approve": ("version", "reason"),
    "/engagements/{eid}/report/correction": ("version working reason", ""),
}
OUTPUT = {
    "/engagements/scope-review": "Proposed authorization boundaries and distinct address counts",
    "/catalog/readers": "Local file reader preferences and revision",
    "/catalog": "KEV records, import history, database statistics and offline report preferences",
    "/catalog/import": "Preview counts and rows, or confirmed revision",
    "/catalog/profile": "Saved offline report preferences",
    "/catalog/reader-profiles": "Named offline report layouts or the saved revision",
    "/catalog/integrity": "Verified file count, invalid count and timestamp",
    "/login": "Signed-in identity, role, password change requirement and preferences",
    "/logout": "Session closed",
    "/password": "Updated account identity and preferences",
    "/preferences": "Confirmation of saved preferences",
    "/accounts/{uid}": "Account activity with event and time",
    "/accounts/{uid}/{action}": "Account identifier and action result",
    "/settings/{section}": "Session and storage values, defaults, limits and revisions",
    "/clients/{cid}/archive": "Archive confirmation",
    "/engagements/{eid}": "Authorized engagement, scope, assignment and status",
    "/engagements/{eid}/{action}": "Engagement identifier or assignment confirmation",
    "/engagements/{eid}/closure": "Closure confirmation",
    "/engagements/{eid}/drafts/{did}": "Frozen submission snapshot",
    "/engagements/{eid}/drafts/{did}/decision": "Draft identifier and decision result",
    "/engagements/{eid}/report/delivery": "Delivery confirmation",
    "/engagements/{eid}/report/request-correction": "Correction request confirmation",
    "/engagements/{eid}/report/approve": "Updated report version",
    "/engagements/{eid}/report/correction": "Updated report version",
    "/engagements/{eid}/report/working-copy": "Saved report version",
    "/engagements/{eid}/report/suggest": "Local suggestion text",
    "/tasks/{tid}": "Task state, operations, status and version",
    "/evidence/{evid}": "Receipt, integrity checks and processing history",
    "/notifications/read-all": "Updated items, unread and pending counts",
    "/notifications/{item_id}/{action}": "Updated items, unread and pending counts",
    "/checks": "Check identifier",
    "/health": "database, worker, checks, components, checked and resource measurements",
    "/accounts": "accounts or temporary provisioning result",
    "/session": "Signed-in account and preferences",
    "/notifications": "items, unread, pending",
    "/settings": "sessions and storage with revision and bounds",
    "/audit": "items with event, time, category, actor and redacted change details",
    "/reports": "items with edition, approved time, digest and delivery status",
    "/tasks": "items and available operation profiles or a saved task",
    "/engagements": "authorized engagements or a saved record identifier",
    "/clients": "client list or a saved record identifier",
    "/knowledge": "version, items, history or import preview",
    "/dictionary": "Pinned editions, shared draft and suggestions",
    "/backups": "Storage, schedule, verified local runs or isolated recovery",
    "/openapi.json": "OpenAPI document",
    "/audit/export": "CSV attachment",
    "/engagements/{eid}/report/preview": "report, paragraphs, map and events",
    "/engagements/{eid}/report": "working, version, approved, blocked and corrections",
    "/engagements/{eid}/drafts": "history, preview and revision or submitted identifier",
    "/engagements/{eid}/assets": "Asset inventory and findings",
    "/evidence": "Authorized receipts",
    "/dashboard/{role}": "Recent account events",
    "/report-template": "organization, header, footer, logo",
}
BINARY = {
    "/engagements/{eid}/contract.pdf": "application/pdf",
    "/engagements/{eid}/drafts/{did}/map.png": "image/png",
    "/engagements/{eid}/report/document": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "/audit/export": "text/csv",
}
ERRORS = {
    "400": "Check submitted fields",
    "401": "Sign in again",
    "403": "Role or origin denied",
    "404": "Resource unavailable",
    "409": "State changed or action unavailable",
    "503": "Local service unavailable",
}


def permission(module, path, method):
    if path == "/login":
        return "Public"
    if module == "notices" or path in {
        "/session",
        "/password",
        "/logout",
        "/preferences",
        "/dashboard/{role}",
    }:
        return "Current user"
    if module == "tasks":
        return "Assigned analyst"
    if module in {"assets", "evidence"}:
        return "Manager or assigned staff" if method == "GET" else "Assigned analyst"
    if (
        module == "engagements"
        and path.startswith("/engagements")
        and method == "GET"
        and not path.endswith(".pdf")
    ):
        return "Manager or assigned staff"
    if module == "drafts":
        return (
            "Assigned staff"
            if method == "GET"
            else "Assigned reviewer"
            if path.endswith("/decision")
            else "Assigned analyst"
        )
    if module == "reports" and path != "/report-template":
        return (
            "Manager or assigned reviewer"
            if path.endswith("/document")
            else "Assigned reviewer"
        )
    return "Manager"


def field(name, path):
    if path in ("/dictionary", "/backups") and name == "revision":
        return {"type": "integer", "example": 1}
    if name in ("entry", "policy"):
        return {"type": "object"}
    if name == "files":
        return {"type": "array", "items": {"type": "string"}}
    if path == "/catalog/reader-profiles":
        if name == "revision":
            return {
                "type": "integer",
                "minimum": 0,
                "example": 0,
                "description": "Zero to create, current revision to update",
            }
        if name == "name":
            return {
                "type": "string",
                "minLength": 1,
                "maxLength": 60,
                "example": "Monthly inventory",
            }
    if path in {"/catalog/profile", "/catalog/reader-profiles"}:
        if name == "limit":
            return {"type": "integer", "minimum": 1, "maximum": 1000, "example": 100}
        if name == "layout":
            return {"type": "string", "enum": ["Summary", "Inventory", "Coverage"]}
        if name == "grouping":
            return {
                "type": "string",
                "enum": ["Status", "Address family", "Device type"],
            }
    if (
        name in {"version", "edition", "step", "limit"}
        or (name == "revision" and path in ("/catalog/profile", "/catalog/readers"))
        or name == "revision"
        and path.startswith("/settings")
        or name == "value"
        and path.startswith("/settings")
    ):
        return {"type": "integer", "example": 1}
    if name == "delivered":
        return {
            "type": "string",
            "example": "now",
            "description": "now or a timezone-aware ISO 8601 timestamp",
        }
    if name in {"light", "collapsed", "confirm", "nmap", "nuclei"}:
        return {"type": "boolean", "example": True}
    if name in {"working", "judgments"}:
        return {"type": "object"}
    if (
        name in {"operations", "ids", "cards"}
        or name == "notes"
        and path.endswith("/decision")
    ):
        return {
            "type": "array",
            "items": {
                "type": {"cards": "integer", "notes": "object"}.get(name, "string")
            },
        }
    return {"type": "string", "example": "Sample"}


def sample(path, method, parameters):
    """Synthetic local request line for the chosen route, independent of live results."""
    for param in parameters:
        if param["in"] == "path":
            path = path.replace("{" + param["name"] + "}", param["example"])
    return method + " /api/v1" + path


def operation(module, path, method, parameters):
    """No request payloads, response caches, session identifiers or database values are consulted."""
    media = BINARY.get(path) if method == "GET" or path == "/audit/export" else None
    content = (
        {media: {"schema": {"type": "string", "format": "binary"}}}
        if media
        else {"application/json": {"schema": {"type": "object"}}}
    )
    result = OUTPUT.get(
        path,
        "File attachment"
        if media
        else "Authorized " + module + " record or action result",
    )
    spec = {
        "tags": [module],
        "summary": method + " " + path,
        "parameters": parameters,
        "x-example": sample(path, method, parameters),
        "x-access": permission(module, path, method),
        "x-try": method == "GET" and path in TRY,
        "responses": {
            "2XX": {"description": result, "content": content},
            **{k: {"description": v} for k, v in ERRORS.items()},
        },
    }
    if method != "GET":
        required, optional = INPUT.get(path, ("", ""))
        schema = {
            "type": "object",
            "properties": {
                k: field(k, path) for k in (required + " " + optional).split()
            },
        }
        if required:
            schema["required"] = required.split()
        spec["requestBody"] = {
            "required": True,
            "content": {"application/json": {"schema": schema}},
        }
        if path == "/engagements/{eid}/{action}":
            spec["description"] = (
                "For assign supply role, user and reason. For draft or approve supply client. Approval also requires name, reference, scope, start, end, analyst and reviewer."
            )
        elif path.endswith("/decision"):
            spec["description"] = (
                "For acceptance send action=accept and judgments. For return send a reason and optional notes."
            )
        elif path.endswith("/approve"):
            spec["description"] = "Replacing an approved report also requires a reason."
        elif path == "/accounts/{uid}/{action}":
            spec["description"] = (
                "Actions include enable, disable, terminate, reset and role. A role change requires role. Disabling supports substitute."
            )
        if path.endswith(".pdf"):
            spec["requestBody"]["content"] = {
                "application/pdf": {"schema": {"type": "string", "format": "binary"}}
            }
            parameters.append(
                {
                    "name": "If-Match",
                    "in": "header",
                    "required": True,
                    "schema": {"type": "string"},
                }
            )
    return spec


@routes.get("/openapi.json")
def description():
    paths = {}
    for rule in current_app.url_map.iter_rules():
        if rule.websocket or not rule.rule.startswith("/api/v1/"):
            continue
        path = re.sub(r"<(?:uuid:)?(\w+)>", r"{\1}", rule.rule[7:])
        module = rule.endpoint.split(".")[0] if "." in rule.endpoint else "health"
        for method in sorted(rule.methods - {"HEAD", "OPTIONS"}):
            params = [
                {
                    "name": k,
                    "in": "path",
                    "required": True,
                    "schema": {"type": "string"},
                    "example": {
                        "role": "manager",
                        "section": "storage",
                        "action": "assign"
                        if path.startswith("/engagements")
                        else "disable"
                        if path.startswith("/accounts")
                        else "read",
                    }.get(k, "00000000-0000-4000-8000-000000000001"),
                }
                for k in re.findall(r"{(\w+)}", path)
            ]
            paths.setdefault(path, {})[method.lower()] = operation(
                module, path, method, params
            )
    return {
        "openapi": "3.1.0",
        "info": {"title": "NetGuard local API", "version": "1.0.0"},
        "servers": [{"url": "/api/v1"}],
        "paths": paths,
        "x-events": {
            "notifications/stream": "refresh → GET /notifications, access → also revalidate assignments",
            "tasks/{tid}/stream": "Assigned analyst only · task revision → GET /tasks, revoked → clear assignment",
        },
    }
