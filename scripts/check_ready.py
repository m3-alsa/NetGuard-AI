from pathlib import Path
import json
import re
from hashlib import sha256
from datetime import date, timedelta
from urllib.parse import unquote

root = Path(__file__).resolve().parents[1]
docs = root / "docs"
files = [root/"README.md", root/"AGENTS.md", *docs.rglob("*.md")]
for f in files:
    for value in re.findall(r"\]\(([^)\n]+)\)", f.read_text(encoding="utf-8-sig")):
        if value.startswith(("http:", "https:", "#", "mailto:")):
            continue
        path = (f.parent / unquote(value.split("#")[0])).resolve()
        if not path.is_relative_to(root) or not path.exists():
            raise ValueError((f.name, value))
s = (docs/"traceability.md").read_text(encoding="utf-8-sig")
rows = re.findall(r"^\|REQ-(\d+) / TASK-(\d+)\|(\d+)–(\d+)\|([\d-]+) إلى ([\d-]+)\|", s, re.M)
days = []
start = date(2026, 12, 19)
for req, task, a, b, first, last in rows:
    days.extend(range(int(a), int(b)+1))
    for num, stamp in [(a, first), (b, last)]:
        if str(start+timedelta(days=int(num)-1)) != stamp:
            raise ValueError(task)
if days != list(range(1, 26)) or len(set(x[1] for x in rows)) != 12:
    raise ValueError("schedule")
d = json.loads((root/"tests/fixtures/demo.json").read_text())
for e in d["evidence"]:
    if sha256(e["raw"].encode()).hexdigest() != e["sha256"]:
        raise ValueError(e["id"])
    if e["asset"] not in d["assets"] or e["operation"] not in d["operations"]:
        raise ValueError("reference")
if len({(x["asset"], x["case"]) for x in d["evidence"]}) != d["expected"]["uniqueCases"]:
    raise ValueError("cases")
if set(d["assets"])-set(sum(d["links"], [])) != set(d["expected"]["unlinked"]):
    raise ValueError("links")
print("PASS local references, 12 tasks, 25 days, fixture integrity")
