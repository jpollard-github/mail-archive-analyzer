#!/usr/bin/env python3
"""Probe and stream private OLM envelope metadata without retaining message content."""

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
from email.utils import parseaddr
from pathlib import Path
from typing import BinaryIO, Iterable

MESSAGE_DIRECTORY = "com.microsoft.__Messages"
MESSAGE_FILE_RE = re.compile(r"^message_(\d{5})\.xml$")
ADDRESS_RE = re.compile(r"^[^\s<>@]+@[^\s<>@]+$")
OFFSET_RE = re.compile(r"(?:[Zz]|[+-]\d{2}:?\d{2})$")
YEAR_RE = re.compile(r"^(\d{4})-\d{2}-\d{2}")
DEFAULT_SAMPLE_SIZE = 75

SENDER_FIELDS = {"OPFMessageCopySenderName": "name", "OPFMessageCopySenderAddress": "address"}
RECIPIENT_CONTAINERS = {
    "OPFMessageCopyToAddresses": "to",
    "OPFMessageCopyCCAddresses": "cc",
    "OPFMessageCopyBCCAddresses": "bcc",
    "OPFMessageCopyReplyToAddresses": "replyTo",
}
MAILBOX_FIELDS = {
    "OPFContactEmailAddressName": "name",
    "OPFContactEmailAddressAddress": "address",
}
SCALAR_FIELDS = {
    "OPFMessageCopySentTime": "recordedAt",
    "OPFMessageCopyMessageID": "messageId",
    "OPFMessageCopyConversationID": "conversationId",
    "OPFMessageCopyThreadIndex": "threadIndex",
}
DISCOVERED_FIELDS = tuple(sorted((*SENDER_FIELDS, *RECIPIENT_CONTAINERS, *MAILBOX_FIELDS, *SCALAR_FIELDS)))


def local_name(name: str) -> str:
    return name.rsplit(":", 1)[-1]


def message_number(entry_path: str) -> int | None:
    match = MESSAGE_FILE_RE.fullmatch(entry_path.rsplit("/", 1)[-1])
    return int(match.group(1)) if match else None


def folder_path(entry_path: str) -> str | None:
    parts = entry_path.split("/")
    try:
        marker = parts.index(MESSAGE_DIRECTORY)
    except ValueError:
        return None
    if marker >= 2 and parts[marker - 2] == "Accounts":
        root = parts[marker - 1]
    elif marker == 1 and parts[0] == "Local":
        root = "Local"
    else:
        return None
    folders = parts[marker + 1:-1]
    return "/".join((root, *folders)) if root and folders else None


def discover_entries(archive: zipfile.ZipFile) -> list[zipfile.ZipInfo]:
    return sorted((item for item in archive.infolist() if not item.is_dir() and message_number(item.filename) is not None), key=lambda item: item.filename)


def deterministic_sample(entries: list[zipfile.ZipInfo], size: int = DEFAULT_SAMPLE_SIZE, required_paths: set[str] | None = None) -> list[zipfile.ZipInfo]:
    if size <= 0 or not entries:
        return []
    if len(entries) <= size:
        return list(entries)
    required = {index for index, entry in enumerate(entries) if entry.filename in (required_paths or set())}
    nested = next((index for index, entry in enumerate(entries) if len(entry.filename.split(MESSAGE_DIRECTORY, 1)[-1].split("/")) > 3), None)
    if nested is not None:
        required.add(nested)
    if len(required) > size:
        raise ValueError("Required probe cases exceed sample size.")
    positions = set(required)
    for index in range(size * 2):
        position = round(index * (len(entries) - 1) / (size * 2 - 1))
        positions.add(position)
        if len(positions) == size:
            break
    if len(positions) < size:
        for index in range(len(entries)):
            positions.add(index)
            if len(positions) == size:
                break
    return [entries[index] for index in sorted(positions)]


