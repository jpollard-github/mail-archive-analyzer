#!/usr/bin/env python3
"""Stream minimal, private metadata from Outlook for Mac OLM message XML."""

from __future__ import annotations

import argparse
import json
import os
import re
import statistics
import tempfile
import xml.sax
import zipfile
from collections import Counter
from datetime import date
from pathlib import Path
from typing import BinaryIO, Iterable

MESSAGE_DIRECTORY = "com.microsoft.__Messages"
MESSAGE_FILE_RE = re.compile(r"^message_(\d{5})\.xml$")
ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})(?:[Tt ]|$)")
EXPLICIT_OFFSET_RE = re.compile(r"(?:[Zz]|[+-]\d{2}:?\d{2})$")
TARGET_ELEMENTS = frozenset({"OPFMessageCopySentTime", "OPFMessageCopyMessageID"})
DEFAULT_SAMPLE_SIZE = 50


def _local_name(name: str) -> str:
    return name.rsplit(":", 1)[-1]


class MetadataHandler(xml.sax.handler.ContentHandler):
    def __init__(self) -> None:
        super().__init__()
        self.values: dict[str, str] = {}
        self._active: str | None = None
        self._parts: list[str] = []

    def startElement(self, name: str, attrs: object) -> None:  # noqa: N802
        local_name = _local_name(name)
        if self._active is None and local_name in TARGET_ELEMENTS and local_name not in self.values:
            self._active = local_name
            self._parts = []

    def characters(self, content: str) -> None:
        if self._active is not None:
            self._parts.append(content)

    def endElement(self, name: str) -> None:  # noqa: N802
        if self._active == _local_name(name):
            value = "".join(self._parts).strip()
            if value:
                self.values[self._active] = value
            self._active = None
            self._parts = []


def folder_path_for_entry(entry_path: str) -> str | None:
    components = entry_path.split("/")
    try:
        marker = components.index(MESSAGE_DIRECTORY)
    except ValueError:
        return None
    if marker >= 2 and components[marker - 2] == "Accounts":
        root = components[marker - 1]
    elif marker == 1 and components[0] == "Local":
        root = "Local"
    else:
        return None
    folder_parts = components[marker + 1 : -1]
    if not root or not folder_parts:
        return None
    return "/".join((root, *folder_parts))


def message_number_for_entry(entry_path: str) -> int | None:
    match = MESSAGE_FILE_RE.fullmatch(entry_path.rsplit("/", 1)[-1])
    return int(match.group(1)) if match else None


