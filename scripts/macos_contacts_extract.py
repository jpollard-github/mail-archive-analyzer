#!/usr/bin/env python3
"""Extract complete public macOS Contacts data into ignored private outputs."""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import json
import os
import quopri
import re
import shutil
import subprocess
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, Iterator

from imessage_identity_normalization import (
    normalize_email,
    normalize_phone,
    normalize_text,
    phone_comparison_keys,
)
from imessage_inventory import (
    atomic_write_json,
    atomic_write_text,
    ensure_private_directory,
    repository_display_path,
)

DEFAULT_SOURCE_ROOT = Path("private-data/contacts/macos")
DEFAULT_CONTACTS_OUTPUT = Path("working/context/macos-contacts.ndjson.gz")
DEFAULT_RAW_VCARD_OUTPUT = Path(
    "working/context/macos-contacts-raw-vcard.ndjson.gz"
)
DEFAULT_SUMMARY_OUTPUT = Path(
    "working/context/macos-contacts-summary.md"
)
DEFAULT_INDEX_OUTPUT = Path(
    "working/context/macos-contact-handle-index.json"
)
DEFAULT_STATE_OUTPUT = Path(
    "working/context/macos-contacts-extraction.json"
)
DEFAULT_VCARD_ASSETS = DEFAULT_SOURCE_ROOT / "extracted-vcards"
DEFAULT_IMAGE_ASSETS = DEFAULT_SOURCE_ROOT / "extracted-images"
SWIFT_HELPER = Path("scripts/macos_contacts_export.swift")
SWIFT_INFO_PLIST = Path("scripts/macos_contacts_export_info.plist")
SWIFT_ENTITLEMENTS = Path(
    "scripts/macos_contacts_export_entitlements.plist"
)
GENERATED_DIRECTORY_NAMES = {"extracted-vcards", "extracted-images"}
VCARD_BLOCK_RE = re.compile(
    rb"BEGIN:VCARD(?:\r\n|\n|\r).*?END:VCARD(?:\r\n|\n|\r|$)",
    re.IGNORECASE | re.DOTALL,
)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_timestamp(now: datetime | None = None) -> str:
    value = now or utc_now()
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_bytes(value: bytes) -> str:
    return hashlib.sha256(value).hexdigest()


def atomic_write_gzip_ndjson(
    path: Path,
    rows: Iterable[dict[str, object]],
) -> None:
    ensure_private_directory(path.parent)
    temporary_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w+b",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as raw:
            temporary_name = raw.name
            os.chmod(temporary_name, 0o600)
            with gzip.GzipFile(
                filename="",
                mode="wb",
                fileobj=raw,
                mtime=0,
            ) as compressed:
                for row in rows:
                    serialized = (
                        json.dumps(
                            row,
                            ensure_ascii=False,
                            sort_keys=True,
                        )
                        + "\n"
                    )
                    compressed.write(serialized.encode("utf-8"))
            raw.flush()
            os.fsync(raw.fileno())
        os.replace(temporary_name, path)
        temporary_name = None
        os.chmod(path, 0o600)
    finally:
        if temporary_name is not None:
            try:
                os.unlink(temporary_name)
            except FileNotFoundError:
                pass


def iter_gzip_ndjson(path: Path) -> Iterator[dict[str, object]]:
    try:
        with gzip.open(path, "rt", encoding="utf-8") as source:
            for line in source:
                if not line.strip():
                    continue
                value = json.loads(line)
                if not isinstance(value, dict):
                    raise ValueError
                yield value
    except (OSError, EOFError, gzip.BadGzipFile, json.JSONDecodeError) as error:
        raise ValueError("Malformed private macOS Contacts stream.") from error


def discover_inputs(root: Path) -> dict[str, Path]:
    if not root.is_dir():
        raise FileNotFoundError(
            "Staged private macOS Contacts directory is missing."
        )
    children = [
        path
        for path in root.iterdir()
        if path.name not in GENERATED_DIRECTORY_NAMES
    ]
    vcards = [
        path
        for path in children
        if path.is_file()
        and path.suffix.lower() in {".vcf", ".vcard"}
    ]
    archives = [
        path
        for path in children
        if path.suffix.lower() == ".abbu"
    ]
    raw_copies = [
        path
        for path in children
        if path.is_dir() and path.name == "AddressBook"
    ]
    for label, candidates in (
        ("aggregate vCard", vcards),
        ("Contacts archive package", archives),
        ("raw AddressBook copy", raw_copies),
    ):
        if len(candidates) != 1:
            raise ValueError(
                f"Expected exactly one staged {label}; "
                f"found {len(candidates)}."
            )
    if not archives[0].is_dir():
        raise ValueError(
            "The staged Contacts archive must be treated as a package directory."
        )
    return {
        "aggregateVCard": vcards[0],
        "archivePackage": archives[0],
        "rawAddressBook": raw_copies[0],
    }


