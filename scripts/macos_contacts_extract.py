#!/usr/bin/env python3
"""Project staged macOS Contacts vCards into ignored private outputs."""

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
DEFAULT_FRAMEWORK_OUTPUT = Path(
    "working/context/macos-contacts-framework-enrichment.ndjson.gz"
)
DEFAULT_VCARD_ASSETS = DEFAULT_SOURCE_ROOT / "extracted-vcards"
DEFAULT_IMAGE_ASSETS = DEFAULT_SOURCE_ROOT / "extracted-images"
SWIFT_HELPER = Path("scripts/macos_contacts_export.swift")
GENERATED_DIRECTORY_NAMES = {"extracted-vcards", "extracted-images"}
VCARD_BLOCK_RE = re.compile(
    rb"BEGIN:VCARD(?:\r\n|\n|\r).*?END:VCARD(?:\r\n|\n|\r|$)",
    re.IGNORECASE | re.DOTALL,
)
PARSER_SCHEMA_VERSION = 2
STANDARD_VCARD_PROPERTIES = {
    "ADR",
    "ANNIVERSARY",
    "BDAY",
    "BEGIN",
    "CATEGORIES",
    "EMAIL",
    "END",
    "FN",
    "GENDER",
    "IMPP",
    "KIND",
    "LANG",
    "LOGO",
    "N",
    "NICKNAME",
    "NOTE",
    "ORG",
    "PHOTO",
    "PRODID",
    "RELATED",
    "REV",
    "ROLE",
    "SOUND",
    "SOURCE",
    "TEL",
    "TITLE",
    "TZ",
    "UID",
    "URL",
    "VERSION",
    "XML",
}
GOVERNANCE = {
    "canonicalSource": "staged-macos-vcard",
    "preservationSources": [
        "staged-macos-contacts-archive",
        "staged-macos-raw-addressbook",
    ],
    "frameworkRole": "optional-enrichment",
    "automaticMatchRule": "exact-unique-normalized-phone-or-email",
    "ambiguousMatchPolicy": "human-review",
    "noExactMatchPolicy": "remain-unmatched",
    "manualOverridePrecedence": True,
    "manualDecisionsSilentlyOverwritten": False,
    "contactCardCoMembershipHistoricalOwnershipClaimed": False,
    "relationshipMeaningClaimed": False,
    "fuzzyMatching": False,
    "suffixOnlyPhoneMatching": False,
    "nameBasedMatching": False,
    "messageFrequencyInference": False,
    "automaticCrossSourcePersonMerge": False,
    "rerunBinding": "input-hashes-parser-version-rules-and-generated-timestamp",
}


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


def vcard_unescape(value: str) -> str:
    result = []
    index = 0
    while index < len(value):
        if value[index] != "\\" or index + 1 >= len(value):
            result.append(value[index])
            index += 1
            continue
        escaped = value[index + 1]
        result.append("\n" if escaped in {"n", "N"} else escaped)
        index += 2
    return "".join(result)


def split_vcard_value(value: str, separator: str) -> list[str]:
    result = []
    current = []
    escaped = False
    for character in value:
        if escaped:
            current.extend(("\\", character))
            escaped = False
        elif character == "\\":
            escaped = True
        elif character == separator:
            result.append(vcard_unescape("".join(current)))
            current = []
        else:
            current.append(character)
    if escaped:
        current.append("\\")
    result.append(vcard_unescape("".join(current)))
    return result


def parameter_values(
    parameters: list[dict[str, object]],
    name: str,
) -> list[str]:
    result = []
    for parameter in parameters:
        if str(parameter["name"]).upper() == name.upper():
            values = parameter.get("values", [])
            if isinstance(values, list):
                result.extend(str(value) for value in values)
    return result


