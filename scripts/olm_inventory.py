#!/usr/bin/env python3
"""Inventory OLM ZIP families using central-directory metadata only."""

from __future__ import annotations

import argparse
import json
import os
import re
import tempfile
import zipfile
from collections import Counter
from pathlib import Path, PurePosixPath
from typing import Iterable

FAMILY_ORDER = ("messages", "calendar", "contacts", "tasks", "notes", "attachments", "other")
MESSAGE_MARKER = "com.microsoft.__Messages"
ATTACHMENT_MARKER = "com.microsoft.__Attachments"
MESSAGE_FILE_RE = re.compile(r"^message_\d{5}\.xml$")
STRUCTURAL_FILES = {
    "Calendar.xml": "calendar",
    "Contacts.xml": "contacts",
    "Tasks.xml": "tasks",
    "Notes.xml": "notes",
}
SAFE_OTHER_FILES = {"Categories.xml", "Groups.xml"}


def classify_entry(info: zipfile.ZipInfo) -> str:
    components = info.filename.rstrip("/").split("/")
    name = components[-1] if components else ""
    if ATTACHMENT_MARKER in components:
        return "attachments"
    if MESSAGE_MARKER in components or MESSAGE_FILE_RE.fullmatch(name):
        return "messages"
    if name in STRUCTURAL_FILES:
        return STRUCTURAL_FILES[name]
    return "other"


def safe_extension(info: zipfile.ZipInfo, family: str) -> str:
    if info.is_dir():
        return "<directory>"
    name = info.filename.rsplit("/", 1)[-1]
    if family in {"messages", "calendar", "contacts", "tasks", "notes"}:
        return PurePosixPath(name).suffix.lower() or "<none>"
    if name in SAFE_OTHER_FILES:
        return ".xml"
    return "<redacted>"


def sanitized_pattern(info: zipfile.ZipInfo) -> str:
    components = info.filename.rstrip("/").split("/")
    output: list[str] = []
    for index, component in enumerate(components):
        previous = components[index - 1] if index > 0 else None
        if component in {"Accounts", "Local", MESSAGE_MARKER, ATTACHMENT_MARKER}:
            output.append(component)
        elif previous == "Accounts":
            output.append("<account>")
        elif MESSAGE_FILE_RE.fullmatch(component):
            output.append("message_NNNNN.xml")
        elif component in STRUCTURAL_FILES or component in SAFE_OTHER_FILES:
            output.append(component)
        elif index == len(components) - 1 and not info.is_dir():
            output.append("<file>")
        else:
            output.append("<folder>")
    if info.is_dir():
        output.append("")
    return "/".join(output)


def build_inventory(archive_path: Path) -> dict[str, object]:
    archive_size = archive_path.stat().st_size
    family_totals = {
        family: {
            "entryCount": 0,
            "directoryCount": 0,
            "fileCount": 0,
            "compressedBytes": 0,
            "uncompressedBytes": 0,
            "extensions": Counter(),
        }
        for family in FAMILY_ORDER
    }
    unresolved_patterns: Counter[str] = Counter()
    total_entries = 0
    total_directories = 0
    total_compressed = 0
    total_uncompressed = 0

    with zipfile.ZipFile(archive_path) as archive:
        for info in archive.infolist():
            total_entries += 1
            total_directories += int(info.is_dir())
            total_compressed += info.compress_size
            total_uncompressed += info.file_size
            family = classify_entry(info)
            totals = family_totals[family]
            totals["entryCount"] += 1
            totals["directoryCount"] += int(info.is_dir())
            totals["fileCount"] += int(not info.is_dir())
            totals["compressedBytes"] += info.compress_size
            totals["uncompressedBytes"] += info.file_size
            totals["extensions"][safe_extension(info, family)] += 1
            if family == "other":
                unresolved_patterns[sanitized_pattern(info)] += 1

    families = []
    for family in FAMILY_ORDER:
        totals = family_totals[family]
        families.append(
            {
                "family": family,
                "entryCount": totals["entryCount"],
                "directoryCount": totals["directoryCount"],
                "fileCount": totals["fileCount"],
                "compressedBytes": totals["compressedBytes"],
                "uncompressedBytes": totals["uncompressedBytes"],
                "extensionCounts": [
                    {"extension": extension, "count": count}
                    for extension, count in sorted(totals["extensions"].items())
                ],
            }
        )

    if sum(family["entryCount"] for family in families) != total_entries:
        raise RuntimeError("Archive family entry counts do not reconcile.")
    if sum(family["directoryCount"] for family in families) != total_directories:
        raise RuntimeError("Archive family directory counts do not reconcile.")
    if sum(family["fileCount"] for family in families) != total_entries - total_directories:
        raise RuntimeError("Archive family file counts do not reconcile.")
    if sum(family["compressedBytes"] for family in families) != total_compressed:
        raise RuntimeError("Archive family compressed bytes do not reconcile.")
    if sum(family["uncompressedBytes"] for family in families) != total_uncompressed:
        raise RuntimeError("Archive family uncompressed bytes do not reconcile.")

    return {
        "archiveFileName": archive_path.name,
        "archiveSizeBytes": archive_size,
        "totalEntries": total_entries,
        "totalDirectoryEntries": total_directories,
        "totalFileEntries": total_entries - total_directories,
        "summedCompressedMemberBytes": total_compressed,
        "summedUncompressedMemberBytes": total_uncompressed,
        "archiveStructuralOverheadBytes": archive_size - total_compressed,
        "families": families,
        "unresolvedPatterns": [
            {"sanitizedPattern": pattern, "entryCount": count}
            for pattern, count in sorted(unresolved_patterns.items())
        ],
    }


def write_private_json(value: dict[str, object], output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(output_path.parent, 0o700)
    temporary_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=output_path.parent,
            prefix=".archive-family-summary.",
            suffix=".tmp",
            delete=False,
        ) as output:
            temporary_name = output.name
            os.chmod(temporary_name, 0o600)
            json.dump(value, output, ensure_ascii=False, indent=2, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_name, output_path)
        temporary_name = None
        os.chmod(output_path, 0o600)
    finally:
        if temporary_name is not None:
            try:
                os.unlink(temporary_name)
            except FileNotFoundError:
                pass


def console_summary(inventory: dict[str, object], output_path: Path) -> dict[str, object]:
    families = inventory["families"]
    assert isinstance(families, list)
    return {
        "outputPath": str(output_path),
        "totalEntries": inventory["totalEntries"],
        "totalDirectoryEntries": inventory["totalDirectoryEntries"],
        "totalFileEntries": inventory["totalFileEntries"],
        "summedCompressedMemberBytes": inventory["summedCompressedMemberBytes"],
        "summedUncompressedMemberBytes": inventory["summedUncompressedMemberBytes"],
        "archiveStructuralOverheadBytes": inventory["archiveStructuralOverheadBytes"],
        "families": [
            {
                "family": family["family"],
                "entryCount": family["entryCount"],
                "compressedBytes": family["compressedBytes"],
                "uncompressedBytes": family["uncompressedBytes"],
            }
            for family in families
        ],
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--output", type=Path, default=Path("working/archive-family-summary.json"))
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    try:
        inventory = build_inventory(arguments.archive)
        write_private_json(inventory, arguments.output)
        print(json.dumps(console_summary(inventory, arguments.output), sort_keys=True, separators=(",", ":")))
        return 0
    except (FileNotFoundError, OSError, RuntimeError, zipfile.BadZipFile) as error:
        print(json.dumps({"error": type(error).__name__, "message": str(error)}, sort_keys=True), file=os.sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