def directory_manifest(path: Path) -> list[dict[str, object]]:
    rows = []
    for file_path in sorted(
        (
            candidate
            for candidate in path.rglob("*")
            if candidate.is_file()
            and not any(
                part in GENERATED_DIRECTORY_NAMES
                for part in candidate.parts
            )
        ),
        key=lambda value: value.relative_to(path).as_posix(),
    ):
        rows.append(
            {
                "relativePath": file_path.relative_to(path).as_posix(),
                "byteSize": file_path.stat().st_size,
                "sha256": sha256_file(file_path),
            }
        )
    return rows


def database_structure(path: Path) -> dict[str, object]:
    database_files = sorted(
        (
            candidate
            for candidate in path.rglob("AddressBook-v*.abcddb")
            if candidate.is_file()
        ),
        key=lambda value: value.relative_to(path).as_posix(),
    )
    source_directories = set()
    top_level = 0
    per_source = 0
    complete_triplets = 0
    incomplete_triplets = 0
    for database in database_files:
        relative = database.relative_to(path)
        if "Sources" in relative.parts:
            index = relative.parts.index("Sources")
            if index + 1 < len(relative.parts):
                source_directories.add(relative.parts[index + 1])
            per_source += 1
        else:
            top_level += 1
        complete = all(
            database.with_name(f"{database.name}{suffix}").is_file()
            for suffix in ("-wal", "-shm")
        )
        complete_triplets += int(complete)
        incomplete_triplets += int(not complete)
    return {
        "databaseFileCount": len(database_files),
        "topLevelDatabaseCount": top_level,
        "perSourceDatabaseCount": per_source,
        "sourceDirectoryCount": len(source_directories),
        "completeDatabaseTripletCount": complete_triplets,
        "incompleteDatabaseTripletCount": incomplete_triplets,
    }


def inventory_preservation_inputs(
    inputs: dict[str, Path],
) -> dict[str, object]:
    archive_manifest = directory_manifest(inputs["archivePackage"])
    raw_manifest = directory_manifest(inputs["rawAddressBook"])
    archive_by_path = {
        str(row["relativePath"]): row for row in archive_manifest
    }
    raw_by_path = {str(row["relativePath"]): row for row in raw_manifest}
    shared_paths = set(archive_by_path) & set(raw_by_path)
    matching = sum(
        archive_by_path[path]["sha256"] == raw_by_path[path]["sha256"]
        for path in shared_paths
    )
    return {
        "aggregateVCard": {
            "present": True,
            "byteSize": inputs["aggregateVCard"].stat().st_size,
            "sha256": sha256_file(inputs["aggregateVCard"]),
        },
        "archivePackage": {
            "pathType": "directory-package",
            "fileCount": len(archive_manifest),
            "totalBytes": sum(
                int(row["byteSize"]) for row in archive_manifest
            ),
            "manifest": archive_manifest,
            "databaseStructure": database_structure(
                inputs["archivePackage"]
            ),
        },
        "rawAddressBook": {
            "pathType": "directory",
            "fileCount": len(raw_manifest),
            "totalBytes": sum(int(row["byteSize"]) for row in raw_manifest),
            "manifest": raw_manifest,
            "databaseStructure": database_structure(
                inputs["rawAddressBook"]
            ),
        },
        "archiveRawComparison": {
            "sharedRelativePathCount": len(shared_paths),
            "matchingPathAndHashCount": matching,
            "sharedPathDifferentHashCount": len(shared_paths) - matching,
            "archiveOnlyPathCount": len(
                set(archive_by_path) - set(raw_by_path)
            ),
            "rawOnlyPathCount": len(
                set(raw_by_path) - set(archive_by_path)
            ),
            "doubleCountingProhibited": True,
        },
    }


def split_vcard_physical_lines(block: bytes) -> list[bytes]:
    return re.split(rb"\r\n|\n|\r", block)


def unfold_vcard_lines(block: bytes) -> list[bytes]:
    unfolded: list[bytes] = []
    quoted_printable_continuation = False
    for physical in split_vcard_physical_lines(block):
        if (
            unfolded
            and (
                physical.startswith((b" ", b"\t"))
                or quoted_printable_continuation
            )
        ):
            continuation = (
                physical[1:]
                if physical.startswith((b" ", b"\t"))
                else physical
            )
            if quoted_printable_continuation and unfolded[-1].endswith(b"="):
                unfolded[-1] = unfolded[-1][:-1] + continuation
            else:
                unfolded[-1] += continuation
        else:
            unfolded.append(physical)
        head = unfolded[-1].split(b":", 1)[0].upper() if unfolded else b""
        quoted_printable_continuation = (
            b"ENCODING=QUOTED-PRINTABLE" in head
            and unfolded[-1].endswith(b"=")
        )
    return [line for line in unfolded if line]


def parse_parameters(parts: list[bytes]) -> list[dict[str, object]]:
    parameters = []
    for ordinal, raw in enumerate(parts):
        if b"=" in raw:
            name, value = raw.split(b"=", 1)
            values = [
                item.strip().strip(b'"').decode("latin-1")
                for item in value.split(b",")
            ]
        else:
            name = b"TYPE"
            values = [raw.decode("latin-1")]
        parameters.append(
            {
                "order": ordinal,
                "name": name.decode("latin-1"),
                "values": values,
                "raw": raw.decode("latin-1"),
            }
        )
    return parameters