def normalize_mailbox(name: str | None, address: str | None) -> tuple[dict[str, str] | None, list[str]]:
    clean_name = name.strip() if name and name.strip() else None
    clean_address = address.strip() if address and address.strip() else None
    warnings: list[str] = []
    if clean_address and not clean_name:
        parsed_name, parsed_address = parseaddr(clean_address)
        if parsed_address and parsed_address != clean_address:
            clean_name = parsed_name.strip() or None
            clean_address = parsed_address.strip()
    normalized = clean_address.lower() if clean_address and ADDRESS_RE.fullmatch(clean_address) else None
    if clean_address and normalized is None:
        warnings.append("malformed-address")
    if not clean_name and not clean_address:
        return None, warnings
    mailbox: dict[str, str] = {}
    if clean_name:
        mailbox["name"] = clean_name
    if clean_address:
        mailbox["address"] = clean_address
    if normalized:
        mailbox["normalizedAddress"] = normalized
        mailbox["domain"] = normalized.rsplit("@", 1)[1]
    return mailbox, warnings


class EnvelopeHandler(xml.sax.handler.ContentHandler):
    def __init__(self) -> None:
        super().__init__()
        self.depth = 0
        self.root_shape: list[str] = []
        self.sender: dict[str, str] = {}
        self.recipients: dict[str, list[dict[str, str]]] = {kind: [] for kind in RECIPIENT_CONTAINERS.values()}
        self.scalars: dict[str, str] = {}
        self.present_fields: Counter[str] = Counter()
        self.envelope_fields: Counter[str] = Counter()
        self.envelope_attributes: Counter[str] = Counter()
        self.stack: list[str] = []
        self.current_kind: str | None = None
        self.current_mailbox: dict[str, str] | None = None
        self.active_field: tuple[str, str, str] | None = None
        self.parts: list[str] = []

    def startElement(self, name: str, attrs: object) -> None:  # noqa: N802
        tag = local_name(name)
        if any(ancestor in {*RECIPIENT_CONTAINERS, "OPFMessageCopySenderAddress"} for ancestor in self.stack):
            self.envelope_fields[tag] += 1
            get_names = getattr(attrs, "getNames", None)
            if callable(get_names):
                for attribute in get_names():
                    self.envelope_attributes[local_name(str(attribute))] += 1
        self.stack.append(tag)
        self.depth += 1
        if len(self.root_shape) < 2:
            self.root_shape.append(tag)
        if tag in DISCOVERED_FIELDS:
            self.present_fields[tag] += 1
        if tag in RECIPIENT_CONTAINERS:
            self.current_kind = RECIPIENT_CONTAINERS[tag]
        elif tag == "OPFMessageCopySenderAddress":
            self.current_kind = "sender"
        elif self.current_kind is not None and tag == "emailAddress":
            get_value = getattr(attrs, "getValue", None)
            get_names = getattr(attrs, "getNames", None)
            attribute_values = {
                local_name(str(attribute)): str(get_value(attribute))
                for attribute in (get_names() if callable(get_names) else [])
            }
            self.current_mailbox = {
                key: attribute_values[source]
                for source, key in MAILBOX_FIELDS.items()
                if source in attribute_values and attribute_values[source].strip()
            }
            if self.current_kind == "sender":
                self.sender.update(self.current_mailbox)
        if self.active_field is None:
            if tag in SENDER_FIELDS:
                self.active_field = ("sender", SENDER_FIELDS[tag], tag)
            elif tag in MAILBOX_FIELDS and self.current_kind is not None:
                if self.current_mailbox is None:
                    self.current_mailbox = {}
                self.active_field = ("mailbox", MAILBOX_FIELDS[tag], tag)
            elif tag in SCALAR_FIELDS and SCALAR_FIELDS[tag] in {"recordedAt", "messageId"}:
                self.active_field = ("scalar", SCALAR_FIELDS[tag], tag)
            if self.active_field is not None:
                self.parts = []

    def characters(self, content: str) -> None:
        if self.active_field is not None:
            self.parts.append(content)

    def endElement(self, name: str) -> None:  # noqa: N802
        tag = local_name(name)
        if self.active_field is not None:
            owner, field, expected = self.active_field
            if tag == expected:
                value = "".join(self.parts).strip()
                if value:
                    if owner == "sender":
                        self.sender[field] = value
                    elif owner == "mailbox" and self.current_mailbox is not None:
                        self.current_mailbox[field] = value
                    else:
                        self.scalars[field] = value
                self.active_field = None
                self.parts = []
        if tag == "emailAddress" and self.current_kind in {"to", "cc", "bcc", "replyTo"} and self.current_mailbox is not None:
            self.recipients[self.current_kind].append(self.current_mailbox)
            self.current_mailbox = None
        if tag in RECIPIENT_CONTAINERS or tag == "OPFMessageCopySenderAddress":
            self.current_kind = None
            self.current_mailbox = None
        self.depth -= 1
        if self.stack:
            self.stack.pop()


