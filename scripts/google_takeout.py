#!/usr/bin/env python3
"""Inventory Google Takeout ZIPs and stream Gmail header metadata locally."""

from __future__ import annotations

import argparse
import csv
import json
import os
import random
import re
import stat
import tempfile
import unicodedata
import zipfile
from collections import Counter
from dataclasses import dataclass
from datetime import datetime
from email import policy
from email.parser import BytesHeaderParser
from email.utils import getaddresses, parsedate_tz
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Iterable

MAX_HEADER_BYTES = 512 * 1024
SAMPLE_SIZE = 75
ADDRESS_RE = re.compile(r"^[^\s<>@]+@[^\s<>@]+$")
STRICT_BOUNDARY_RE = re.compile(
    rb"^From \S+ (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) "
    rb"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
    rb"[ 0-3]\d \d{2}:\d{2}:\d{2}(?: [+-]\d{4})? \d{4}\r?\n?$"
)
EXPLICIT_OFFSET_RE = re.compile(r"(?:[+-](?!0000)\d{4}|\b(?:UTC|GMT)\b)(?:\s*\([^)]*\))?\s*$", re.I)
MESSAGE_ID_RE = re.compile(r"^[^\s<>@]+@[^\s<>@]+$")
MOJIBAKE_MARKERS = ("\ufffd", "Ã", "Â", "â")


def safe_member_path(name: str) -> None:
    if "\x00" in name:
        raise ValueError("Takeout ZIP contains a NUL path.")
    path = PurePosixPath(name)
    if path.is_absolute() or re.match(r"^[A-Za-z]:", name):
        raise ValueError("Takeout ZIP contains an absolute path.")
    if any(part == ".." for part in path.parts):
        raise ValueError("Takeout ZIP contains path traversal.")


def is_symlink(info: zipfile.ZipInfo) -> bool:
    return stat.S_IFMT(info.external_attr >> 16) == stat.S_IFLNK


def validate_info(info: zipfile.ZipInfo) -> None:
    safe_member_path(info.filename)
    if info.flag_bits & 0x1:
        raise ValueError("Encrypted Takeout members are unsupported.")
    if is_symlink(info):
        raise ValueError("Symlink-like Takeout members are unsupported.")


def classify_member(name: str) -> str:
    lowered = name.lower().rstrip("/")
    suffix = PurePosixPath(lowered).suffix
    parts = {part for part in PurePosixPath(lowered).parts}
    if suffix == ".mbox":
        return "mail-mbox"
    if suffix == ".ics" or "calendar" in parts:
        return "calendar"
    if suffix in {".vcf", ".vcard"} or "contacts" in parts:
        return "contacts"
    if PurePosixPath(lowered).name.startswith("archive_browser") or "metadata" in parts or (suffix in {".html", ".json", ".txt"} and ("mail" in parts or "gmail" in parts)):
        return "metadata"
    return "other"