def parameter_value(
    parameters: list[dict[str, object]],
    name: str,
) -> str | None:
    for parameter in parameters:
        if str(parameter["name"]).upper() == name.upper():
            values = parameter["values"]
            if isinstance(values, list) and values:
                return str(values[0])
    return None


def decode_vcard_text(
    raw_value: bytes,
    parameters: list[dict[str, object]],
) -> tuple[str, list[str]]:
    warnings = []
    encoding = (parameter_value(parameters, "ENCODING") or "").upper()
    decoded = (
        quopri.decodestring(raw_value)
        if encoding == "QUOTED-PRINTABLE"
        else raw_value
    )
    charset = parameter_value(parameters, "CHARSET")
    candidates = [charset] if charset else []
    candidates.extend(["utf-8", "latin-1"])
    for candidate in candidates:
        if candidate is None:
            continue
        try:
            return decoded.decode(candidate), warnings
        except (LookupError, UnicodeDecodeError):
            continue
    warnings.append("vcard-text-decode-failed")
    return decoded.decode("latin-1"), warnings


def media_extension(data: bytes) -> tuple[str, str]:
    if data.startswith(b"\xff\xd8\xff"):
        return ("jpg", "image/jpeg")
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ("png", "image/png")
    if data.startswith((b"GIF87a", b"GIF89a")):
        return ("gif", "image/gif")
    if len(data) >= 12 and b"ftyp" in data[4:12]:
        return ("heic", "image/heic")
    return ("bin", "application/octet-stream")


def private_asset_reference(
    path: Path,
    kind: str,
) -> dict[str, object]:
    data = path.read_bytes()
    _extension, media_type = media_extension(data)
    return {
        "kind": kind,
        "repositoryRelativePrivatePath": repository_display_path(path),
        "byteSize": len(data),
        "sha256": sha256_bytes(data),
        "mediaType": media_type,
    }


def parse_staged_vcards(
    path: Path,
    vcard_directory: Path,
    image_directory: Path,
) -> tuple[list[dict[str, object]], dict[str, object]]:
    source = path.read_bytes()
    blocks = VCARD_BLOCK_RE.findall(source)
    rows = []
    property_counts: Counter[str] = Counter()
    version_counts: Counter[str] = Counter()
    warning_count = 0
    embedded_images = 0
    uri_images = 0
    for card_ordinal, block in enumerate(blocks, 1):
        opaque_id = f"StagedVCard-{card_ordinal:06d}"
        vcard_path = vcard_directory / f"{opaque_id}.vcf"
        vcard_path.write_bytes(block)
        os.chmod(vcard_path, 0o600)
        properties = []
        for property_ordinal, line in enumerate(
            unfold_vcard_lines(block),
            1,
        ):
            if b":" not in line:
                properties.append(
                    {
                        "order": property_ordinal,
                        "parseStatus": "missing-value-separator",
                        "rawLine": line.decode("latin-1"),
                    }
                )
                warning_count += 1
                continue
            raw_head, raw_value = line.split(b":", 1)
            head_parts = raw_head.split(b";")
            grouped_name = head_parts[0].decode("latin-1")
            if "." in grouped_name:
                group, name = grouped_name.rsplit(".", 1)
            else:
                group, name = "", grouped_name
            name_upper = name.upper()
            parameters = parse_parameters(head_parts[1:])
            property_counts[name_upper] += 1
            decoded, warnings = decode_vcard_text(raw_value, parameters)
            warning_count += len(warnings)
            row: dict[str, object] = {
                "order": property_ordinal,
                "group": group,
                "name": name,
                "parameters": parameters,
                "rawHead": raw_head.decode("latin-1"),
                "rawValue": raw_value.decode("latin-1"),
                "decodedText": decoded,
                "warnings": warnings,
                "parseStatus": "complete",
            }
            if name_upper == "VERSION":
                version_counts[decoded.strip()] += 1
            if name_upper == "PHOTO":
                encoding = (
                    parameter_value(parameters, "ENCODING") or ""
                ).upper()
                if encoding in {"B", "BASE64"}:
                    try:
                        image = base64.b64decode(
                            re.sub(rb"\s+", b"", raw_value),
                            validate=True,
                        )
                        extension, media_type = media_extension(image)
                        image_path = (
                            image_directory
                            / f"{opaque_id}-photo-{property_ordinal:04d}.{extension}"
                        )
                        image_path.write_bytes(image)
                        os.chmod(image_path, 0o600)
                        row["binaryReference"] = {
                            "repositoryRelativePrivatePath":
                                repository_display_path(image_path),
                            "byteSize": len(image),
                            "sha256": sha256_bytes(image),
                            "mediaType": media_type,
                        }
                        embedded_images += 1
                    except (ValueError, base64.binascii.Error):
                        row["warnings"].append("photo-base64-decode-failed")
                        warning_count += 1
                elif re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", decoded):
                    row["uriValueRetainedWithoutFetch"] = decoded
                    uri_images += 1
            properties.append(row)
        rows.append(
            {
                "schemaVersion": 1,
                "opaqueVCardId": opaque_id,
                "sourceSha256": sha256_bytes(block),
                "sourceByteSize": len(block),
                "repositoryRelativePrivateVCardPath":
                    repository_display_path(vcard_path),
                "properties": properties,
            }
        )
    return rows, {
        "cardCount": len(rows),
        "propertyOccurrenceCount": sum(property_counts.values()),
        "propertyTypeCount": len(property_counts),
        "propertyCounts": dict(sorted(property_counts.items())),
        "versionCounts": dict(sorted(version_counts.items())),
        "embeddedImageCount": embedded_images,
        "uriImageCount": uri_images,
        "warningCount": warning_count,
        "unparsedByteCount": (
            len(source) - sum(len(block) for block in blocks)
        ),
    }


