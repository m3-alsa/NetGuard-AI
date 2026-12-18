"""Exercise the running local development stack. Never manages containers."""

import argparse
import json
import time
from urllib.request import Request, urlopen
from uuid import UUID, uuid4

BASE = "http://127.0.0.1:5173/api/v1/"


def request(path, body=None):
    req = Request(
        BASE + path,
        headers={"Content-Type": "application/json"},
        data=json.dumps(body).encode() if body else None,
    )
    with urlopen(req, timeout=5) as res:
        return res.status, json.load(res)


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
    check(
        str(args.existing) if args.existing else None,
        "offline" if args.offline else "online",
    )