def inventory_archives(paths: list[Path]) -> dict[str, object]:
    if not paths:
        raise ValueError("At least one Takeout ZIP is required.")
    families: dict[str, Counter[str]] = {name: Counter() for name in ("mail-mbox", "calendar", "contacts", "metadata", "other")}
    archives: list[dict[str, object]] = []
    member_paths: Counter[str] = Counter()
    total_entries = total_files = total_directories = total_compressed = total_uncompressed = 0
    for archive_index, path in enumerate(paths, 1):
        metadata = path.stat()
        if not path.is_file():
            raise ValueError("Takeout input must be a regular file.")
        archive_families: dict[str, Counter[str]] = {name: Counter() for name in families}
        entries: list[dict[str, object]] = []
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                validate_info(info)
                family = classify_member(info.filename)
                directory = info.is_dir()
                counter = archive_families[family]
                counter["entries"] += 1; counter["directories" if directory else "files"] += 1
                counter["compressedBytes"] += info.compress_size; counter["uncompressedBytes"] += info.file_size
                families[family].update({"entries": 1, "directories" if directory else "files": 1, "compressedBytes": info.compress_size, "uncompressedBytes": info.file_size})
                member_paths[info.filename] += 1
                total_entries += 1; total_directories += int(directory); total_files += int(not directory)
                total_compressed += info.compress_size; total_uncompressed += info.file_size
                entries.append({"path": info.filename, "family": family, "directory": directory, "compressedBytes": info.compress_size, "uncompressedBytes": info.file_size, "crcPresent": isinstance(info.CRC, int)})
        archives.append({"sourceArchiveId": f"takeout-part-{archive_index:03d}", "path": str(path), "sizeBytes": metadata.st_size, "modifiedAt": datetime.fromtimestamp(metadata.st_mtime).astimezone().isoformat(), "entryCount": len(entries), "directoryCount": sum(int(entry["directory"]) for entry in entries), "fileCount": sum(int(not entry["directory"]) for entry in entries), "summedCompressedMemberBytes": sum(int(entry["compressedBytes"]) for entry in entries), "summedUncompressedMemberBytes": sum(int(entry["uncompressedBytes"]) for entry in entries), "crcMetadataPresentCount": sum(int(entry["crcPresent"]) for entry in entries), "families": [{"family": family, **dict(sorted(counts.items()))} for family, counts in archive_families.items()], "members": entries})
    family_rows = [{"family": family, "entryCount": counts["entries"], "directoryCount": counts["directories"], "fileCount": counts["files"], "compressedBytes": counts["compressedBytes"], "uncompressedBytes": counts["uncompressedBytes"]} for family, counts in families.items()]
    duplicate_count = sum(1 for count in member_paths.values() if count > 1)
    result = {"version": 1, "archiveCount": len(paths), "archives": archives, "totalEntries": total_entries, "totalDirectoryEntries": total_directories, "totalFileEntries": total_files, "summedCompressedMemberBytes": total_compressed, "summedUncompressedMemberBytes": total_uncompressed, "duplicateMemberPathCount": duplicate_count, "duplicateMemberPaths": sorted(path for path, count in member_paths.items() if count > 1), "families": family_rows, "safety": {"unsafePathCount": 0, "encryptedEntryCount": 0, "symlinkEntryCount": 0, "crcMetadataMissingCount": 0, "passed": True}, "payloadsRead": False}
    if sum(row["entryCount"] for row in family_rows) != total_entries:
        raise ValueError("Takeout family entry totals do not reconcile.")
    return result


def write_private_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as target:
            json.dump(value, target, ensure_ascii=False, indent=2, sort_keys=False); target.write("\n")
        os.replace(temporary, path)
    except Exception:
        try: os.close(descriptor)
        except OSError: pass
        try: os.unlink(temporary)
        except OSError: pass
        raise


@dataclass
class BoundaryStats:
    strict: int = 0
    generic: int = 0
    overlong_headers: int = 0


@dataclass
class HeaderBlock:
    ordinal: int
    data: bytes
    malformed: bool


def is_strict_boundary(line: bytes) -> bool:
    return STRICT_BOUNDARY_RE.fullmatch(line) is not None


def iter_mbox_headers(stream: BinaryIO, stats: BoundaryStats) -> Iterable[HeaderBlock]:
    started = False; emitted = False; overflow = False; ordinal = 0; header = bytearray()
    for line in stream:
        if line.startswith(b"From "):
            stats.generic += 1
        if is_strict_boundary(line):
            stats.strict += 1
            if started and not emitted:
                yield HeaderBlock(ordinal, bytes(header), True)
            ordinal += 1; started = True; emitted = False; overflow = False; header = bytearray()
            continue
        if not started or emitted:
            continue
        if line in {b"\n", b"\r\n"}:
            yield HeaderBlock(ordinal, bytes(header), overflow); emitted = True; continue
        if not overflow:
            if len(header) + len(line) > MAX_HEADER_BYTES:
                overflow = True; stats.overlong_headers += 1; header = header[:MAX_HEADER_BYTES]
            else:
                header.extend(line)
    if started and not emitted:
        yield HeaderBlock(ordinal, bytes(header), True)


def decode_name(value: str) -> tuple[str, dict[str, object]]:
    raw = value
    trimmed = raw.strip(); normalized = unicodedata.normalize("NFC", trimmed); reason = None; confidence = "unchanged"
    if trimmed != raw: reason = "trim-whitespace"; confidence = "normalization-only"
    if normalized != trimmed: reason = "unicode-nfc"; confidence = "normalization-only"
    if any(marker in normalized for marker in MOJIBAKE_MARKERS):
        try:
            repaired = normalized.encode("latin-1").decode("utf-8")
            if repaired.encode("utf-8").decode("latin-1") == normalized and sum(normalized.count(marker) for marker in MOJIBAKE_MARKERS) > sum(repaired.count(marker) for marker in MOJIBAKE_MARKERS) and "\ufffd" not in repaired:
                normalized = unicodedata.normalize("NFC", repaired); reason = "reversible-utf8-latin1-mojibake"; confidence = "exact-reversible"
        except (UnicodeEncodeError, UnicodeDecodeError):
            pass
    detail: dict[str, object] = {"changed": normalized != raw, "confidence": confidence}
    if reason: detail["reason"] = reason
    return normalized, detail