def discover_message_entries(archive: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    return sorted(
        (
            info
            for info in archive.infolist()
            if not info.is_dir() and message_number_for_entry(info.filename) is not None
        ),
        key=lambda info: info.filename,
    )


def parse_timestamp(value: str) -> dict[str, object]:
    trimmed = value.strip()
    result: dict[str, object] = {
        "value": trimmed,
        "timezone": "explicit-offset" if EXPLICIT_OFFSET_RE.search(trimmed) else "unknown",
    }
    match = ISO_DATE_RE.match(trimmed)
    if match:
        year, month, day = (int(part) for part in match.groups())
        try:
            date(year, month, day)
            result["year"] = year
        except ValueError:
            pass
    return result


def timestamp_format(value: str) -> str:
    trimmed = value.strip()
    match = ISO_DATE_RE.match(trimmed)
    if not match:
        return "unrecognized"
    try:
        date(*(int(part) for part in match.groups()))
    except ValueError:
        return "invalid-date"
    if "T" not in trimmed and "t" not in trimmed and " " not in trimmed:
        return "date-only"
    return "iso-datetime-explicit-offset" if EXPLICIT_OFFSET_RE.search(trimmed) else "iso-datetime-timezone-unknown"


def parse_message_stream(stream: BinaryIO, entry_path: str) -> dict[str, object]:
    folder_path = folder_path_for_entry(entry_path)
    source_number = message_number_for_entry(entry_path)
    if folder_path is None or source_number is None:
        raise ValueError("Unexpected OLM message entry shape.")
    handler = MetadataHandler()
    malformed = False
    try:
        parser = xml.sax.make_parser()
        parser.setFeature(xml.sax.handler.feature_external_ges, False)
        try:
            parser.setFeature(xml.sax.handler.feature_external_pes, False)
        except xml.sax.SAXNotSupportedException:
            pass
        parser.setContentHandler(handler)
        parser.parse(stream)
    except (xml.sax.SAXException, UnicodeError, ValueError):
        malformed = True

    sent_value = handler.values.get("OPFMessageCopySentTime")
    message_id = handler.values.get("OPFMessageCopyMessageID")
    warnings: list[str] = []
    if malformed:
        warnings.append("malformed-xml")
    if sent_value is None:
        warnings.append("missing-sent-time")
    if message_id is None:
        warnings.append("missing-message-id")
    status = "failed" if malformed else "complete" if not warnings else "partial"
    record: dict[str, object] = {
        "sourceEntryPath": entry_path,
        "folderPath": folder_path,
        "sourceMessageNumber": source_number,
        "parseStatus": status,
        "warnings": warnings,
    }
    if message_id is not None:
        record["messageId"] = message_id
    if sent_value is not None:
        record["sentAt"] = parse_timestamp(sent_value)
    return record


def root_key(entry_path: str) -> str:
    components = entry_path.split("/")
    marker = components.index(MESSAGE_DIRECTORY)
    return "/".join(components[:marker])


def is_nested_folder_entry(entry_path: str) -> bool:
    components = entry_path.split("/")
    marker = components.index(MESSAGE_DIRECTORY)
    return len(components[marker + 1 : -1]) > 1


def deterministic_sample(entries: list[zipfile.ZipInfo], sample_size: int = DEFAULT_SAMPLE_SIZE) -> list[zipfile.ZipInfo]:
    if sample_size <= 0 or not entries:
        return []
    if len(entries) <= sample_size:
        return list(entries)
    selected: dict[str, zipfile.ZipInfo] = {}
    roots: dict[str, zipfile.ZipInfo] = {}
    for entry in entries:
        roots.setdefault(root_key(entry.filename), entry)
    for entry in roots.values():
        selected[entry.filename] = entry
    nested = next((entry for entry in entries if is_nested_folder_entry(entry.filename)), None)
    if nested is not None:
        selected[nested.filename] = nested
    for index in range(sample_size):
        position = round(index * (len(entries) - 1) / (sample_size - 1))
        entry = entries[position]
        selected[entry.filename] = entry
    if len(selected) > sample_size:
        required = set(roots_entry.filename for roots_entry in roots.values())
        if nested is not None:
            required.add(nested.filename)
        ordered = [entry for entry in entries if entry.filename in selected]
        optional = [entry for entry in ordered if entry.filename not in required]
        keep_optional = sample_size - len(required)
        selected = {entry.filename: entry for entry in ordered if entry.filename in required}
        for entry in optional[: max(0, keep_optional)]:
            selected[entry.filename] = entry
    return [entry for entry in entries if entry.filename in selected]


def run_probe(archive_path: Path, sample_size: int = DEFAULT_SAMPLE_SIZE) -> dict[str, object]:
    with zipfile.ZipFile(archive_path) as archive:
        entries = discover_message_entries(archive)
        sample = deterministic_sample(entries, sample_size)
        parse_successes = 0
        parse_failures = 0
        sent_times = 0
        message_ids = 0
        formats: Counter[str] = Counter()
        sizes: list[int] = []
        unexpected_shapes = 0
        sampled_roots: set[str] = set()
        message_bearing_roots: set[str] = set()
        archive_roots: set[str] = set()
        for info in archive.infolist():
            components = info.filename.split("/")
            if MESSAGE_DIRECTORY in components:
                archive_roots.add("/".join(components[: components.index(MESSAGE_DIRECTORY)]))
        for entry in entries:
            try:
                message_bearing_roots.add(root_key(entry.filename))
            except ValueError:
                unexpected_shapes += 1
        for entry in sample:
            sizes.append(entry.file_size)
            try:
                sampled_roots.add(root_key(entry.filename))
                with archive.open(entry, "r") as stream:
                    record = parse_message_stream(stream, entry.filename)
            except (KeyError, OSError, ValueError, zipfile.BadZipFile):
                parse_failures += 1
                continue
            if record["parseStatus"] == "failed":
                parse_failures += 1
            else:
                parse_successes += 1
            if "messageId" in record:
                message_ids += 1
            sent_at = record.get("sentAt")
            if isinstance(sent_at, dict):
                sent_times += 1
                value = sent_at.get("value")
                if isinstance(value, str):
                    formats[timestamp_format(value)] += 1
        return {
            "sampled": len(sample),
            "messageEntriesDiscovered": len(entries),
            "archiveMessageRootsDiscovered": len(archive_roots),
            "messageBearingRootsDiscovered": len(message_bearing_roots),
            "messageBearingRootsSampled": len(sampled_roots),
            "emptyMessageRoots": len(archive_roots - message_bearing_roots),
            "nestedFolderMessageIncluded": any(is_nested_folder_entry(entry.filename) for entry in sample),
            "xmlParseSuccesses": parse_successes,
            "xmlParseFailures": parse_failures,
            "sentTimePresent": sent_times,
            "messageIdPresent": message_ids,
            "missingSentTime": len(sample) - sent_times,
            "missingMessageId": len(sample) - message_ids,
            "timestampFormats": dict(sorted(formats.items())),
            "minimumUncompressedXmlBytes": min(sizes, default=0),
            "maximumUncompressedXmlBytes": max(sizes, default=0),
            "averageUncompressedXmlBytes": round(statistics.fmean(sizes), 2) if sizes else 0,
            "unexpectedRootShapes": unexpected_shapes,
        }


def _load_folder_counts(path: Path) -> dict[str, int]:
    value = json.loads(path.read_text(encoding="utf-8"))
    return {folder["path"]: folder["messageCount"] for folder in value["folders"]}


def run_extract(
    archive_path: Path,
    output_path: Path,
    folder_summary_path: Path,
) -> dict[str, object]:
    output_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(output_path.parent, 0o700)
    temporary_name: str | None = None
    try:
        with zipfile.ZipFile(archive_path) as archive:
            entries = discover_message_entries(archive)
            source_paths: set[str] = set()
            folder_counts: Counter[str] = Counter()
            statuses: Counter[str] = Counter()
            timezones: Counter[str] = Counter()
            timestamp_formats: Counter[str] = Counter()
            sent_times = 0
            message_ids = 0
            years: list[int] = []
            rows_written = 0
            with tempfile.NamedTemporaryFile(
                mode="w",
                encoding="utf-8",
                dir=output_path.parent,
                prefix=".message-metadata.",
                suffix=".tmp",
                delete=False,
            ) as output:
                temporary_name = output.name
                os.chmod(temporary_name, 0o600)
                for entry in entries:
                    if entry.filename in source_paths:
                        raise RuntimeError("Duplicate source entry path discovered.")
                    source_paths.add(entry.filename)
                    try:
                        with archive.open(entry, "r") as stream:
                            record = parse_message_stream(stream, entry.filename)
                    except (KeyError, OSError, ValueError, zipfile.BadZipFile):
                        folder_path = folder_path_for_entry(entry.filename)
                        source_number = message_number_for_entry(entry.filename)
                        if folder_path is None or source_number is None:
                            raise RuntimeError("Message entry does not map to a proven folder path.")
                        record = {
                            "sourceEntryPath": entry.filename,
                            "folderPath": folder_path,
                            "sourceMessageNumber": source_number,
                            "parseStatus": "failed",
                            "warnings": ["entry-read-failed"],
                        }
                    folder_path = record["folderPath"]
                    if not isinstance(folder_path, str):
                        raise RuntimeError("Message entry does not map to a proven folder path.")
                    folder_counts[folder_path] += 1
                    status = record["parseStatus"]
                    if not isinstance(status, str):
                        raise RuntimeError("Invalid parse status.")
                    statuses[status] += 1
                    if "messageId" in record:
                        message_ids += 1
                    sent_at = record.get("sentAt")
                    if isinstance(sent_at, dict):
                        sent_times += 1
                        timezone = sent_at.get("timezone")
                        if isinstance(timezone, str):
                            timezones[timezone] += 1
                        source_value = sent_at.get("value")
                        if isinstance(source_value, str):
                            timestamp_formats[timestamp_format(source_value)] += 1
                        year = sent_at.get("year")
                        if isinstance(year, int):
                            years.append(year)
                    output.write(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":")))
                    output.write("\n")
                    rows_written += 1
                output.flush()
                os.fsync(output.fileno())

        expected_folder_counts = _load_folder_counts(folder_summary_path)
        if len(source_paths) != len(entries) or rows_written != len(entries):
            raise RuntimeError("Discovered entries, unique paths, and output rows do not reconcile.")
        if sum(statuses.values()) != rows_written:
            raise RuntimeError("Parse status totals do not reconcile.")
        if set(folder_counts) - set(expected_folder_counts):
            raise RuntimeError("Metadata contains an unproven folder path.")
        for folder_path, expected_count in expected_folder_counts.items():
            if folder_counts.get(folder_path, 0) != expected_count:
                raise RuntimeError("Metadata folder totals do not reconcile with folder-summary.json.")
        if sum(expected_folder_counts.values()) != rows_written:
            raise RuntimeError("Metadata total does not reconcile with folder-summary.json.")
        if temporary_name is None:
            raise RuntimeError("Temporary output was not created.")
        os.replace(temporary_name, output_path)
        temporary_name = None
        os.chmod(output_path, 0o600)
        return {
            "outputPath": str(output_path),
            "messageEntriesDiscovered": len(entries),
            "rowsWritten": rows_written,
            "complete": statuses["complete"],
            "partial": statuses["partial"],
            "failed": statuses["failed"],
            "recordsWithSentTime": sent_times,
            "recordsWithMessageId": message_ids,
            "timestampFormats": dict(sorted(timestamp_formats.items())),
            "timestampTimezones": dict(sorted(timezones.items())),
            "earliestYear": min(years) if years else None,
            "latestYear": max(years) if years else None,
            "folderReconciliation": "passed",
            "uniqueSourceEntries": len(source_paths),
        }
    finally:
        if temporary_name is not None:
            try:
                os.unlink(temporary_name)
            except FileNotFoundError:
                pass


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="mode", required=True)
    for mode in ("probe", "extract"):
        command = subparsers.add_parser(mode)
        command.add_argument("archive", type=Path)
    subparsers.choices["probe"].add_argument("--sample-size", type=int, default=DEFAULT_SAMPLE_SIZE)
    subparsers.choices["extract"].add_argument(
        "--output", type=Path, default=Path("working/message-metadata.ndjson")
    )
    subparsers.choices["extract"].add_argument(
        "--folder-summary", type=Path, default=Path("working/folder-summary.json")
    )
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    try:
        if arguments.mode == "probe":
            result = run_probe(arguments.archive, arguments.sample_size)
        else:
            result = run_extract(arguments.archive, arguments.output, arguments.folder_summary)
        print(json.dumps(result, sort_keys=True, separators=(",", ":")))
        return 0
    except (FileNotFoundError, OSError, RuntimeError, ValueError, zipfile.BadZipFile) as error:
        print(json.dumps({"error": type(error).__name__, "message": str(error)}, sort_keys=True), file=os.sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
