"""Exercise the running local development stack. Never manages containers."""

import argparse
import json
import time
from getpass import getpass
from http.client import HTTPConnection
from uuid import UUID, uuid4

session_cookie = ""


def request(path, body=None):
    global session_cookie
    conn = HTTPConnection("127.0.0.1", 5173, timeout=10)
    try:
        headers = {"Content-Type": "application/json"}
        if session_cookie:
            headers["Cookie"] = session_cookie
        conn.request(
            "GET" if body is None else "POST",
            "/api/v1/" + path,
            body=None if body is None else json.dumps(body),
            headers=headers,
        )
        response = conn.getresponse()
        if response.status >= 300:
            raise RuntimeError(f"{path} failed ({response.status})")
        if path == "login":
            session_cookie = response.getheader("Set-Cookie").split(";", 1)[0]
        return response.status, json.load(response) if response.status != 204 else None
    finally:
        conn.close()


def check(key, expected):
    for _ in range(15):
        _, state = request("health")
        if state["worker"] == expected:
            break
        time.sleep(1)
    else:
        raise RuntimeError("Unexpected worker state")
    if expected == "offline":
        print("PASS missing worker heartbeat")
        return
    if key is None:
        key = str(uuid4())
        for _ in range(2):
            _, response = request("checks", {"id": key})
            if response["id"] != key:
                raise RuntimeError("Request ID changed")
    for _ in range(12):
        _, state = request("health")
        matches = [row for row in state["checks"] if row["id"] == key]
        if len(matches) == 1 and matches[0]["result"] == 42:
            print("PASS", key, matches[0]["completed"])
            return
        time.sleep(1)
    raise RuntimeError("Expected exactly one completed check in the latest ten")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--existing", type=UUID, help="Read only, verify a recent ID")
    mode.add_argument("--offline", action="store_true", help="Expect an overdue worker")
    args = parser.parse_args()
    print("A successful login replaces the current manager session.")
    _, user = request(
        "login", {"username": input("Manager username: "), "password": getpass()}
    )
    try:
        if user["role"] != "manager" or user["mustChange"]:
            raise SystemExit(
                "Use a manager account after changing its temporary password."
            )
        check(
            str(args.existing) if args.existing else None,
            "offline" if args.offline else "online",
        )
    finally:
        request("logout", {})