def parse_stream(stream: BinaryIO, entry_path: str, self_addresses: set[str] | None = None) -> tuple[dict[str, object], EnvelopeHandler]:
    handler = EnvelopeHandler()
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
    warnings: list[str] = []
    sender, sender_warnings = normalize_mailbox(handler.sender.get("name"), handler.sender.get("address"))
    warnings.extend(sender_warnings)
    lists: dict[str, list[dict[str, str]]] = {}
    for kind in ("to", "cc", "bcc"):
        normalized: list[dict[str, str]] = []
        seen: set[str] = set()
        for candidate in handler.recipients[kind]:
            mailbox, mailbox_warnings = normalize_mailbox(candidate.get("name"), candidate.get("address"))
            warnings.extend(mailbox_warnings)
            if mailbox is None:
                continue
            key = mailbox.get("normalizedAddress") or f"name:{mailbox.get('name', '').strip().lower()}"
            if key and key not in seen:
                seen.add(key)
                normalized.append(mailbox)
        lists[kind] = normalized
    if malformed:
        warnings.append("malformed-xml")
    if sender is None:
        warnings.append("missing-sender")
    if not any(lists.values()):
        warnings.append("missing-recipients")
    recorded = handler.scalars.get("recordedAt")
    correspondent_keys: list[str] = []
    for mailbox in ([sender] if sender else []) + lists["to"] + lists["cc"] + lists["bcc"]:
        key = mailbox.get("normalizedAddress") or (f"name:{mailbox['name'].strip().lower()}" if mailbox.get("name") else None)
        if key and (not self_addresses or key not in self_addresses) and key not in correspondent_keys:
            correspondent_keys.append(key)
    direction = classify_direction(sender, lists, self_addresses)
    status = "failed" if malformed else "complete" if not warnings else "partial"
    record: dict[str, object] = {
        "sourceEntryPath": entry_path,
        "folderPath": folder_path(entry_path),
        "to": lists["to"], "cc": lists["cc"], "bcc": lists["bcc"],
        "direction": direction,
        "correspondentKeys": sorted(correspondent_keys),
        "parseStatus": status,
        "warnings": sorted(set(warnings)),
    }
    if sender is not None:
        record["sender"] = sender
    if "messageId" in handler.scalars:
        record["messageId"] = handler.scalars["messageId"]
    if recorded:
        timestamp: dict[str, object] = {"value": recorded, "timezone": "explicit-offset" if OFFSET_RE.search(recorded) else "unknown"}
        match = YEAR_RE.match(recorded)
        if match:
            timestamp["year"] = int(match.group(1))
        record["recordedAt"] = timestamp
    return record, handler


def classify_direction(sender: dict[str, str] | None, lists: dict[str, list[dict[str, str]]], self_addresses: set[str] | None) -> str:
    if not self_addresses:
        return "unknown"
    sender_address = sender.get("normalizedAddress") if sender else None
    recipients = [mailbox.get("normalizedAddress") for kind in ("to", "cc", "bcc") for mailbox in lists[kind]]
    usable = [address for address in recipients if address]
    sender_self = sender_address in self_addresses if sender_address else False
    self_recipients = [address for address in usable if address in self_addresses]
    external_recipients = [address for address in usable if address not in self_addresses]
    if sender_self and external_recipients:
        return "mixed" if self_recipients else "sent"
    if sender_address and not sender_self and self_recipients:
        return "mixed" if external_recipients else "received"
    if sender_self and usable and not external_recipients:
        return "self"
    return "unknown"