def normalize_mailboxes(values: list[str]) -> tuple[list[dict[str, object]], list[str]]:
    warnings: list[str] = []; result: list[dict[str, object]] = []; seen: set[str] = set()
    try: parsed = getaddresses(values)
    except (UnicodeError, ValueError): parsed = []; warnings.append("malformed-address-header")
    if sum(value.count("@") for value in values) > sum(address.count("@") for _, address in parsed):
        warnings.append("malformed-address")
    for raw_name, raw_address in parsed:
        clean_address = raw_address.strip(); clean_name = raw_name.strip(); mailbox: dict[str, object] = {}
        if clean_name:
            name, normalization = decode_name(clean_name); mailbox.update({"rawName": clean_name, "name": name, "nameNormalization": normalization})
        normalized_address = clean_address.lower() if ADDRESS_RE.fullmatch(clean_address) else None
        if normalized_address:
            mailbox.update({"address": clean_address, "normalizedAddress": normalized_address, "domain": normalized_address.rsplit("@", 1)[1]})
            key = normalized_address
        elif clean_address and not clean_name and "@" not in clean_address:
            name, normalization = decode_name(clean_address); mailbox.update({"rawName": clean_address, "name": name, "nameNormalization": normalization}); key = f"name:{name.lower()}"; warnings.append("name-only-mailbox")
        elif clean_address:
            mailbox["address"] = clean_address; key = f"malformed:{clean_address}"; warnings.append("malformed-address")
        elif clean_name:
            key = f"name:{str(mailbox['name']).lower()}"; warnings.append("name-only-mailbox")
        else:
            continue
        if key not in seen: seen.add(key); result.append(mailbox)
    return result, warnings


def parse_date(raw: str | None) -> tuple[dict[str, object] | None, list[str]]:
    if not raw or not raw.strip(): return None, ["missing-date"]
    value = raw.strip(); parsed = parsedate_tz(value)
    if parsed is None: return None, ["malformed-date"]
    year, month, day, hour, minute, second = parsed[:6]
    try: datetime(year, month, day, hour, minute, second)
    except ValueError: return None, ["malformed-date"]
    timezone = "explicit-offset" if EXPLICIT_OFFSET_RE.search(value) else "unknown"
    return {"raw": value, "year": year, "month": month, "day": day, "hour": hour, "minute": minute, "second": second, "timezone": timezone}, []


def parse_labels(values: list[str]) -> tuple[list[str], list[str]]:
    labels: list[str] = []; warnings: list[str] = []
    for value in values:
        try: parsed = next(csv.reader([value], skipinitialspace=True, escapechar="\\"))
        except csv.Error: parsed = [value]; warnings.append("malformed-gmail-labels")
        for label in parsed:
            clean = label.strip()
            if clean and clean not in labels: labels.append(clean)
    return labels, warnings


def header_shape(data: bytes) -> tuple[int, int]:
    folded = 0; names: Counter[bytes] = Counter()
    for line in data.splitlines():
        if line.startswith((b" ", b"\t")): folded += 1
        elif b":" in line: names[line.split(b":", 1)[0].strip().lower()] += 1
    return folded, sum(count - 1 for count in names.values() if count > 1)