def load_framework_export(path: Path) -> dict[str, object]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError("Malformed private Contacts framework export.") from error
    if (
        not isinstance(value, dict)
        or value.get("version") != 1
        or not isinstance(value.get("unifiedContacts"), list)
        or not isinstance(value.get("rawContacts"), list)
        or not isinstance(value.get("containers"), list)
        or not isinstance(value.get("groups"), list)
    ):
        raise ValueError("Malformed private Contacts framework export.")
    return value


def normalize_framework_record(
    record: dict[str, object],
    temporary_root: Path,
    vcard_directory: Path,
    image_directory: Path,
) -> dict[str, object]:
    result = dict(record)
    phones = result.get("phoneNumbers", [])
    emails = result.get("emailAddresses", [])
    if not isinstance(phones, list) or not isinstance(emails, list):
        raise ValueError("Malformed private Contacts framework record.")
    normalized_phones = []
    for row in phones:
        if not isinstance(row, dict):
            raise ValueError("Malformed private Contacts framework record.")
        copy = dict(row)
        copy["normalizedComparisonKey"] = normalize_phone(
            row.get("rawValue")
        )
        copy["comparisonKeys"] = phone_comparison_keys(
            row.get("rawValue")
        )
        normalized_phones.append(copy)
    normalized_emails = []
    for row in emails:
        if not isinstance(row, dict):
            raise ValueError("Malformed private Contacts framework record.")
        copy = dict(row)
        copy["normalizedComparisonKey"] = normalize_email(
            row.get("rawValue")
        )
        normalized_emails.append(copy)
    result["phoneNumbers"] = normalized_phones
    result["emailAddresses"] = normalized_emails

    vcard_reference = result.get("vcardReference")
    if isinstance(vcard_reference, dict):
        relative = Path(str(vcard_reference["relativeTemporaryPath"]))
        source = temporary_root / relative
        destination = vcard_directory / source.name
        shutil.copyfile(source, destination)
        os.chmod(destination, 0o600)
        result["vcardReference"] = {
            "repositoryRelativePrivatePath":
                repository_display_path(destination),
            "byteSize": destination.stat().st_size,
            "sha256": sha256_file(destination),
        }
    image_references = []
    for row in result.get("imageReferences", []):
        if not isinstance(row, dict):
            raise ValueError("Malformed private Contacts image reference.")
        relative = Path(str(row["relativeTemporaryPath"]))
        source = temporary_root / relative
        destination = image_directory / source.name
        shutil.copyfile(source, destination)
        os.chmod(destination, 0o600)
        image_references.append(
            private_asset_reference(
                destination,
                str(row.get("kind") or "image"),
            )
        )
    result["imageReferences"] = image_references
    return result


def prepare_asset_directory(final_path: Path) -> Path:
    ensure_private_directory(final_path.parent)
    temporary = Path(
        tempfile.mkdtemp(
            prefix=f".{final_path.name}.",
            dir=final_path.parent,
        )
    )
    os.chmod(temporary, 0o700)
    return temporary


def publish_asset_directory(temporary: Path, final_path: Path) -> None:
    previous: Path | None = None
    if final_path.exists():
        previous = final_path.with_name(
            f".{final_path.name}.previous-{os.getpid()}"
        )
        os.replace(final_path, previous)
    try:
        os.replace(temporary, final_path)
        os.chmod(final_path, 0o700)
    except Exception:
        if previous is not None and previous.exists():
            os.replace(previous, final_path)
        raise
    if previous is not None:
        shutil.rmtree(previous)