def load_identities(path: Path) -> set[str] | None:
    if not path.exists():
        return None
    value = json.loads(path.read_text(encoding="utf-8"))
    addresses: set[str] = set()
    for identity in value.get("identities", []):
        for address in (*identity.get("addresses", []), *identity.get("aliases", [])):
            normalized = address.strip().lower()
            if not ADDRESS_RE.fullmatch(normalized):
                raise ValueError("Identity configuration contains an invalid address.")
            addresses.add(normalized)
    return addresses


def partial_paths_from_index(path: Path | None) -> set[str]:
    if path is None or not path.exists():
        return set()
    paths: set[str] = set()
    with path.open(encoding="utf-8") as source:
        for line in source:
            value = json.loads(line)
            if value.get("parseStatus") != "complete" and isinstance(value.get("sourceEntryPath"), str):
                paths.add(value["sourceEntryPath"])
    return paths


def run_probe(archive_path: Path, sample_size: int = DEFAULT_SAMPLE_SIZE, metadata_index: Path | None = None) -> dict[str, object]:
    roots: Counter[str] = Counter()
    field_presence: Counter[str] = Counter()
    envelope_field_presence: Counter[str] = Counter()
    envelope_attribute_presence: Counter[str] = Counter()
    sender_counts: list[int] = []
    recipient_counts: list[int] = []
    success = failure = no_sender = no_recipients = repeated = 0
    partial_paths = partial_paths_from_index(metadata_index)
    with zipfile.ZipFile(archive_path) as archive:
        sample = deterministic_sample(discover_entries(archive), sample_size, partial_paths)
        for entry in sample:
            with archive.open(entry, "r") as stream:
                record, handler = parse_stream(stream, entry.filename)
            roots["/".join(handler.root_shape) or "<unparsed>"] += 1
            for field in handler.present_fields:
                field_presence[field] += 1
            for field in handler.envelope_fields:
                envelope_field_presence[field] += 1
            for field in handler.envelope_attributes:
                envelope_attribute_presence[field] += 1
            success += int(record["parseStatus"] != "failed")
            failure += int(record["parseStatus"] == "failed")
            sender_count = int("sender" in record)
            recipient_count = sum(len(record[kind]) for kind in ("to", "cc", "bcc"))
            sender_counts.append(sender_count)
            recipient_counts.append(recipient_count)
            no_sender += int(sender_count == 0)
            no_recipients += int(recipient_count == 0)
            repeated += int(any(len(handler.recipients[kind]) > len(record[kind]) for kind in ("to", "cc", "bcc")))
    return {
        "sampled": len(sample), "xmlParseSuccesses": success, "xmlParseFailures": failure,
        "priorPartialMetadataCasesIncluded": sum(entry.filename in partial_paths for entry in sample),
        "rootShapeCounts": dict(sorted(roots.items())),
        "candidateFieldPresence": dict(sorted(field_presence.items())),
        "discoveredSchemaFieldNames": [field for field in DISCOVERED_FIELDS if field_presence[field] > 0],
        "envelopeSchemaFieldPresence": dict(sorted(envelope_field_presence.items())),
        "envelopeSchemaAttributePresence": dict(sorted(envelope_attribute_presence.items())),
        "recordsWithRepeatedRecipients": repeated,
        "recordsWithCcStructure": field_presence["OPFMessageCopyCCAddresses"],
        "recordsWithBccStructure": field_presence["OPFMessageCopyBCCAddresses"],
        "recordsWithReplyToStructure": field_presence["OPFMessageCopyReplyToAddresses"],
        "recordsWithConversationOrThreadField": field_presence["OPFMessageCopyConversationID"] + field_presence["OPFMessageCopyThreadIndex"],
        "recordsWithNoUsableSender": no_sender, "recordsWithNoUsableRecipients": no_recipients,
        "maximumSenderCount": max(sender_counts, default=0),
        "minimumRecipientCount": min(recipient_counts, default=0),
        "maximumRecipientCount": max(recipient_counts, default=0),
        "averageRecipientCount": round(statistics.fmean(recipient_counts), 2) if recipient_counts else 0,
    }