def parse_header(block: HeaderBlock, archive_id: str, member_id: str) -> tuple[dict[str, object], dict[str, object]]:
    warnings: list[str] = []
    try: message = BytesHeaderParser(policy=policy.default).parsebytes(block.data + b"\n\n")
    except Exception: message = None; warnings.append("malformed-header")
    if block.malformed: warnings.append("malformed-or-overlong-header")
    sender: dict[str, object] | None = None; to: list[dict[str, object]] = []; cc: list[dict[str, object]] = []; bcc: list[dict[str, object]] = []
    recorded = None; message_id = None; labels: list[str] = []; content_family = "unknown"; thread_headers: list[str] = []
    if message is not None:
        sender_rows, sender_warnings = normalize_mailboxes([str(value) for value in message.get_all("From", [])]); warnings.extend(sender_warnings)
        sender = sender_rows[0] if sender_rows else None
        if len(sender_rows) > 1: warnings.append("multiple-senders")
        for field, target in (("To", to), ("Cc", cc), ("Bcc", bcc)):
            rows, row_warnings = normalize_mailboxes([str(value) for value in message.get_all(field, [])]); target.extend(rows); warnings.extend(row_warnings)
        recorded, date_warnings = parse_date(str(message["Date"]) if message["Date"] is not None else None); warnings.extend(date_warnings)
        if message["Message-ID"] is not None: message_id = str(message["Message-ID"]).strip() or None
        labels, label_warnings = parse_labels([str(value) for value in message.get_all("X-Gmail-Labels", [])]); warnings.extend(label_warnings)
        content_family = message.get_content_maintype() if message.get("Content-Type") is not None else "missing"
        thread_headers = [field for field in ("X-GM-THRID", "Thread-Index", "References", "In-Reply-To") if message.get(field) is not None]
    if sender is None: warnings.append("missing-sender")
    if not (to or cc or bcc): warnings.append("missing-recipients")
    if message_id is None: warnings.append("missing-message-id")
    status = "failed" if message is None else "complete" if not warnings else "partial"
    record: dict[str, object] = {"source": "gmail-takeout", "sourceArchiveId": archive_id, "sourceMemberId": member_id, "sourceOrdinal": block.ordinal, "to": to, "cc": cc, "bcc": bcc, "gmailLabels": labels, "parseStatus": status, "warnings": sorted(set(warnings))}
    if message_id is not None: record["messageId"] = message_id
    if recorded is not None: record["recordedAt"] = recorded
    if sender is not None: record["sender"] = sender
    folded, repeated = header_shape(block.data)
    diagnostics = {"headerBytes": len(block.data), "foldedHeaderLines": folded, "repeatedHeaderNames": repeated, "datePresent": recorded is not None, "messageIdPresent": message_id is not None, "senderPresent": sender is not None, "toPresent": bool(to), "ccPresent": bool(cc), "bccPresent": bool(bcc), "labelsPresent": bool(labels), "threadHeaders": thread_headers, "contentTypeFamily": content_family, "malformed": status == "failed" or block.malformed}
    return record, diagnostics


def mbox_members(paths: list[Path]) -> list[tuple[int, Path, zipfile.ZipInfo]]:
    result: list[tuple[int, Path, zipfile.ZipInfo]] = []
    for archive_index, path in enumerate(paths, 1):
        with zipfile.ZipFile(path) as archive:
            for info in sorted(archive.infolist(), key=lambda item: item.filename):
                if not info.is_dir() and classify_member(info.filename) == "mail-mbox" and PurePosixPath(info.filename.lower()).suffix == ".mbox": result.append((archive_index, path, info))
    return result


def run_probe(paths: list[Path], sample_size: int = SAMPLE_SIZE) -> dict[str, object]:
    members = mbox_members(paths)
    if not members: raise ValueError("No MBOX members were found.")
    reservoir: list[tuple[dict[str, object], dict[str, object]]] = []; rng = random.Random(0); seen = 0; total_boundaries = 0; generic = 0; overlong = 0
    for member_index, (archive_index, path, info) in enumerate(members, 1):
        with zipfile.ZipFile(path) as archive, archive.open(info, "r") as stream:
            stats = BoundaryStats()
            for block in iter_mbox_headers(stream, stats):
                item = parse_header(block, f"takeout-part-{archive_index:03d}", f"mail-member-{member_index:03d}"); seen += 1
                if len(reservoir) < sample_size: reservoir.append(item)
                else:
                    position = rng.randrange(seen)
                    if position < sample_size: reservoir[position] = item
            total_boundaries += stats.strict; generic += stats.generic; overlong += stats.overlong_headers
    diagnostics = [item[1] for item in reservoir]; sizes = [int(item["headerBytes"]) for item in diagnostics]
    return {"mboxMembers": len(members), "streamingMode": "direct-zip-member", "mboxVariant": "strict-line-start-from-with-ctime-shape", "messageBoundaries": total_boundaries, "genericFromLines": generic, "sampledMessages": len(reservoir), "headerParseSuccesses": sum(not bool(item["malformed"]) for item in diagnostics), "headerParseFailures": sum(bool(item["malformed"]) for item in diagnostics), "dateCoverage": sum(bool(item["datePresent"]) for item in diagnostics), "messageIdCoverage": sum(bool(item["messageIdPresent"]) for item in diagnostics), "fromCoverage": sum(bool(item["senderPresent"]) for item in diagnostics), "toCoverage": sum(bool(item["toPresent"]) for item in diagnostics), "ccCoverage": sum(bool(item["ccPresent"]) for item in diagnostics), "bccCoverage": sum(bool(item["bccPresent"]) for item in diagnostics), "gmailLabelsCoverage": sum(bool(item["labelsPresent"]) for item in diagnostics), "threadHeaderCoverage": dict(sorted(Counter(field for item in diagnostics for field in item["threadHeaders"]).items())), "malformedHeaderCount": sum(bool(item["malformed"]) for item in diagnostics), "foldedHeaderLineCount": sum(int(item["foldedHeaderLines"]) for item in diagnostics), "repeatedHeaderNameCount": sum(int(item["repeatedHeaderNames"]) for item in diagnostics), "headerBytes": {"minimum": min(sizes, default=0), "maximum": max(sizes, default=0), "average": round(sum(sizes) / len(sizes), 2) if sizes else 0}, "contentTypeFamilyCounts": dict(sorted(Counter(str(item["contentTypeFamily"]) for item in diagnostics).items())), "overlongHeaderCount": overlong}


