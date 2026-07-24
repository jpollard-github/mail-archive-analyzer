#!/usr/bin/env python3
"""Ensure bounded malformed/recovery examples are present in the local quality review."""

from __future__ import annotations

import gzip
import json
from pathlib import Path

ROOT = Path("working/deep-context")


def main() -> int:
    case_ids: set[str] = set()
    with gzip.open(ROOT / "gmail/message-content.ndjson.gz", "rt", encoding="utf-8") as source:
        for line in source:
            row = json.loads(line)
            if row.get("parseStatus") == "complete":
                continue
            case_ids.add(str(row["contentRecordId"]))
    if not case_ids:
        raise ValueError("No bounded recovery-status cases were available.")
    sample_path = ROOT / "deep-extraction-quality-samples.json"
    bounded = json.loads(sample_path.read_text(encoding="utf-8"))
    rows = bounded["samples"]["messages"]["gmail"]
    selected_ids = {
        str(row["contentRecordId"])
        for row in rows
        if "partial-or-failed-parse" in row.get("selectionReasons", [])
    }
    if not case_ids.issubset(selected_ids):
        raise ValueError("Bounded recovery-status cases are absent from stratified quality samples.")
    print(json.dumps({"boundedRecoveryCases": len(case_ids)}, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"status": "failed", "errorType": type(error).__name__}, separators=(",", ":")), file=os.sys.stderr)
        raise SystemExit(1) from None