def run_extract(archive_path: Path, output_path: Path, identities_path: Path) -> dict[str, object]:
    output_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(output_path.parent, 0o700)
    self_addresses = load_identities(identities_path)
    temporary: str | None = None
    statuses: Counter[str] = Counter()
    directions: Counter[str] = Counter()
    sender_coverage = recipient_coverage = correspondent_coverage = low_only = rows = 0
    source_paths: set[str] = set()
    try:
        with zipfile.ZipFile(archive_path) as archive, tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output_path.parent, prefix=".message-correspondents.", suffix=".tmp", delete=False) as output:
            temporary = output.name
            os.chmod(temporary, 0o600)
            entries = discover_entries(archive)
            for entry in entries:
                if entry.filename in source_paths:
                    raise RuntimeError("Duplicate source entry path discovered.")
                source_paths.add(entry.filename)
                try:
                    with archive.open(entry, "r") as stream:
                        record, _ = parse_stream(stream, entry.filename, self_addresses)
                except (KeyError, OSError, ValueError, zipfile.BadZipFile):
                    record = {"sourceEntryPath": entry.filename, "folderPath": folder_path(entry.filename), "to": [], "cc": [], "bcc": [], "direction": "unknown", "correspondentKeys": [], "parseStatus": "failed", "warnings": ["entry-read-failed"]}
                output.write(json.dumps(record, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")
                rows += 1
                statuses[record["parseStatus"]] += 1
                directions[record["direction"]] += 1
                sender_coverage += int("sender" in record)
                recipient_coverage += int(any(record[kind] for kind in ("to", "cc", "bcc")))
                keys = record["correspondentKeys"]
                correspondent_coverage += int(bool(keys))
                low_only += int(bool(keys) and all(str(key).startswith("name:") for key in keys))
            output.flush()
            os.fsync(output.fileno())
        if rows != len(entries) or len(source_paths) != rows or sum(statuses.values()) != rows or sum(directions.values()) != rows:
            raise RuntimeError("Correspondent extraction totals do not reconcile.")
        if temporary is None:
            raise RuntimeError("Temporary output was not created.")
        os.replace(temporary, output_path)
        temporary = None
        os.chmod(output_path, 0o600)
        return {"outputPath": str(output_path), "sourceMessagesDiscovered": len(entries), "rowsWritten": rows,
                "complete": statuses["complete"], "partial": statuses["partial"], "failed": statuses["failed"],
                "senderCoverage": sender_coverage, "recipientCoverage": recipient_coverage,
                "directionCounts": {key: directions[key] for key in ("sent", "received", "self", "mixed", "unknown")},
                "recordsWithCorrespondent": correspondent_coverage, "recordsWithOnlyLowConfidenceNameKeys": low_only,
                "identityConfiguration": "configured" if self_addresses else "absent"}
    finally:
        if temporary:
            try:
                os.unlink(temporary)
            except FileNotFoundError:
                pass


def parser() -> argparse.ArgumentParser:
    root = argparse.ArgumentParser(description=__doc__)
    commands = root.add_subparsers(dest="mode", required=True)
    for mode in ("probe", "extract"):
        command = commands.add_parser(mode)
        command.add_argument("archive", type=Path)
    commands.choices["probe"].add_argument("--sample-size", type=int, default=DEFAULT_SAMPLE_SIZE)
    commands.choices["probe"].add_argument("--metadata-index", type=Path, default=Path("working/message-metadata.ndjson"))
    commands.choices["extract"].add_argument("--output", type=Path, default=Path("working/message-correspondents.ndjson"))
    commands.choices["extract"].add_argument("--identities", type=Path, default=Path("private-data/mail-identities.json"))
    return root


def main(argv: Iterable[str] | None = None) -> int:
    args = parser().parse_args(argv)
    try:
        result = run_probe(args.archive, args.sample_size, args.metadata_index) if args.mode == "probe" else run_extract(args.archive, args.output, args.identities)
        print(json.dumps(result, sort_keys=True, separators=(",", ":")))
        return 0
    except (FileNotFoundError, OSError, RuntimeError, ValueError, json.JSONDecodeError, zipfile.BadZipFile) as error:
        print(json.dumps({"error": type(error).__name__, "message": str(error)}, sort_keys=True), file=os.sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