def build_handle_index(
    unified: list[dict[str, object]],
    raw: list[dict[str, object]],
    generated_at: str,
    summary: dict[str, object],
) -> dict[str, object]:
    entries: dict[str, dict[str, object]] = {}
    raw_ids_by_key: dict[str, set[str]] = defaultdict(set)
    for record in raw:
        raw_id = str(record["opaqueRecordId"])
        for row in record.get("emailAddresses", []):
            key = row.get("normalizedComparisonKey")
            if key:
                raw_ids_by_key[f"email:{key}"].add(raw_id)
        for row in record.get("phoneNumbers", []):
            for key in row.get("comparisonKeys", {}):
                raw_ids_by_key[f"phone:{key}"].add(raw_id)
    for record in unified:
        contact_id = str(record["opaqueRecordId"])
        candidate = {
            "unifiedContactId": contact_id,
            "displayLabel": record.get("displayLabel", ""),
            "frameworkIdentifier": record.get("frameworkIdentifier", ""),
            "containerIdentifiers": record.get("containerIdentifiers", []),
            "allEmailAddresses": record.get("emailAddresses", []),
            "allPhoneNumbers": record.get("phoneNumbers", []),
        }
        occurrences: dict[str, list[dict[str, object]]] = defaultdict(list)
        for row in record.get("emailAddresses", []):
            key = row.get("normalizedComparisonKey")
            if key:
                occurrences[f"email:{key}"].append(row)
        for row in record.get("phoneNumbers", []):
            for key, equivalence in row.get("comparisonKeys", {}).items():
                occurrences[f"phone:{key}"].append(
                    {**row, "equivalence": equivalence}
                )
        for key, matching in occurrences.items():
            entry = entries.setdefault(
                key,
                {
                    "kind": key.split(":", 1)[0],
                    "comparisonKey": key.split(":", 1)[1],
                    "unifiedCandidates": [],
                    "matchingRawContactIds": [],
                },
            )
            entry["unifiedCandidates"].append(
                {
                    **candidate,
                    "matchingOccurrences": matching,
                }
            )
    for key, entry in entries.items():
        candidates = entry["unifiedCandidates"]
        candidates.sort(
            key=lambda row: str(row["unifiedContactId"])
        )
        entry["matchingRawContactIds"] = sorted(
            raw_ids_by_key.get(key, set())
        )
        entry["matchingUnifiedContactCount"] = len(candidates)
        entry["uniqueUnifiedContact"] = len(candidates) == 1
        entry["ambiguityReasons"] = (
            ["value-occurs-in-multiple-unified-contacts"]
            if len(candidates) > 1
            else []
        )
    return {
        "version": 1,
        "privacy": "PRIVATE — ignored macOS Contact handle index",
        "generatedAt": generated_at,
        "normalization": {
            "email": "trim, Unicode NFC, lowercase, exact equality",
            "phone": (
                "presentation punctuation removed; leading plus preserved; "
                "exact digit equivalence; explicit US 10-digit/+1 equivalence"
            ),
            "suffixMatching": False,
            "fuzzyMatching": False,
        },
        "entries": dict(sorted(entries.items())),
        "summary": summary,
    }


def extraction_summary(
    framework: dict[str, object],
    unified: list[dict[str, object]],
    raw: list[dict[str, object]],
    vcard_summary: dict[str, object],
    preservation: dict[str, object],
) -> dict[str, object]:
    repeated_fields = (
        "phoneNumbers",
        "emailAddresses",
        "postalAddresses",
        "dates",
        "contactRelations",
        "socialProfiles",
        "instantMessageAddresses",
        "urlAddresses",
    )
    occurrence_counts = {
        field: sum(
            len(record.get(field, []))
            for record in unified
            if isinstance(record.get(field, []), list)
        )
        for field in repeated_fields
    }
    contacts_with = {
        "phones": sum(bool(row.get("phoneNumbers")) for row in unified),
        "emails": sum(bool(row.get("emailAddresses")) for row in unified),
        "notes": sum(bool(row.get("note")) for row in unified),
        "images": sum(bool(row.get("imageReferences")) for row in unified),
        "addresses": sum(
            bool(row.get("postalAddresses")) for row in unified
        ),
        "dates": sum(
            bool(row.get("dates"))
            or bool(row.get("birthday"))
            or bool(row.get("nonGregorianBirthday"))
            for row in unified
        ),
        "relations": sum(
            bool(row.get("contactRelations")) for row in unified
        ),
        "socialProfiles": sum(
            bool(row.get("socialProfiles")) for row in unified
        ),
        "instantMessageAddresses": sum(
            bool(row.get("instantMessageAddresses")) for row in unified
        ),
        "urls": sum(bool(row.get("urlAddresses")) for row in unified),
    }
    groups = framework["groups"]
    assert isinstance(groups, list)
    warnings = list(framework.get("warnings", []))
    warnings.extend(
        warning
        for row in [*unified, *raw]
        for warning in row.get("warnings", [])
    )
    return {
        "authorizationState": framework["authorizationState"],
        "frameworkAvailable": framework["frameworkAvailable"],
        "extractionTimestamp": framework.get("extractionTimestamp"),
        "unifiedContactCount": len(unified),
        "rawContactCount": len(raw),
        "containerCount": len(framework["containers"]),
        "groupCount": len(groups),
        "groupMembershipCount": sum(
            len(row.get("memberFrameworkIdentifiers", []))
            for row in groups
            if isinstance(row, dict)
        ),
        "contactsWith": contacts_with,
        "occurrenceCounts": occurrence_counts,
        "requestedPublicKeys": framework.get("requestedKeys", []),
        "readablePublicKeys": framework.get("readableKeys", []),
        "unavailablePublicKeys": framework.get("unavailableKeys", []),
        "frameworkVCardExportCount": sum(
            isinstance(row.get("vcardReference"), dict)
            for row in [*unified, *raw]
        ),
        "stagedVCard": vcard_summary,
        "preservationInputs": preservation,
        "unifiedStagedVCardCountDifference": (
            len(unified) - int(vcard_summary["cardCount"])
        ),
        "warningCount": len(warnings)
        + int(vcard_summary["warningCount"]),
        "rawToUnifiedLinkage": framework.get("rawToUnifiedLinkage"),
        "outlookGmailContactMatchingUsed": False,
    }


