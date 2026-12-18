"""Parse only the system's local JSON Lines samples from a verified copy."""

import json


def parse(data):
    values = {}
    issues = []
    for line, raw in enumerate(data.splitlines(), 1):
        try:
            row = json.loads(raw)
            if not isinstance(row, dict) or not isinstance(row.get("value"), str):
                raise TypeError
            values[str(line)] = row["value"]
        except (ValueError,TypeError):
            issues.append(f"Line {line} omitted: incomplete or invalid record.")
    return values, issues