def run_extract(paths: list[Path], output_path: Path) -> dict[str, object]:
    members = mbox_members(paths)
    if not members: raise ValueError("No MBOX members were found.")
    output_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700); descriptor, temporary = tempfile.mkstemp(prefix=f".{output_path.name}.", dir=output_path.parent); os.fchmod(descriptor, 0o600)
    rows = complete = partial = failed = dates = message_ids = senders = recipients = 0; labels: set[str] = set(); years: list[int] = []; boundaries = 0
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            for member_index, (archive_index, path, info) in enumerate(members, 1):
                with zipfile.ZipFile(path) as archive, archive.open(info, "r") as stream:
                    stats = BoundaryStats()
                    for block in iter_mbox_headers(stream, stats):
                        record, _ = parse_header(block, f"takeout-part-{archive_index:03d}", f"mail-member-{member_index:03d}")
                        output.write(json.dumps(record, ensure_ascii=False, separators=(",", ":")) + "\n"); rows += 1
                        complete += int(record["parseStatus"] == "complete"); partial += int(record["parseStatus"] == "partial"); failed += int(record["parseStatus"] == "failed")
                        dates += int("recordedAt" in record); message_ids += int("messageId" in record); senders += int("sender" in record); recipients += int(bool(record["to"] or record["cc"] or record["bcc"])); labels.update(record["gmailLabels"])
                        if isinstance(record.get("recordedAt"), dict) and isinstance(record["recordedAt"].get("year"), int): years.append(record["recordedAt"]["year"])
                    boundaries += stats.strict
        if rows != boundaries or complete + partial + failed != rows: raise ValueError("Gmail extraction totals do not reconcile.")
        os.replace(temporary, output_path)
    except Exception:
        try: os.unlink(temporary)
        except OSError: pass
        raise
    return {"mboxMembers": len(members), "messageBoundaries": boundaries, "rowsWritten": rows, "complete": complete, "partial": partial, "failed": failed, "recordsWithDate": dates, "recordsWithMessageId": message_ids, "recordsWithSender": senders, "recordsWithRecipients": recipients, "distinctLabels": len(labels), "earliestYear": min(years, default=None), "latestYear": max(years, default=None), "streamingMode": "direct-zip-member", "outputPath": str(output_path)}


def console_inventory(value: dict[str, object], output_path: Path) -> dict[str, object]:
    return {"outputPath": str(output_path), "archiveCount": value["archiveCount"], "archiveSizesBytes": [archive["sizeBytes"] for archive in value["archives"]], "totalEntries": value["totalEntries"], "totalDirectoryEntries": value["totalDirectoryEntries"], "totalFileEntries": value["totalFileEntries"], "summedCompressedMemberBytes": value["summedCompressedMemberBytes"], "summedUncompressedMemberBytes": value["summedUncompressedMemberBytes"], "duplicateMemberPathCount": value["duplicateMemberPathCount"], "families": value["families"], "safety": value["safety"], "payloadsRead": value["payloadsRead"]}


def main() -> None:
    parser = argparse.ArgumentParser(); parser.add_argument("mode", choices=("inventory", "probe", "extract")); parser.add_argument("archives", nargs="+"); parser.add_argument("--output")
    args = parser.parse_args(); paths = [Path(path) for path in args.archives]
    if args.mode == "inventory":
        output = Path(args.output or "working/google-takeout-inventory.json"); result = inventory_archives(paths); write_private_json(output, result); safe = console_inventory(result, output)
    elif args.mode == "probe": safe = run_probe(paths)
    else: safe = run_extract(paths, Path(args.output or "working/gmail-message-metadata.ndjson"))
    print(json.dumps(safe, separators=(",", ":")))


if __name__ == "__main__": main()