def render_summary(
    summary: dict[str, object],
    paths: dict[str, Path],
) -> str:
    contacts_with = summary["contactsWith"]
    occurrences = summary["occurrenceCounts"]
    preservation = summary["preservationInputs"]
    comparison = preservation["archiveRawComparison"]
    archive_structure = preservation["archivePackage"][
        "databaseStructure"
    ]
    raw_structure = preservation["rawAddressBook"]["databaseStructure"]
    lines = [
        "# macOS Contacts extraction summary",
        "",
        "> PRIVATE — ignored local complete public Contacts extraction. Exact values identify Contact cards structurally; they do not establish relationship meaning or historical ownership.",
        "",
        "## Framework extraction",
        "",
        f"- Authorization: {summary['authorizationState']}",
        f"- Framework available: {str(summary['frameworkAvailable']).lower()}",
        f"- Extraction time: {summary['extractionTimestamp']}",
        f"- Unified contacts: {summary['unifiedContactCount']}",
        f"- Raw/non-unified contacts: {summary['rawContactCount']}",
        f"- Containers: {summary['containerCount']}",
        f"- Groups/lists: {summary['groupCount']}",
        f"- Group memberships: {summary['groupMembershipCount']}",
        f"- Requested public keys: {len(summary['requestedPublicKeys'])}",
        f"- Readable public keys: {len(summary['readablePublicKeys'])}",
        f"- Unavailable public keys: {len(summary['unavailablePublicKeys'])}",
        f"- Framework vCards preserved: {summary['frameworkVCardExportCount']}",
        f"- Warnings: {summary['warningCount']}",
        "",
        "## Field coverage",
        "",
    ]
    for name, count in contacts_with.items():
        lines.append(f"- Contacts with {name}: {count}")
    lines.extend(["", "### Repeated value occurrences", ""])
    for name, count in occurrences.items():
        lines.append(f"- {name}: {count}")
    lines.extend(
        [
            "",
            "## Staged vCard cross-check",
            "",
            f"- Cards: {summary['stagedVCard']['cardCount']}",
            f"- Versions: {json.dumps(summary['stagedVCard']['versionCounts'], sort_keys=True)}",
            f"- Property occurrences: {summary['stagedVCard']['propertyOccurrenceCount']}",
            f"- Embedded images preserved: {summary['stagedVCard']['embeddedImageCount']}",
            f"- URI images retained without fetching: {summary['stagedVCard']['uriImageCount']}",
            f"- Unified/framework minus staged-card count: {summary['unifiedStagedVCardCountDifference']}",
            "",
            "## Archive and raw snapshot structure",
            "",
            f"- Archive files: {preservation['archivePackage']['fileCount']}",
            f"- Raw-copy files: {preservation['rawAddressBook']['fileCount']}",
            f"- Shared relative paths: {comparison['sharedRelativePathCount']}",
            f"- Matching shared path hashes: {comparison['matchingPathAndHashCount']}",
            f"- Shared paths with different hashes: {comparison['sharedPathDifferentHashCount']}",
            f"- Archive-only paths: {comparison['archiveOnlyPathCount']}",
            f"- Raw-only paths: {comparison['rawOnlyPathCount']}",
            f"- Archive root/per-source databases: {archive_structure['topLevelDatabaseCount']} / {archive_structure['perSourceDatabaseCount']}",
            f"- Raw root/per-source databases: {raw_structure['topLevelDatabaseCount']} / {raw_structure['perSourceDatabaseCount']}",
            "- Archive and raw-copy counts are overlapping preservation views and are not added.",
            "- Undocumented SQLite tables are not the semantic extraction contract.",
            "",
            "## Private outputs",
            "",
        ]
    )
    for label, path in paths.items():
        lines.append(f"- {label}: `{repository_display_path(path)}`")
    return "\n".join(lines) + "\n"


