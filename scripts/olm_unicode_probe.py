#!/usr/bin/env python3
"""Compare hashed suspicious display names with selected OLM envelope entries."""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import zipfile
from pathlib import Path

from olm_correspondents import EnvelopeHandler, discover_entries
import xml.sax


def raw_name_hashes(stream: object) -> set[str]:
    handler = EnvelopeHandler()
    parser = xml.sax.make_parser()
    parser.setFeature(xml.sax.handler.feature_external_ges, False)
    try:
        parser.setFeature(xml.sax.handler.feature_external_pes, False)
    except xml.sax.SAXNotSupportedException:
        pass
    parser.setContentHandler(handler)
    parser.parse(stream)
    names = [handler.sender.get("name"), *(mailbox.get("name") for kind in ("to", "cc", "bcc") for mailbox in handler.recipients[kind])]
    return {hashlib.sha256(name.encode("utf-8")).hexdigest() for name in names if name}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("selection", type=Path)
    args = parser.parse_args()
    selected = json.loads(args.selection.read_text(encoding="utf-8"))
    expected = {item["sourceEntryPath"]: set(item["nameHashes"]) for item in selected}
    present = introduced = unresolved = 0
    with zipfile.ZipFile(args.archive) as archive:
        entries = {entry.filename: entry for entry in discover_entries(archive) if entry.filename in expected}
        for path, hashes in expected.items():
            entry = entries.get(path)
            if entry is None:
                unresolved += len(hashes)
                continue
            try:
                with archive.open(entry, "r") as stream:
                    raw_hashes = raw_name_hashes(stream)
                present += len(hashes & raw_hashes)
                introduced += len(hashes - raw_hashes)
            except (OSError, ValueError, xml.sax.SAXException, zipfile.BadZipFile):
                unresolved += len(hashes)
    print(json.dumps({"rawXmlAndNdjsonMatches": present, "notMatchedInRawXml": introduced, "unresolved": unresolved, "selectedEntries": len(expected)}, sort_keys=True, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