def parse_staged_vcards(
    path: Path,
    vcard_directory: Path,
    image_directory: Path,
) -> tuple[list[dict[str, object]], dict[str, object]]:
    source = path.read_bytes()
    blocks = VCARD_BLOCK_RE.findall(source)
    if not blocks:
        raise ValueError("The staged aggregate vCard contains no complete cards.")
    remainder = VCARD_BLOCK_RE.sub(b"", source).strip(b"\xef\xbb\xbf \t\r\n")
    if remainder:
        raise ValueError(
            "The staged aggregate vCard contains meaningful bytes outside complete cards."
        )
    source_file_sha256 = sha256_bytes(source)
    rows = []
    property_counts: Counter[str] = Counter()
    version_counts: Counter[str] = Counter()
    warning_count = 0
    embedded_images = 0
    uri_images = 0
    unknown_property_count = 0
    apple_property_count = 0
    for card_ordinal, block in enumerate(blocks, 1):
        card_sha256 = sha256_bytes(block)
        unfolded_lines = unfold_vcard_lines(block)
        explicit_identity = ""
        for line in unfolded_lines:
            if b":" not in line:
                continue
            raw_head, raw_value = line.split(b":", 1)
            head_parts = raw_head.split(b";")
            property_name = (
                head_parts[0].decode("latin-1").rsplit(".", 1)[-1].upper()
            )
            if property_name not in {"UID", "X-ABUID"}:
                continue
            value, _warnings = decode_vcard_text(
                raw_value,
                parse_parameters(head_parts[1:]),
            )
            if normalize_text(value):
                explicit_identity = normalize_text(value)
                break
        identity_digest = (
            sha256_bytes(
                f"explicit:{explicit_identity}".encode("utf-8")
            )
            if explicit_identity
            else card_sha256
        )
        opaque_id = f"MacVCard-{identity_digest[:16]}-{card_ordinal:06d}"
        vcard_path = vcard_directory / f"{opaque_id}.vcf"
        vcard_path.write_bytes(block)
        os.chmod(vcard_path, 0o600)
        properties = []
        for property_ordinal, line in enumerate(unfolded_lines, 1):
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
            unknown_property_count += int(
                name_upper not in STANDARD_VCARD_PROPERTIES
                and not name_upper.startswith("X-")
            )
            apple_property_count += int(name_upper.startswith("X-"))
            decoded, warnings = decode_vcard_text(raw_value, parameters)
            warning_count += len(warnings)
            row: dict[str, object] = {
                "order": property_ordinal,
                "group": group,
                "name": name,
                "normalizedName": name_upper,
                "parameters": parameters,
                "rawHead": raw_head.decode("latin-1"),
                "rawValue": raw_value.decode("latin-1"),
                "decodedText": decoded,
                "decodedValue": vcard_unescape(decoded),
                "typeLabels": parameter_values(parameters, "TYPE"),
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
                            "sourceCardOrdinal": card_ordinal,
                            "sourcePropertyOrdinal": property_ordinal,
                        }
                        embedded_images += 1
                    except (ValueError, base64.binascii.Error):
                        row["warnings"].append("photo-base64-decode-failed")
                        warning_count += 1
                elif re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", decoded):
                    row["uriValueRetainedWithoutFetch"] = decoded
                    uri_images += 1
            properties.append(row)
        group_labels = {
            str(row["group"]): str(row["decodedValue"])
            for row in properties
            if row.get("normalizedName") == "X-ABLABEL"
            and row.get("group")
            and row.get("decodedValue")
        }
        for row in properties:
            group = str(row.get("group") or "")
            custom_label = group_labels.get(group, "")
            row["appleCustomLabel"] = custom_label
            type_labels = row.get("typeLabels", [])
            row["userFacingLabel"] = (
                custom_label
                or (
                    str(type_labels[0])
                    if isinstance(type_labels, list) and type_labels
                    else ""
                )
            )
        rows.append(
            {
                "schemaVersion": PARSER_SCHEMA_VERSION,
                "opaqueVCardId": opaque_id,
                "sourceKind": "staged-macos-vcard",
                "sourceFileSha256": source_file_sha256,
                "cardOrdinal": card_ordinal,
                "cardSha256": card_sha256,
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
        "unknownPropertyCount": unknown_property_count,
        "appleSpecificPropertyCount": apple_property_count,
        "warningCount": warning_count,
        "unparsedMeaningfulByteCount": len(remainder),
        "sourceFileSha256": source_file_sha256,
    }


def property_occurrence(
    row: dict[str, object],
) -> dict[str, object]:
    return {
        "propertyName": row.get("normalizedName"),
        "propertyOrdinal": row.get("order"),
        "group": row.get("group", ""),
        "parameters": row.get("parameters", []),
        "rawValue": row.get("rawValue", ""),
        "decodedValue": row.get("decodedValue", ""),
        "typeLabels": row.get("typeLabels", []),
        "appleCustomLabel": row.get("appleCustomLabel", ""),
        "label": row.get("userFacingLabel", ""),
        "warnings": row.get("warnings", []),
    }


def properties_named(
    card: dict[str, object],
    *names: str,
) -> list[dict[str, object]]:
    wanted = {name.upper() for name in names}
    return [
        row
        for row in card["properties"]
        if isinstance(row, dict)
        and row.get("normalizedName") in wanted
        and row.get("parseStatus") == "complete"
    ]


def first_decoded(
    card: dict[str, object],
    *names: str,
) -> str:
    for row in properties_named(card, *names):
        value = normalize_text(row.get("decodedValue"))
        if value:
            return value
    return ""


def communication_occurrence(
    row: dict[str, object],
    contact_id: str,
    kind: str,
) -> dict[str, object]:
    raw_value = str(row.get("decodedValue") or "")
    result = {
        **property_occurrence(row),
        "sourceContactRecordId": contact_id,
        "rawValue": raw_value,
    }
    if kind == "email":
        key = normalize_email(raw_value)
        result["normalizedComparisonKey"] = key
        result["normalizationRule"] = (
            "trim-unicode-nfc-lowercase-exact"
        )
    else:
        key = normalize_phone(raw_value)
        result["normalizedComparisonKey"] = key
        result["comparisonKeys"] = phone_comparison_keys(raw_value)
        result["normalizationRule"] = (
            "presentation-punctuation-removed-exact-digits-with-explicit-us-plus-one-equivalence"
        )
    return result


def project_vcard_contact(
    card: dict[str, object],
    raw_stream_path: Path,
    generated_at: str,
) -> dict[str, object]:
    contact_id = str(card["opaqueVCardId"])
    explicit_identifiers = [
        {
            "propertyName": row["normalizedName"],
            "propertyOrdinal": row["order"],
            "value": row["decodedValue"],
        }
        for row in properties_named(card, "UID", "X-ABUID")
        if normalize_text(row.get("decodedValue"))
    ]
    names = properties_named(card, "N")
    name_components = (
        split_vcard_value(str(names[0]["decodedValue"]), ";")
        if names
        else []
    )
    while len(name_components) < 5:
        name_components.append("")
    display_label = first_decoded(card, "FN")
    organization_value = first_decoded(card, "ORG")
    if not display_label:
        display_label = normalize_text(
            " ".join(
                part
                for part in (
                    name_components[3],
                    name_components[1],
                    name_components[2],
                    name_components[0],
                    name_components[4],
                )
                if part
            )
        ) or split_vcard_value(organization_value, ";")[0]

    phones = [
        communication_occurrence(row, contact_id, "phone")
        for row in properties_named(card, "TEL")
    ]
    emails = [
        communication_occurrence(row, contact_id, "email")
        for row in properties_named(card, "EMAIL")
    ]

    addresses = []
    for row in properties_named(card, "ADR"):
        parts = split_vcard_value(str(row["decodedValue"]), ";")
        while len(parts) < 7:
            parts.append("")
        addresses.append(
            {
                **property_occurrence(row),
                "poBox": parts[0],
                "extendedAddress": parts[1],
                "street": parts[2],
                "locality": parts[3],
                "region": parts[4],
                "postalCode": parts[5],
                "country": parts[6],
            }
        )

    organizations = []
    for row in properties_named(card, "ORG"):
        organizations.append(
            {
                **property_occurrence(row),
                "components": split_vcard_value(
                    str(row["decodedValue"]), ";"
                ),
            }
        )

    categories = [
        {
            **property_occurrence(row),
            "values": split_vcard_value(
                str(row["decodedValue"]), ","
            ),
        }
        for row in properties_named(card, "CATEGORIES")
    ]
    date_names = {
        "BDAY",
        "ANNIVERSARY",
        "X-ABDATE",
        "X-ANNIVERSARY",
    }
    dates = [
        property_occurrence(row)
        for row in card["properties"]
        if isinstance(row, dict)
        and (
            row.get("normalizedName") in date_names
            or (
                row.get("normalizedName", "").startswith("X-")
                and "DATE" in str(row.get("normalizedName"))
            )
        )
    ]
    social = [
        property_occurrence(row)
        for row in card["properties"]
        if isinstance(row, dict)
        and (
            row.get("normalizedName") == "X-SOCIALPROFILE"
            or "SOCIAL" in str(row.get("normalizedName", ""))
        )
    ]
    images = [
        {
            **dict(row["binaryReference"]),
            "sourceContactRecordId": contact_id,
            "sourcePropertyName": row["normalizedName"],
            "sourcePropertyOrdinal": row["order"],
        }
        for row in properties_named(card, "PHOTO")
        if isinstance(row.get("binaryReference"), dict)
    ]
    image_uris = [
        {
            **property_occurrence(row),
            "uriRetainedWithoutFetch": row[
                "uriValueRetainedWithoutFetch"
            ],
        }
        for row in properties_named(card, "PHOTO")
        if row.get("uriValueRetainedWithoutFetch")
    ]
    projected_names = {
        "formattedName": display_label,
        "familyName": name_components[0],
        "givenName": name_components[1],
        "additionalNames": name_components[2],
        "honorificPrefixes": name_components[3],
        "honorificSuffixes": name_components[4],
        "nicknameOccurrences": [
            property_occurrence(row)
            for row in properties_named(card, "NICKNAME")
        ],
        "phoneticOccurrences": [
            property_occurrence(row)
            for row in card["properties"]
            if isinstance(row, dict)
            and "PHONETIC" in str(row.get("normalizedName", ""))
        ],
    }
    projected_property_names = {
        "ADR",
        "ANNIVERSARY",
        "BDAY",
        "CATEGORIES",
        "EMAIL",
        "FN",
        "IMPP",
        "N",
        "NICKNAME",
        "NOTE",
        "ORG",
        "PHOTO",
        "RELATED",
        "REV",
        "ROLE",
        "TEL",
        "TITLE",
        "UID",
        "URL",
        "VERSION",
        "X-ABDATE",
        "X-ABLABEL",
        "X-ABUID",
        "X-ANNIVERSARY",
        "X-SOCIALPROFILE",
    }
    property_references = [
        {
            "propertyName": row.get("normalizedName"),
            "propertyOrdinal": row.get("order"),
            "group": row.get("group", ""),
            "projectionStatus": (
                "projected"
                if row.get("normalizedName") in projected_property_names
                or "PHONETIC" in str(row.get("normalizedName", ""))
                else "raw-only"
            ),
        }
        for row in card["properties"]
        if isinstance(row, dict)
    ]
    versions = properties_named(card, "VERSION")
    return {
        "schemaVersion": PARSER_SCHEMA_VERSION,
        "recordKind": "canonical-vcard-contact",
        "canonicalView": "vcard",
        "opaqueRecordId": contact_id,
        "displayLabel": display_label,
        "contactType": (
            "organization"
            if organization_value
            and not any(name_components)
            else "person-or-unspecified"
        ),
        "names": projected_names,
        "organizations": organizations,
        "titles": [
            property_occurrence(row)
            for row in properties_named(card, "TITLE")
        ],
        "roles": [
            property_occurrence(row)
            for row in properties_named(card, "ROLE")
        ],
        "phoneNumbers": phones,
        "emailAddresses": emails,
        "postalAddresses": addresses,
        "urlAddresses": [
            property_occurrence(row)
            for row in properties_named(card, "URL")
        ],
        "dates": dates,
        "notes": [
            property_occurrence(row)
            for row in properties_named(card, "NOTE")
        ],
        "categories": categories,
        "contactRelations": [
            property_occurrence(row)
            for row in properties_named(card, "RELATED")
        ],
        "instantMessageAddresses": [
            property_occurrence(row)
            for row in properties_named(card, "IMPP")
        ],
        "socialProfiles": social,
        "imageReferences": images,
        "imageUriReferences": image_uris,
        "revisionOccurrences": [
            property_occurrence(row)
            for row in properties_named(card, "REV")
        ],
        "explicitSourceIdentifiers": explicit_identifiers,
        "propertyOccurrenceReferences": property_references,
        "rawOnlyPropertyOccurrenceCount": sum(
            row["projectionStatus"] == "raw-only"
            for row in property_references
        ),
        "warnings": [
            warning
            for row in card["properties"]
            if isinstance(row, dict)
            for warning in row.get("warnings", [])
        ],
        "provenance": {
            "sourceKind": "staged-macos-vcard",
            "sourceFileSha256": card["sourceFileSha256"],
            "cardOrdinal": card["cardOrdinal"],
            "cardSha256": card["cardSha256"],
            "vcardVersion": (
                versions[0]["decodedValue"] if versions else ""
            ),
            "explicitSourceIdentifiers": explicit_identifiers,
            "rawPropertyReference": (
                f"{repository_display_path(raw_stream_path)}"
                f"#{card['opaqueVCardId']}"
            ),
            "privateVCardReference": card[
                "repositoryRelativePrivateVCardPath"
            ],
            "extractionMethod": "standard-library-vcard-parser",
            "parserSchemaVersion": PARSER_SCHEMA_VERSION,
            "extractedAt": generated_at,
        },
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
    contacts: list[dict[str, object]],
    generated_at: str,
    source_file_sha256: str,
) -> dict[str, object]:
    entries: dict[str, dict[str, object]] = {}
    for record in contacts:
        contact_id = str(record["opaqueRecordId"])
        candidate = {
            "canonicalContactId": contact_id,
            "unifiedContactId": contact_id,
            "displayLabel": record.get("displayLabel", ""),
            "allEmailAddresses": record.get("emailAddresses", []),
            "allPhoneNumbers": record.get("phoneNumbers", []),
            "sourceProvenance": {
                "sourceKind": "staged-macos-vcard",
                "sourceFileSha256": source_file_sha256,
                "cardOrdinal": record["provenance"]["cardOrdinal"],
                "cardSha256": record["provenance"]["cardSha256"],
            },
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
                    "sourceKind": "staged-macos-vcard",
                    "unifiedCandidates": [],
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
            key=lambda row: str(row["canonicalContactId"])
        )
        entry["matchingUnifiedContactCount"] = len(candidates)
        entry["matchingCanonicalContactCount"] = len(candidates)
        entry["matchingOccurrenceCount"] = sum(
            len(candidate["matchingOccurrences"])
            for candidate in candidates
        )
        entry["uniqueUnifiedContact"] = len(candidates) == 1
        entry["uniqueCanonicalContact"] = len(candidates) == 1
        entry["ambiguityReasons"] = (
            ["exact-value-occurs-in-multiple-canonical-vcard-contacts"]
            if len(candidates) > 1
            else []
        )
    return {
        "version": 2,
        "privacy": "PRIVATE — ignored macOS Contact handle index",
        "generatedAt": generated_at,
        "source": {
            "sourceKind": "staged-macos-vcard",
            "sourceFileSha256": source_file_sha256,
            "extractionMethod": "standard-library-vcard-parser",
            "parserSchemaVersion": PARSER_SCHEMA_VERSION,
        },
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
        "governance": dict(GOVERNANCE),
    }


def extraction_summary(
    contacts: list[dict[str, object]],
    vcard_summary: dict[str, object],
    preservation: dict[str, object],
    index: dict[str, object],
    framework_enrichment: dict[str, object],
    generated_at: str,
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
            for record in contacts
            if isinstance(record.get(field, []), list)
        )
        for field in repeated_fields
    }
    contacts_with = {
        "phones": sum(bool(row.get("phoneNumbers")) for row in contacts),
        "emails": sum(bool(row.get("emailAddresses")) for row in contacts),
        "notes": sum(bool(row.get("notes")) for row in contacts),
        "images": sum(bool(row.get("imageReferences")) for row in contacts),
        "addresses": sum(
            bool(row.get("postalAddresses")) for row in contacts
        ),
        "dates": sum(
            bool(row.get("dates"))
            for row in contacts
        ),
        "relations": sum(
            bool(row.get("contactRelations")) for row in contacts
        ),
        "organizations": sum(
            bool(row.get("organizations")) for row in contacts
        ),
        "socialProfiles": sum(
            bool(row.get("socialProfiles")) for row in contacts
        ),
        "instantMessageAddresses": sum(
            bool(row.get("instantMessageAddresses")) for row in contacts
        ),
        "urls": sum(bool(row.get("urlAddresses")) for row in contacts),
    }
    entries = index["entries"]
    phone_entries = [
        row for row in entries.values() if row["kind"] == "phone"
    ]
    email_entries = [
        row for row in entries.values() if row["kind"] == "email"
    ]
    all_entries = [*phone_entries, *email_entries]
    return {
        "canonicalSemanticSource": "staged-macos-vcard",
        "extractionMethod": "standard-library-vcard-parser",
        "parserSchemaVersion": PARSER_SCHEMA_VERSION,
        "extractionTimestamp": generated_at,
        "canonicalContactCount": len(contacts),
        "contactsWith": contacts_with,
        "occurrenceCounts": occurrence_counts,
        "uniqueNormalizedPhoneKeyCount": len(phone_entries),
        "uniqueNormalizedEmailKeyCount": len(email_entries),
        "duplicateNormalizedIdentifierKeyCount": sum(
            int(row["matchingOccurrenceCount"]) > 1
            for row in all_entries
        ),
        "ambiguousNormalizedPhoneKeyCount": sum(
            int(row["matchingCanonicalContactCount"]) > 1
            for row in phone_entries
        ),
        "ambiguousNormalizedEmailKeyCount": sum(
            int(row["matchingCanonicalContactCount"]) > 1
            for row in email_entries
        ),
        "stagedVCard": vcard_summary,
        "preservationInputs": preservation,
        "warningCount": int(vcard_summary["warningCount"])
        + sum(len(row.get("warnings", [])) for row in contacts),
        "frameworkEnrichment": framework_enrichment,
        "handleIndexReady": len(contacts)
        == int(vcard_summary["cardCount"]),
        "governance": dict(GOVERNANCE),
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
        "> PRIVATE — ignored local VCF-first Contacts extraction. Exact values identify Contact cards structurally; they do not establish relationship meaning or historical ownership.",
        "",
        "## Useful result",
        "",
        "- Canonical semantic source: staged all-contacts VCF",
        f"- Extraction time: {summary['extractionTimestamp']}",
        f"- vCard cards parsed: {summary['stagedVCard']['cardCount']}",
        f"- Canonical contacts produced: {summary['canonicalContactCount']}",
        f"- Handle index ready: {str(summary['handleIndexReady']).lower()}",
        f"- Optional Contacts.framework enrichment: {summary['frameworkEnrichment']['status']}",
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
            "### Exact identifier coverage",
            "",
            f"- Unique normalized phone keys: {summary['uniqueNormalizedPhoneKeyCount']}",
            f"- Unique normalized email keys: {summary['uniqueNormalizedEmailKeyCount']}",
            f"- Duplicate normalized identifier keys: {summary['duplicateNormalizedIdentifierKeyCount']}",
            f"- Phone keys shared by multiple contacts: {summary['ambiguousNormalizedPhoneKeyCount']}",
            f"- Email keys shared by multiple contacts: {summary['ambiguousNormalizedEmailKeyCount']}",
            "",
            "## Lossless vCard layer",
            "",
            f"- Versions: {json.dumps(summary['stagedVCard']['versionCounts'], sort_keys=True)}",
            f"- Property occurrences: {summary['stagedVCard']['propertyOccurrenceCount']}",
            f"- Unknown property occurrences: {summary['stagedVCard']['unknownPropertyCount']}",
            f"- Apple-specific property occurrences: {summary['stagedVCard']['appleSpecificPropertyCount']}",
            f"- Embedded images preserved: {summary['stagedVCard']['embeddedImageCount']}",
            f"- URI images retained without fetching: {summary['stagedVCard']['uriImageCount']}",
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
            "## Governance",
            "",
            "- The staged VCF is canonical for this pass.",
            "- The Contacts archive and raw AddressBook are preservation-only.",
            "- Contacts.framework is optional enrichment.",
            "- Exact unique normalized phone/email equality may map one handle automatically; collisions require human review.",
            "- Manual decisions take precedence. No fuzzy, suffix-only, name, or frequency matching is allowed.",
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
    command = [
        "xcrun",
        "swift",
        "-module-cache-path",
        str(cache),
        str(SWIFT_HELPER),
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
    framework_output: Path = DEFAULT_FRAMEWORK_OUTPUT,
    framework_enrichment: bool = False,
    framework_export_path: Path | None = None,
    now: datetime | None = None,
) -> dict[str, object]:
    generated_at = iso_timestamp(now)
    inputs = discover_inputs(source_root)
    preservation = inventory_preservation_inputs(inputs)
    temporary_vcards = prepare_asset_directory(vcard_assets)
    temporary_images = prepare_asset_directory(image_assets)
    try:
        raw_vcard_rows, vcard_summary = parse_staged_vcards(
            inputs["aggregateVCard"],
            temporary_vcards,
            temporary_images,
        )
        contacts = [
            project_vcard_contact(
                card,
                raw_vcard_output,
                generated_at,
            )
            for card in raw_vcard_rows
        ]
        if len(contacts) != int(vcard_summary["cardCount"]):
            raise RuntimeError(
                "Canonical vCard contact count did not reconcile."
            )
        index = build_handle_index(
            contacts,
            generated_at,
            str(vcard_summary["sourceFileSha256"]),
        )

        enrichment_requested = (
            framework_enrichment or framework_export_path is not None
        )
        framework_state: dict[str, object] = {
            "requested": enrichment_requested,
            "status": "not-requested",
            "canonicalOutputsDependOnEnrichment": False,
            "previousSuccessfulOutputPreserved": False,
        }
        framework_records: list[dict[str, object]] = []
        if enrichment_requested:
            framework_state["status"] = "failed"
            with tempfile.TemporaryDirectory(
                prefix="macos-contacts-framework-enrichment-"
            ) as framework_directory_name:
                framework_directory = Path(framework_directory_name)
                try:
                    if framework_export_path is None:
                        result = run_swift_export(
                            framework_directory,
                            True,
                        )
                        framework_path = (
                            framework_directory
                            / "framework-export.json"
                        )
                    else:
                        fixture_assets = framework_export_path.parent
                        for directory_name in ("vcards", "images"):
                            source = fixture_assets / directory_name
                            destination = (
                                framework_directory / directory_name
                            )
                            if source.is_dir():
                                shutil.copytree(source, destination)
                        shutil.copyfile(
                            framework_export_path,
                            framework_directory
                            / "framework-export.json",
                        )
                        framework_path = (
                            framework_directory
                            / "framework-export.json"
                        )
                        result = subprocess.CompletedProcess(
                            [], 0, "", ""
                        )
                    if not framework_path.is_file():
                        raise RuntimeError(
                            "Contacts framework helper produced no export."
                        )
                    framework = load_framework_export(framework_path)
                    authorization = str(
                        framework.get(
                            "authorizationState", "unknown"
                        )
                    )
                    framework_state["authorizationState"] = authorization
                    if authorization != "authorized":
                        framework_state["status"] = (
                            authorization
                            if authorization
                            in {"denied", "restricted", "not-determined"}
                            else "failed"
                        )
                    elif result.returncode != 0:
                        framework_state["status"] = "failed"
                    else:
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
                        framework_records = [
                            *(
                                {
                                    **row,
                                    "recordKind":
                                        "framework-enrichment-unified",
                                }
                                for row in unified
                            ),
                            *(
                                {
                                    **row,
                                    "recordKind":
                                        "framework-enrichment-raw",
                                }
                                for row in raw
                            ),
                        ]
                        framework_state.update(
                            {
                                "status": "authorized-and-completed",
                                "extractionTimestamp": framework.get(
                                    "extractionTimestamp"
                                ),
                                "unifiedContactCount": len(unified),
                                "rawContactCount": len(raw),
                                "containerCount": len(
                                    framework["containers"]
                                ),
                                "groupCount": len(
                                    framework["groups"]
                                ),
                                "linkageToCanonicalVCard": (
                                    "unresolved-unless-explicit-shared-identifiers-are-present"
                                ),
                            }
                        )
                except RuntimeError as error:
                    framework_state["status"] = (
                        "unavailable"
                        if "unavailable" in str(error).lower()
                        else "failed"
                    )
                    framework_state["failureClass"] = type(error).__name__
                except (
                    OSError,
                    ValueError,
                    subprocess.SubprocessError,
                ) as error:
                    framework_state["status"] = "failed"
                    framework_state["failureClass"] = type(error).__name__
            if (
                framework_state["status"]
                != "authorized-and-completed"
                and framework_output.is_file()
            ):
                framework_state[
                    "previousSuccessfulOutputPreserved"
                ] = True

        summary = extraction_summary(
            contacts,
            vcard_summary,
            preservation,
            index,
            framework_state,
            generated_at,
        )
        index["summary"] = {
            "canonicalContactCount": len(contacts),
            "handleIndexEntryCount": len(index["entries"]),
            "uniqueNormalizedPhoneKeyCount":
                summary["uniqueNormalizedPhoneKeyCount"],
            "uniqueNormalizedEmailKeyCount":
                summary["uniqueNormalizedEmailKeyCount"],
            "ambiguousNormalizedPhoneKeyCount":
                summary["ambiguousNormalizedPhoneKeyCount"],
            "ambiguousNormalizedEmailKeyCount":
                summary["ambiguousNormalizedEmailKeyCount"],
            "ready": summary["handleIndexReady"],
        }
        paths = {
            "canonical contact stream": contacts_output,
            "raw vCard property stream": raw_vcard_output,
            "handle index": index_output,
            "extraction state": state_output,
            "vCard assets": vcard_assets,
            "image assets": image_assets,
        }
        if framework_state["status"] == "authorized-and-completed":
            paths["framework enrichment stream"] = framework_output

        publish_asset_directory(temporary_vcards, vcard_assets)
        publish_asset_directory(temporary_images, image_assets)
        atomic_write_gzip_ndjson(contacts_output, contacts)
        atomic_write_gzip_ndjson(raw_vcard_output, raw_vcard_rows)
        atomic_write_json(index_output, index)
        if framework_state["status"] == "authorized-and-completed":
            atomic_write_gzip_ndjson(
                framework_output,
                framework_records,
            )
        output_hashes = {
            "canonicalContactStreamSha256": sha256_file(
                contacts_output
            ),
            "rawVCardPropertyStreamSha256": sha256_file(
                raw_vcard_output
            ),
            "handleIndexSha256": sha256_file(index_output),
        }
        state = {
            "version": 2,
            "privacy": "PRIVATE — ignored macOS Contacts extraction state",
            "generatedAt": generated_at,
            "canonicalSource": {
                "sourceKind": "staged-macos-vcard",
                "sha256": vcard_summary["sourceFileSha256"],
                "cardCount": vcard_summary["cardCount"],
                "extractionMethod": "standard-library-vcard-parser",
                "parserSchemaVersion": PARSER_SCHEMA_VERSION,
            },
            "frameworkEnrichment": framework_state,
            "governance": dict(GOVERNANCE),
            "summary": summary,
            "outputs": {
                label: repository_display_path(path)
                for label, path in paths.items()
            },
            "outputHashes": output_hashes,
        }
        atomic_write_json(state_output, state)
        atomic_write_text(
            summary_output,
            render_summary(summary, paths),
        )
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
        or value.get("version") != 2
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
        "canonicalSemanticSource":
            summary["canonicalSemanticSource"],
        "sourceFileSha256":
            summary["stagedVCard"]["sourceFileSha256"],
        "stagedVCardCount": summary["stagedVCard"]["cardCount"],
        "canonicalContactCount": summary["canonicalContactCount"],
        "contactsWith": summary["contactsWith"],
        "occurrenceCounts": summary["occurrenceCounts"],
        "uniqueNormalizedPhoneKeyCount":
            summary["uniqueNormalizedPhoneKeyCount"],
        "uniqueNormalizedEmailKeyCount":
            summary["uniqueNormalizedEmailKeyCount"],
        "duplicateNormalizedIdentifierKeyCount":
            summary["duplicateNormalizedIdentifierKeyCount"],
        "ambiguousNormalizedPhoneKeyCount":
            summary["ambiguousNormalizedPhoneKeyCount"],
        "ambiguousNormalizedEmailKeyCount":
            summary["ambiguousNormalizedEmailKeyCount"],
        "rawPropertyOccurrenceCount":
            summary["stagedVCard"]["propertyOccurrenceCount"],
        "unknownPropertyCount":
            summary["stagedVCard"]["unknownPropertyCount"],
        "appleSpecificPropertyCount":
            summary["stagedVCard"]["appleSpecificPropertyCount"],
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
        "preservationViewsDoubleCounted": False,
        "frameworkEnrichmentStatus":
            summary["frameworkEnrichment"]["status"],
        "handleIndexReady": summary["handleIndexReady"],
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
        "--framework-output",
        type=Path,
        default=DEFAULT_FRAMEWORK_OUTPUT,
    )
    parser.add_argument(
        "--framework-enrichment",
        action="store_true",
        help=(
            "Explicitly request optional Contacts.framework enrichment; "
            "the default VCF-first extraction never invokes it."
        ),
    )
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
            framework_output=options.framework_output,
            framework_enrichment=options.framework_enrichment,
            framework_export_path=options.framework_export,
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