def run_swift_export(
    output_directory: Path,
    request_access: bool,
) -> subprocess.CompletedProcess[str]:
    if sys.platform != "darwin":
        raise RuntimeError(
            "Contacts.framework is unavailable because this is not macOS."
        )
    cache = output_directory / "swift-module-cache"
    app = output_directory / "MailArchiveContactsExport.app"
    contents = app / "Contents"
    executable_directory = contents / "MacOS"
    executable_directory.mkdir(parents=True)
    executable = executable_directory / "macos-contacts-export"
    shutil.copyfile(SWIFT_INFO_PLIST, contents / "Info.plist")
    compile_command = [
        "xcrun",
        "swiftc",
        "-module-cache-path",
        str(cache),
        "-o",
        str(executable),
        str(SWIFT_HELPER),
        "-Xlinker",
        "-sectcreate",
        "-Xlinker",
        "__TEXT",
        "-Xlinker",
        "__info_plist",
        "-Xlinker",
        str(SWIFT_INFO_PLIST),
    ]
    compiled = subprocess.run(
        compile_command,
        text=True,
        capture_output=True,
        check=False,
        timeout=300,
    )
    if compiled.returncode != 0:
        raise RuntimeError("Contacts framework helper compilation failed.")
    signed = subprocess.run(
        [
            "codesign",
            "--force",
            "--sign",
            "-",
            "--entitlements",
            str(SWIFT_ENTITLEMENTS),
            str(app),
        ],
        text=True,
        capture_output=True,
        check=False,
        timeout=60,
    )
    if signed.returncode != 0:
        raise RuntimeError("Contacts framework helper signing failed.")
    command = [
        str(executable),
        "--output",
        str(output_directory),
    ]
    if request_access:
        command.append("--request-access")
    return subprocess.run(
        command,
        text=True,
        capture_output=True,
        check=False,
        timeout=300,
    )


def extract(
    source_root: Path,
    contacts_output: Path,
    raw_vcard_output: Path,
    summary_output: Path,
    index_output: Path,
    state_output: Path,
    vcard_assets: Path,
    image_assets: Path,
    framework_export_path: Path | None = None,
    request_access: bool = True,
    now: datetime | None = None,
) -> dict[str, object]:
    generated_at = iso_timestamp(now)
    inputs = discover_inputs(source_root)
    preservation = inventory_preservation_inputs(inputs)
    temporary_vcards = prepare_asset_directory(vcard_assets)
    temporary_images = prepare_asset_directory(image_assets)
    try:
        with tempfile.TemporaryDirectory(
            prefix="macos-contacts-framework-"
        ) as framework_directory_name:
            framework_directory = Path(framework_directory_name)
            if framework_export_path is None:
                result = run_swift_export(
                    framework_directory,
                    request_access,
                )
                framework_path = (
                    framework_directory / "framework-export.json"
                )
                if not framework_path.is_file():
                    raise RuntimeError(
                        "Contacts framework helper did not produce an export."
                    )
            else:
                framework_path = framework_export_path
                fixture_assets = framework_export_path.parent
                for directory_name in ("vcards", "images"):
                    source = fixture_assets / directory_name
                    destination = framework_directory / directory_name
                    if source.is_dir():
                        shutil.copytree(source, destination)
                shutil.copyfile(
                    framework_export_path,
                    framework_directory / "framework-export.json",
                )
                framework_path = (
                    framework_directory / "framework-export.json"
                )
                result = subprocess.CompletedProcess([], 0, "", "")
            framework = load_framework_export(framework_path)
            if framework.get("authorizationState") != "authorized":
                raise RuntimeError(
                    "Contacts framework authorization is incomplete: "
                    f"{framework.get('authorizationState', 'unknown')}."
                )
            if result.returncode != 0:
                raise RuntimeError(
                    "Contacts framework extraction did not complete."
                )
            raw_vcard_rows, vcard_summary = parse_staged_vcards(
                inputs["aggregateVCard"],
                temporary_vcards,
                temporary_images,
            )
            unified = [
                normalize_framework_record(
                    row,
                    framework_directory,
                    temporary_vcards,
                    temporary_images,
                )
                for row in framework["unifiedContacts"]
            ]
            raw = [
                normalize_framework_record(
                    row,
                    framework_directory,
                    temporary_vcards,
                    temporary_images,
                )
                for row in framework["rawContacts"]
            ]
            summary = extraction_summary(
                framework,
                unified,
                raw,
                vcard_summary,
                preservation,
            )
            index = build_handle_index(
                unified,
                raw,
                generated_at,
                summary,
            )
            paths = {
                "canonical contact stream": contacts_output,
                "raw vCard property stream": raw_vcard_output,
                "handle index": index_output,
                "extraction state": state_output,
                "vCard assets": vcard_assets,
                "image assets": image_assets,
            }
            state = {
                "version": 1,
                "privacy": "PRIVATE — ignored macOS Contacts extraction state",
                "generatedAt": generated_at,
                "summary": summary,
                "outputs": {
                    label: repository_display_path(path)
                    for label, path in paths.items()
                },
            }
            atomic_write_gzip_ndjson(
                contacts_output,
                [
                    *(
                        {**row, "canonicalView": "unified"}
                        for row in unified
                    ),
                    *(
                        {**row, "canonicalView": "raw"}
                        for row in raw
                    ),
                ],
            )
            atomic_write_gzip_ndjson(
                raw_vcard_output,
                raw_vcard_rows,
            )
            atomic_write_json(index_output, index)
            atomic_write_json(state_output, state)
            atomic_write_text(
                summary_output,
                render_summary(summary, paths),
            )
        publish_asset_directory(temporary_vcards, vcard_assets)
        publish_asset_directory(temporary_images, image_assets)
        return state
    except Exception:
        if temporary_vcards.exists():
            shutil.rmtree(temporary_vcards)
        if temporary_images.exists():
            shutil.rmtree(temporary_images)
        raise


