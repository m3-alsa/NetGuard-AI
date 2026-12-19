"""Parse only the system's local JSON Lines samples from a verified copy."""

import json
import re

# The demonstration dictionary has a small closed vocabulary. Do not turn
# arbitrary JSON text or compound keys into inventory identities.
IDENTIFIER = re.compile(r"[A-Za-z0-9_-]{1,64}")


def valid_record(row: dict) -> bool:
    """Validate identifiers, explicit edges and service tuples before grouping."""

    def identifier(value):
        return isinstance(value, str) and IDENTIFIER.fullmatch(value) is not None

    if "link" in row:
        pair = row["link"]
        return (
            set(row) == {"link"}
            and isinstance(pair, list)
            and len(pair) == 2
            and all(identifier(x) for x in pair)
            and pair[0] != pair[1]
        )
    if not identifier(row.get("asset")):
        return False
    if "port" in row and (
        type(row["port"]) is not int or not 1 <= row["port"] <= 65535
    ):
        return False
    if "protocol" in row and (
        "port" not in row or row["protocol"] not in ("tcp", "udp")
    ):
        return False
    if "case" in row and (
        not identifier(row["case"])
        or row.get("certainty") not in ("Confirmed", "Potential")
    ):
        return False
    return all(
        isinstance(v, str) and 0 < len(v) <= 256 for k, v in row.items() if k != "port"
    )


def parse(data):
    """Retain line references and canonical text for structured S4 samples."""
    values = {}
    issues = []
    for line, raw in enumerate(data.splitlines(), 1):
        try:
            row = json.loads(raw)
            if not isinstance(row, dict) or not isinstance(
                row.get("value"), (str, dict)
            ):
                raise TypeError
            value = row["value"]
            if isinstance(value, dict) and not valid_record(value):
                raise ValueError
            values[str(line)] = (
                json.dumps(value, sort_keys=True) if isinstance(value, dict) else value
            )
        except (ValueError, TypeError):
            issues.append(f"Line {line} omitted: incomplete or invalid record.")
    return values, issues