def aggregate_status(state_path: Path) -> dict[str, object]:
    try:
        value = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(
            "Required canonical macOS Contacts extraction is missing or malformed."
        ) from error
    if (
        not isinstance(value, dict)
        or value.get("version") != 1
        or not isinstance(value.get("summary"), dict)
    ):
        raise ValueError(
            "Required canonical macOS Contacts extraction is malformed."
        )
    summary = value["summary"]
    preservation = summary["preservationInputs"]
    comparison = preservation["archiveRawComparison"]
    archive_structure = preservation["archivePackage"][
        "databaseStructure"
    ]
    raw_structure = preservation["rawAddressBook"]["databaseStructure"]
    return {
        "authorizationState": summary["authorizationState"],
        "frameworkAvailable": summary["frameworkAvailable"],
        "unifiedContactCount": summary["unifiedContactCount"],
        "rawContactCount": summary["rawContactCount"],
        "containerCount": summary["containerCount"],
        "groupCount": summary["groupCount"],
        "groupMembershipCount": summary["groupMembershipCount"],
        "contactsWith": summary["contactsWith"],
        "occurrenceCounts": summary["occurrenceCounts"],
        "requestedPublicKeyCount": len(
            summary["requestedPublicKeys"]
        ),
        "readablePublicKeyCount": len(summary["readablePublicKeys"]),
        "unavailablePublicKeyCount": len(
            summary["unavailablePublicKeys"]
        ),
        "frameworkVCardExportCount": summary[
            "frameworkVCardExportCount"
        ],
        "stagedVCardCount": summary["stagedVCard"]["cardCount"],
        "stagedVCardEmbeddedImageCount": summary["stagedVCard"][
            "embeddedImageCount"
        ],
        "archiveFileCount": preservation["archivePackage"]["fileCount"],
        "rawCopyFileCount": preservation["rawAddressBook"]["fileCount"],
        "manifestMatchingPathHashCount": comparison[
            "matchingPathAndHashCount"
        ],
        "manifestDifferentHashCount": comparison[
            "sharedPathDifferentHashCount"
        ],
        "archiveDatabaseTriplets": archive_structure[
            "completeDatabaseTripletCount"
        ],
        "rawCopyDatabaseTriplets": raw_structure[
            "completeDatabaseTripletCount"
        ],
        "warningCount": summary["warningCount"],
        "outlookGmailContactMatchingUsed": False,
        "outputs": value["outputs"],
        "privacyBoundary": (
            "Aggregate status only; no Contact values, group names, "
            "source identifiers, image paths, or notes are printed."
        ),
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Extract or inspect private macOS Contacts data."
    )
    parser.add_argument("mode", choices=("extract", "status"))
    parser.add_argument("--source-root", type=Path, default=DEFAULT_SOURCE_ROOT)
    parser.add_argument(
        "--contacts-output",
        type=Path,
        default=DEFAULT_CONTACTS_OUTPUT,
    )
    parser.add_argument(
        "--raw-vcard-output",
        type=Path,
        default=DEFAULT_RAW_VCARD_OUTPUT,
    )
    parser.add_argument(
        "--summary-output",
        type=Path,
        default=DEFAULT_SUMMARY_OUTPUT,
    )
    parser.add_argument("--index-output", type=Path, default=DEFAULT_INDEX_OUTPUT)
    parser.add_argument("--state-output", type=Path, default=DEFAULT_STATE_OUTPUT)
    parser.add_argument("--vcard-assets", type=Path, default=DEFAULT_VCARD_ASSETS)
    parser.add_argument("--image-assets", type=Path, default=DEFAULT_IMAGE_ASSETS)
    parser.add_argument(
        "--framework-export",
        type=Path,
        help="Synthetic framework JSON used only by focused local tests.",
    )
    return parser


def main(arguments: Iterable[str] | None = None) -> int:
    options = build_parser().parse_args(arguments)
    try:
        if options.mode == "status":
            print(
                json.dumps(
                    aggregate_status(options.state_output),
                    sort_keys=True,
                )
            )
            return 0
        state = extract(
            options.source_root,
            options.contacts_output,
            options.raw_vcard_output,
            options.summary_output,
            options.index_output,
            options.state_output,
            options.vcard_assets,
            options.image_assets,
            options.framework_export,
        )
        status = aggregate_status(options.state_output)
        print(json.dumps(status, sort_keys=True))
        return 0
    except (
        FileNotFoundError,
        RuntimeError,
        ValueError,
        subprocess.SubprocessError,
    ) as error:
        print(f"macOS Contacts extraction stopped: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
