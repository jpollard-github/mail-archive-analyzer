#!/usr/bin/env python3
"""Privately review iMessage handles using aggregate structural evidence only."""

from __future__ import annotations

import argparse
import gzip
import json
import os
import re
import secrets
import shutil
import sqlite3
import sys
import tempfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable

from imessage_inventory import (
    SourceSnapshotChangedError,
    apple_timestamp_to_iso,
    atomic_write_json,
    atomic_write_text,
    copy_sqlite_snapshot,
    detect_apple_timestamp_unit,
    open_database_readonly,
    repository_display_path,
    source_snapshot_integrity,
    source_snapshot_state,
    table_columns,
    table_names,
)
from imessage_identity_normalization import (
    normalize_email,
    normalize_handle,
    normalize_phone,
    normalize_text,
    phone_comparison_keys,
)

DEFAULT_DATABASE_PATH = Path("private-data/imessage/Messages/chat.db")
DEFAULT_INVENTORY_PATH = Path("working/context/imessage-inventory.json")
DEFAULT_MATCHES_PATH = Path(
    "working/context/imessage-contact-matches.json"
)
DEFAULT_DECISIONS_PATH = Path(
    "private-data/imessage/handle-person-map.json"
)
DEFAULT_SUMMARY_PATH = Path(
    "working/context/imessage-handle-review-summary.md"
)
SERVICE_CAUTION_WORDS = {
    "business",
    "company",
    "family",
    "group",
    "household",
    "organization",
    "role",
    "service",
    "shared",
    "team",
}
STATUSES = {
    "mapped",
    "service-or-organization",
    "group-or-shared",
    "unknown",
    "deferred",
}

InputFunction = Callable[[str], str]
OutputFunction = Callable[[str], None]


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_timestamp(now: datetime | None = None) -> str:
    value = now or utc_now()
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def filename_timestamp(now: datetime | None = None) -> str:
    value = now or utc_now()
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def opaque_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(8)}"


def quote_identifier(value: str) -> str:
    return f'"{value.replace(chr(34), chr(34) * 2)}"'


def require_review_schema(
    schemas: dict[str, dict[str, str]],
) -> None:
    required = {
        "handle": {"id"},
        "message": {"handle_id"},
        "chat_handle_join": {"chat_id", "handle_id"},
        "chat_message_join": {"chat_id", "message_id"},
    }
    for table, columns in required.items():
        actual = schemas.get(table)
        if actual is None or not columns.issubset(actual):
            raise RuntimeError(
                f"Required Messages review schema is missing: {table}"
            )


def query_handle_evidence(
    connection: sqlite3.Connection,
) -> list[dict[str, object]]:
    schemas = {
        name: table_columns(connection, name)
        for name in table_names(connection)
    }
    require_review_schema(schemas)
    message_columns = schemas["message"]
    handle_columns = schemas["handle"]

    services: dict[str, set[str]] = defaultdict(set)
    service_expression = (
        '"service"' if "service" in handle_columns else "NULL"
    )
    for row in connection.execute(
        f'SELECT "id" AS handle_value, '
        f"{service_expression} AS service_value "
        'FROM "handle" WHERE "id" IS NOT NULL AND TRIM("id") <> \'\''
    ):
        raw = normalize_text(row["handle_value"])
        service = normalize_text(row["service_value"]) or "unknown"
        services[raw].add(service)

    direct: dict[str, dict[str, int]] = defaultdict(
        lambda: {"rows": 0, "sent": 0, "received": 0, "unknown": 0}
    )
    direction_expression = (
        'm."is_from_me"' if "is_from_me" in message_columns else "NULL"
    )
    for row in connection.execute(
        'SELECT h."id" AS handle_value, '
        f"{direction_expression} AS direction_value, "
        "COUNT(*) AS row_count "
        'FROM "message" AS m JOIN "handle" AS h '
        'ON h.ROWID = m."handle_id" '
        'WHERE h."id" IS NOT NULL AND TRIM(h."id") <> \'\' '
        'GROUP BY h."id", direction_value'
    ):
        raw = normalize_text(row["handle_value"])
        count = int(row["row_count"])
        direct[raw]["rows"] += count
        if row["direction_value"] == 1:
            direct[raw]["sent"] += count
        elif row["direction_value"] == 0:
            direct[raw]["received"] += count
        else:
            direct[raw]["unknown"] += count

    chat_counts: dict[str, dict[str, int]] = defaultdict(
        lambda: {
            "rows": 0,
            "oneToOne": 0,
            "group": 0,
            "chats": 0,
        }
    )
    chat_sql = """
        WITH raw_chats AS (
          SELECT DISTINCT h."id" AS handle_value, chj."chat_id" AS chat_id
          FROM "handle" AS h
          JOIN "chat_handle_join" AS chj ON chj."handle_id" = h.ROWID
          WHERE h."id" IS NOT NULL AND TRIM(h."id") <> ''
        ),
        chat_sizes AS (
          SELECT "chat_id", COUNT(DISTINCT "handle_id") AS participant_count
          FROM "chat_handle_join"
          GROUP BY "chat_id"
        )
        SELECT rc.handle_value,
               COUNT(cmj."message_id") AS linked_rows,
               SUM(CASE WHEN cmj."message_id" IS NOT NULL
                             AND cs.participant_count = 1
                        THEN 1 ELSE 0 END)
                 AS one_to_one_rows,
               SUM(CASE WHEN cmj."message_id" IS NOT NULL
                             AND cs.participant_count > 1
                        THEN 1 ELSE 0 END)
                 AS group_rows,
               COUNT(DISTINCT rc.chat_id) AS chat_count
        FROM raw_chats AS rc
        JOIN chat_sizes AS cs ON cs."chat_id" = rc.chat_id
        LEFT JOIN "chat_message_join" AS cmj
          ON cmj."chat_id" = rc.chat_id
        GROUP BY rc.handle_value
    """
    for row in connection.execute(chat_sql):
        raw = normalize_text(row["handle_value"])
        chat_counts[raw] = {
            "rows": int(row["linked_rows"] or 0),
            "oneToOne": int(row["one_to_one_rows"] or 0),
            "group": int(row["group_rows"] or 0),
            "chats": int(row["chat_count"] or 0),
        }

    divisor = 1
    if "date" in message_columns:
        maximum = connection.execute(
            'SELECT MAX(ABS("date")) FROM "message" '
            'WHERE "date" IS NOT NULL'
        ).fetchone()[0]
        if maximum is not None:
            _unit, divisor = detect_apple_timestamp_unit(int(maximum))

    observed: dict[str, dict[str, object]] = defaultdict(
        lambda: {"first": None, "last": None, "years": Counter()}
    )
    if "date" in message_columns:
        observation_sql = """
            WITH observations AS (
              SELECT h."id" AS handle_value, m.ROWID AS message_id,
                     m."date" AS message_date
              FROM "handle" AS h
              JOIN "message" AS m ON m."handle_id" = h.ROWID
              WHERE h."id" IS NOT NULL AND TRIM(h."id") <> ''
              UNION
              SELECT h."id" AS handle_value, m.ROWID AS message_id,
                     m."date" AS message_date
              FROM "handle" AS h
              JOIN "chat_handle_join" AS chj ON chj."handle_id" = h.ROWID
              JOIN "chat_message_join" AS cmj
                ON cmj."chat_id" = chj."chat_id"
              JOIN "message" AS m ON m.ROWID = cmj."message_id"
              WHERE h."id" IS NOT NULL AND TRIM(h."id") <> ''
            )
            SELECT handle_value, message_id, message_date
            FROM observations
        """
        for row in connection.execute(observation_sql):
            value = row["message_date"]
            if value is None or float(value) <= 0:
                continue
            converted = apple_timestamp_to_iso(value, divisor)
            if converted is None:
                continue
            raw = normalize_text(row["handle_value"])
            record = observed[raw]
            first = record["first"]
            last = record["last"]
            record["first"] = (
                converted if first is None or converted < first else first
            )
            record["last"] = (
                converted if last is None or converted > last else last
            )
            years = record["years"]
            assert isinstance(years, Counter)
            years[converted[:4]] += 1

    evidence = []
    for raw in sorted(services, key=lambda value: value.casefold()):
        kind, normalized_key = normalize_handle(raw)
        direct_row = direct[raw]
        chat_row = chat_counts[raw]
        observed_row = observed[raw]
        years = observed_row["years"]
        assert isinstance(years, Counter)
        evidence.append(
            {
                "rawHandle": raw,
                "normalizedHandleKey": normalized_key,
                "handleKind": kind,
                "services": sorted(services[raw]),
                "directMessageRows": direct_row["rows"],
                "directSentRows": direct_row["sent"],
                "directReceivedRows": direct_row["received"],
                "directUnknownRows": direct_row["unknown"],
                "chatLinkedMessageRows": chat_row["rows"],
                "oneToOneChatMessageRows": chat_row["oneToOne"],
                "groupChatMessageRows": chat_row["group"],
                "associatedChatCount": chat_row["chats"],
                "firstObservedDate": observed_row["first"],
                "lastObservedDate": observed_row["last"],
                "yearlyDistribution": dict(sorted(years.items())),
            }
        )
    return evidence


def read_snapshot(
    database: Path,
) -> tuple[list[dict[str, object]], dict[str, object]]:
    before = source_snapshot_state(database)
    with tempfile.TemporaryDirectory(
        prefix="imessage-handle-review-"
    ) as directory:
        staged = copy_sqlite_snapshot(database, Path(directory))
        connection = open_database_readonly(staged)
        try:
            evidence = query_handle_evidence(connection)
        finally:
            connection.close()
    after = source_snapshot_state(database)
    integrity = source_snapshot_integrity(before, after)
    if not integrity["matches"]:
        raise SourceSnapshotChangedError(
            "source Messages snapshot changed during handle review; "
            "existing decisions and summary were not replaced."
        )
    return evidence, integrity


def load_optional_json(path: Path, label: str) -> object | None:
    if not path.is_file():
        return None
    try:
        with path.open("r", encoding="utf-8") as source:
            return json.load(source)
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(f"Malformed private {label} input.") from error


def load_human_context_people(path: Path) -> list[dict[str, object]]:
    value = load_optional_json(path, "human-context")
    if value is None:
        return []
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Malformed private human-context input.")
    people = value.get("people")
    if not isinstance(people, list):
        raise ValueError("Malformed private human-context input.")
    result = []
    for row in people:
        if not isinstance(row, dict):
            raise ValueError("Malformed private human-context input.")
        person_id = normalize_text(row.get("id"))
        display_name = normalize_text(row.get("name"))
        addresses = row.get("knownEmailAddresses", [])
        if not person_id or not display_name or not isinstance(addresses, list):
            raise ValueError("Malformed private human-context input.")
        result.append(
            {
                "personId": person_id,
                "displayName": display_name,
                "addressKeys": sorted(
                    {
                        address
                        for raw in addresses
                        if (address := normalize_email(raw)) is not None
                    }
                ),
                "personOrigin": "human-context",
                "addressSource": "user-supplied context",
            }
        )
    return result


def load_explicit_people(path: Path) -> list[dict[str, object]]:
    value = load_optional_json(path, "person/email map")
    if value is None:
        return []
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Malformed private person/email map.")
    people = value.get("people")
    if not isinstance(people, list):
        raise ValueError("Malformed private person/email map.")
    result = []
    for row in people:
        if not isinstance(row, dict):
            raise ValueError("Malformed private person/email map.")
        person_id = normalize_text(row.get("personId"))
        display_name = normalize_text(row.get("displayName"))
        addresses = row.get("addressKeys", [])
        if not person_id or not display_name or not isinstance(addresses, list):
            raise ValueError("Malformed private person/email map.")
        normalized = [normalize_email(raw) for raw in addresses]
        if any(address is None for address in normalized):
            raise ValueError("Malformed private person/email map.")
        result.append(
            {
                "personId": person_id,
                "displayName": display_name,
                "addressKeys": sorted(set(normalized)),
                "personOrigin": "explicit-person-email-map",
                "addressSource": "explicit private person/email map",
            }
        )
    return result


def contact_cautions(
    display_name: str,
    organization: str,
    title: str,
    groups: list[str],
    phone_rows: list[dict[str, object]],
    email_rows: list[dict[str, object]],
) -> list[str]:
    cautions = []
    if len(phone_rows) > 1:
        cautions.append("multiple-phone-values")
    if len(email_rows) > 1:
        cautions.append("multiple-email-values")
    flag_text = " ".join(
        [
            display_name,
            organization,
            title,
            *groups,
            *[
                normalize_text(row.get("type") or row.get("label"))
                for row in [*phone_rows, *email_rows]
            ],
        ]
    ).casefold()
    for word in sorted(SERVICE_CAUTION_WORDS):
        if re.search(rf"\b{re.escape(word)}\b", flag_text):
            cautions.append(f"{word}-indicator")
    return cautions


def load_contact_records(
    paths: dict[str, Path],
) -> tuple[list[dict[str, object]], dict[str, bool]]:
    records = []
    availability = {}
    for source, path in paths.items():
        availability[source] = path.is_file()
        if not path.is_file():
            continue
        try:
            with gzip.open(path, "rt", encoding="utf-8") as stream:
                for line in stream:
                    if not line.strip():
                        continue
                    row = json.loads(line)
                    if not isinstance(row, dict):
                        raise ValueError
                    record_id = normalize_text(
                        row.get("stableSourceIdentity")
                    )
                    display_name = normalize_text(row.get("displayName"))
                    email_rows = row.get("emailAddresses", [])
                    phone_rows = row.get("phoneNumbers", [])
                    organization = normalize_text(row.get("organization"))
                    title = normalize_text(row.get("title"))
                    groups_value = row.get("groupsOrCategories", [])
                    if (
                        not record_id
                        or not isinstance(email_rows, list)
                        or not isinstance(phone_rows, list)
                        or not isinstance(groups_value, list)
                    ):
                        raise ValueError
                    emails = sorted(
                        {
                            address
                            for item in email_rows
                            if isinstance(item, dict)
                            and (
                                address := normalize_email(
                                    item.get("address")
                                )
                            )
                            is not None
                        }
                    )
                    phones = []
                    for item in phone_rows:
                        if not isinstance(item, dict):
                            continue
                        keys = phone_comparison_keys(item.get("value"))
                        if keys:
                            phones.append(
                                {
                                    "keys": keys,
                                    "type": normalize_text(
                                        item.get("type")
                                        or item.get("sourceField")
                                    ),
                                    "label": normalize_text(item.get("label")),
                                }
                            )
                    if not phones or not emails:
                        continue
                    groups = [
                        normalize_text(value)
                        for value in groups_value
                        if normalize_text(value)
                    ]
                    cautions = contact_cautions(
                        display_name,
                        organization,
                        title,
                        groups,
                        phone_rows,
                        email_rows,
                    )
                    records.append(
                        {
                            "source": source,
                            "recordId": record_id,
                            "displayName": display_name,
                            "emailAddressKeys": emails,
                            "phones": phones,
                            "cautions": cautions,
                        }
                    )
        except (OSError, EOFError, gzip.BadGzipFile, json.JSONDecodeError, ValueError) as error:
            raise ValueError(
                f"Malformed private {source} Contact stream."
            ) from error
    return records, availability


def build_contact_index(
    records: list[dict[str, object]],
) -> dict[str, list[dict[str, object]]]:
    index: dict[str, list[dict[str, object]]] = defaultdict(list)
    phone_records: dict[str, set[tuple[str, str]]] = defaultdict(set)
    phone_names: dict[str, set[str]] = defaultdict(set)
    for record in records:
        seen_keys = set()
        for phone in record["phones"]:
            assert isinstance(phone, dict)
            for key in phone["keys"]:
                seen_keys.add(key)
        for key in seen_keys:
            phone_records[key].add((record["source"], record["recordId"]))
            name = normalize_text(record["displayName"]).casefold()
            if name:
                phone_names[key].add(name)
    for record in records:
        match_kinds: dict[str, set[str]] = defaultdict(set)
        for phone in record["phones"]:
            assert isinstance(phone, dict)
            for key, match_kind in phone["keys"].items():
                match_kinds[key].add(match_kind)
        for key, kinds in match_kinds.items():
            cautions = list(record["cautions"])
            if len(phone_records[key]) > 1:
                cautions.append("phone-appears-in-multiple-contact-records")
            if len(phone_names[key]) > 1:
                cautions.append("contradictory-contact-display-names")
            index[key].append(
                {
                    "source": record["source"],
                    "recordId": record["recordId"],
                    "displayName": record["displayName"],
                    "emailAddressKeys": record["emailAddressKeys"],
                    "phoneMatchKinds": sorted(kinds),
                    "evidenceKind": "same Contact record suggestion",
                    "cautions": sorted(set(cautions)),
                }
            )
    for suggestions in index.values():
        suggestions.sort(
            key=lambda row: (
                str(row["source"]),
                str(row["recordId"]),
            )
        )
    return index


def new_review(
    integrity: dict[str, object],
    now: datetime | None = None,
) -> dict[str, object]:
    timestamp = iso_timestamp(now)
    return {
        "version": 1,
        "privacy": "PRIVATE — ignored local iMessage handle decisions",
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "sourceSnapshotIntegrity": integrity,
        "localPeople": [],
        "decisions": [],
    }


def validate_review(value: object) -> dict[str, object]:
    if not isinstance(value, dict) or value.get("version") != 1:
        raise ValueError("Malformed private iMessage handle decision file.")
    local_people = value.get("localPeople")
    decisions = value.get("decisions")
    if not isinstance(local_people, list) or not isinstance(decisions, list):
        raise ValueError("Malformed private iMessage handle decision file.")
    person_ids = set()
    for person in local_people:
        if not isinstance(person, dict):
            raise ValueError("Malformed private iMessage handle decision file.")
        person_id = normalize_text(person.get("personId"))
        label = normalize_text(person.get("displayName"))
        addresses = person.get("confirmedEmailAddressKeys", [])
        if (
            not person_id
            or person_id in person_ids
            or not label
            or not isinstance(addresses, list)
            or any(normalize_email(item) is None for item in addresses)
        ):
            raise ValueError("Malformed private iMessage handle decision file.")
        person_ids.add(person_id)
    handles = set()
    decision_ids = set()
    for decision in decisions:
        if not isinstance(decision, dict):
            raise ValueError("Malformed private iMessage handle decision file.")
        decision_id = normalize_text(decision.get("decisionId"))
        raw = normalize_text(decision.get("rawHandle"))
        status = decision.get("status")
        if (
            not decision_id
            or decision_id in decision_ids
            or not raw
            or raw in handles
            or status not in STATUSES
        ):
            raise ValueError("Malformed private iMessage handle decision file.")
        decision_ids.add(decision_id)
        handles.add(raw)
    return value


def load_review(
    path: Path,
    integrity: dict[str, object],
) -> tuple[dict[str, object], bool]:
    value = load_optional_json(path, "iMessage handle decision")
    if value is None:
        return new_review(integrity), False
    return validate_review(value), True


def create_timestamped_backup(
    path: Path,
    now: datetime | None = None,
) -> Path:
    stamp = filename_timestamp(now)
    candidate = path.with_name(
        f"{path.stem}.backup-{stamp}{path.suffix}"
    )
    counter = 2
    while candidate.exists():
        candidate = path.with_name(
            f"{path.stem}.backup-{stamp}-{counter}{path.suffix}"
        )
        counter += 1
    shutil.copy2(path, candidate)
    os.chmod(candidate, 0o600)
    return candidate


def local_people_from_review(
    review: dict[str, object],
) -> list[dict[str, object]]:
    result = []
    for row in review["localPeople"]:
        result.append(
            {
                "personId": row["personId"],
                "displayName": row["displayName"],
                "addressKeys": list(
                    row.get("confirmedEmailAddressKeys", [])
                ),
                "personOrigin": "mapping-local-person",
                "addressSource": "existing handle-review decision",
            }
        )
    return result


def merge_people_with_decisions(
    people: list[dict[str, object]],
    review: dict[str, object],
) -> list[dict[str, object]]:
    merged: dict[tuple[str, str], dict[str, object]] = {}
    for person in people:
        key = (
            str(person["personOrigin"]),
            str(person["personId"]),
        )
        current = merged.setdefault(
            key,
            {**person, "addressKeys": []},
        )
        current["addressKeys"] = sorted(
            {
                *current["addressKeys"],
                *person.get("addressKeys", []),
            }
        )
    for decision in review["decisions"]:
        if decision["status"] != "mapped":
            continue
        key = (
            str(decision["personOrigin"]),
            str(decision["personId"]),
        )
        current = merged.setdefault(
            key,
            {
                "personId": decision["personId"],
                "displayName": decision["personDisplayLabel"],
                "addressKeys": [],
                "personOrigin": decision["personOrigin"],
                "addressSource": "existing handle-review decision",
            },
        )
        current["addressKeys"] = sorted(
            {
                *current["addressKeys"],
                *decision.get("confirmedEmailAddressKeys", []),
            }
        )
    return sorted(
        merged.values(),
        key=lambda row: (
            str(row["displayName"]).casefold(),
            str(row["personOrigin"]),
            str(row["personId"]),
        ),
    )


def build_exact_email_index(
    people: list[dict[str, object]],
) -> dict[str, list[dict[str, object]]]:
    index: dict[str, list[dict[str, object]]] = defaultdict(list)
    seen = set()
    for person in people:
        for address in person["addressKeys"]:
            key = (
                address,
                person["personOrigin"],
                person["personId"],
            )
            if key in seen:
                continue
            seen.add(key)
            index[address].append(
                {
                    "personId": person["personId"],
                    "displayName": person["displayName"],
                    "personOrigin": person["personOrigin"],
                    "addressKey": address,
                    "addressSource": person["addressSource"],
                    "evidenceKind": "exact mailbox equality",
                }
            )
    return index


def enrich_evidence(
    evidence: list[dict[str, object]],
    exact_email_index: dict[str, list[dict[str, object]]],
    contact_index: dict[str, list[dict[str, object]]],
) -> list[dict[str, object]]:
    enriched = []
    for row in evidence:
        copy = dict(row)
        copy["exactEmailSuggestions"] = (
            exact_email_index.get(str(row["normalizedHandleKey"]), [])
            if row["handleKind"] == "email"
            else []
        )
        suggestions = []
        if row["handleKind"] == "phone":
            seen = set()
            for key in phone_comparison_keys(row["rawHandle"]):
                for suggestion in contact_index.get(key, []):
                    identity = (
                        suggestion["source"],
                        suggestion["recordId"],
                    )
                    if identity not in seen:
                        seen.add(identity)
                        suggestions.append(suggestion)
        copy["contactSuggestions"] = suggestions
        enriched.append(copy)
    return enriched


def queue_unreviewed(
    evidence: list[dict[str, object]],
    review: dict[str, object],
) -> list[dict[str, object]]:
    reviewed = {
        normalize_text(row["rawHandle"]) for row in review["decisions"]
    }
    queue = [
        row
        for row in evidence
        if normalize_text(row["rawHandle"]) not in reviewed
    ]
    queue.sort(
        key=lambda row: (
            -int(row["directMessageRows"]),
            -int(row["oneToOneChatMessageRows"]),
            -int(row["chatLinkedMessageRows"]),
            str(row["firstObservedDate"] or "9999"),
            str(row["normalizedHandleKey"]),
            str(row["rawHandle"]),
        )
    )
    return queue


def load_contact_matches(path: Path) -> list[dict[str, object]]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(
            "Required iMessage/macOS Contact match result is missing or malformed."
        ) from error
    if (
        not isinstance(value, dict)
        or value.get("version") not in {1, 2}
        or not isinstance(value.get("matches"), list)
        or value.get("summary", {}).get("outlookGmailContactMatchingUsed")
        is not False
    ):
        raise ValueError(
            "Required iMessage/macOS Contact match result is malformed."
        )
    rows = []
    handles = set()
    for source in value["matches"]:
        if not isinstance(source, dict):
            raise ValueError(
                "Required iMessage/macOS Contact match result is malformed."
            )
        raw = normalize_text(source.get("rawHandle"))
        category = source.get("matchCategory")
        if not raw or raw in handles or not isinstance(category, str):
            raise ValueError(
                "Required iMessage/macOS Contact match result is malformed."
            )
        handles.add(raw)
        candidates = []
        for candidate in source.get("macosContactCandidates", []):
            if not isinstance(candidate, dict):
                raise ValueError(
                    "Required iMessage/macOS Contact match result is malformed."
                )
            emails = [
                normalize_email(row.get("rawValue"))
                for row in candidate.get("allEmailAddresses", [])
                if isinstance(row, dict)
            ]
            candidates.append(
                {
                    "source": "macOS Contacts",
                    "recordId": (
                        candidate.get("canonicalContactId")
                        or candidate.get("unifiedContactId")
                    ),
                    "displayName": candidate.get("displayLabel", ""),
                    "emailAddressKeys": sorted(
                        {email for email in emails if email is not None}
                    ),
                    "cautions": (
                        ["multiple-exact-macos-contact-candidates"]
                        if len(source.get("macosContactCandidates", [])) > 1
                        else []
                    ),
                }
            )
        rows.append(
            {
                **source,
                "exactEmailSuggestions": [],
                "contactSuggestions": candidates,
            }
        )
    return rows


def exception_rows(
    matches: list[dict[str, object]],
    include_all: bool = False,
) -> list[dict[str, object]]:
    if include_all:
        return matches
    return [
        row
        for row in matches
        if row["matchCategory"] != "exact-unique-macos-contact"
    ]


def status_payload(
    evidence: list[dict[str, object]],
    review: dict[str, object],
    integrity: dict[str, object],
    people: list[dict[str, object]],
    input_availability: dict[str, bool],
    decisions_path: Path,
    summary_path: Path,
    inventory_count: int | None,
) -> dict[str, object]:
    evidence_handles = {
        normalize_text(row["rawHandle"]) for row in evidence
    }
    current_decisions = [
        row
        for row in review["decisions"]
        if normalize_text(row["rawHandle"]) in evidence_handles
    ]
    status_counts = Counter(
        str(row["status"]) for row in current_decisions
    )
    exact_suggestions = sum(
        bool(row["exactEmailSuggestions"]) for row in evidence
    )
    contact_suggestions = sum(
        len(row["contactSuggestions"]) for row in evidence
    )
    ambiguous = sum(
        bool(suggestion["cautions"])
        for row in evidence
        for suggestion in row["contactSuggestions"]
    )
    return {
        "sourceIntegrityMatches": integrity["matches"],
        "totalHandles": len(evidence),
        "reviewedHandles": len(current_decisions),
        "unreviewedHandles": len(evidence) - len(current_decisions),
        "staleDecisionCount": (
            len(review["decisions"]) - len(current_decisions)
        ),
        "statusCounts": dict(sorted(status_counts.items())),
        "exactEmailMailboxSuggestionHandles": exact_suggestions,
        "sameContactRecordSuggestions": contact_suggestions,
        "ambiguousContactSuggestions": ambiguous,
        "availableExistingPeople": len(people),
        "inventoryHandleCountMatches": (
            inventory_count is None or inventory_count == len(evidence)
        ),
        "inputs": input_availability,
        "decisionOutput": repository_display_path(decisions_path),
        "summaryOutput": repository_display_path(summary_path),
        "privacyBoundary": (
            "Aggregate status only; no handles, addresses, names, "
            "Contact values, or notes are printed."
        ),
    }


def load_inventory_count(path: Path) -> int | None:
    value = load_optional_json(path, "iMessage inventory")
    if value is None:
        return None
    try:
        return int(value["participants"]["distinctHandleValues"])
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError("Malformed private iMessage inventory input.") from error


def make_classification_decision(
    evidence: dict[str, object],
    status: str,
    note: str = "",
    now: datetime | None = None,
) -> dict[str, object]:
    if status not in STATUSES - {"mapped"}:
        raise ValueError("Unsupported classification status.")
    return {
        "decisionId": opaque_id("HandleDecision"),
        "rawHandle": evidence["rawHandle"],
        "normalizedHandleKey": evidence["normalizedHandleKey"],
        "handleKind": evidence["handleKind"],
        "status": status,
        "personId": None,
        "personDisplayLabel": None,
        "personOrigin": None,
        "confirmedEmailAddressKeys": [],
        "emailCorrelationKind": "none",
        "evidenceProvenance": ["explicit human classification"],
        "cautions": [
            "frequency-does-not-prove-identity-or-relationship-importance"
        ],
        "reviewedAt": iso_timestamp(now),
        "note": note,
    }


def make_mapped_decision(
    evidence: dict[str, object],
    person: dict[str, object],
    correlation_kind: str | None = None,
    contact_suggestion: dict[str, object] | None = None,
    note: str = "",
    now: datetime | None = None,
) -> dict[str, object]:
    addresses = list(person.get("addressKeys", []))
    provenance = ["explicit human handle-to-person confirmation"]
    cautions = [
        "frequency-does-not-prove-identity-or-relationship-importance"
    ]
    if contact_suggestion is not None:
        addresses = list(contact_suggestion["emailAddressKeys"])
        correlation_kind = "contact-record-human-confirmed"
        provenance.extend(
            [
                "same Contact record suggestion",
                f"Contact source: {contact_suggestion['source']}",
                "human confirmation required and recorded",
            ]
        )
        cautions.extend(contact_suggestion["cautions"])
    elif correlation_kind is None:
        if (
            evidence["handleKind"] == "email"
            and evidence["normalizedHandleKey"] in addresses
        ):
            correlation_kind = "exact-email-handle"
            provenance.append("exact mailbox equality")
        elif addresses:
            correlation_kind = "person-mediated"
            provenance.append(
                "human-confirmed person-mediated correlation"
            )
        else:
            correlation_kind = "none"
    return {
        "decisionId": opaque_id("HandleDecision"),
        "rawHandle": evidence["rawHandle"],
        "normalizedHandleKey": evidence["normalizedHandleKey"],
        "handleKind": evidence["handleKind"],
        "status": "mapped",
        "personId": person["personId"],
        "personDisplayLabel": person["displayName"],
        "personOrigin": person["personOrigin"],
        "confirmedEmailAddressKeys": sorted(set(addresses)),
        "emailCorrelationKind": correlation_kind,
        "evidenceProvenance": provenance,
        "cautions": sorted(set(cautions)),
        "reviewedAt": iso_timestamp(now),
        "note": note,
    }


def render_summary(
    evidence: list[dict[str, object]],
    review: dict[str, object],
) -> str:
    by_handle = {
        normalize_text(row["rawHandle"]): row for row in evidence
    }
    current = [
        decision
        for decision in review["decisions"]
        if normalize_text(decision["rawHandle"]) in by_handle
    ]
    counts = Counter(str(row["status"]) for row in current)
    mapped_people: dict[tuple[str, str], dict[str, object]] = {}
    for decision in current:
        if decision["status"] != "mapped":
            continue
        key = (str(decision["personOrigin"]), str(decision["personId"]))
        aggregate = mapped_people.setdefault(
            key,
            {
                "label": decision["personDisplayLabel"],
                "handles": 0,
                "emails": set(),
                "direct": 0,
                "chat": 0,
                "first": None,
                "last": None,
            },
        )
        aggregate["handles"] += 1
        aggregate["emails"].update(
            decision.get("confirmedEmailAddressKeys", [])
        )
        handle = by_handle[normalize_text(decision["rawHandle"])]
        aggregate["direct"] += int(handle["directMessageRows"])
        aggregate["chat"] += int(handle["chatLinkedMessageRows"])
        first = handle["firstObservedDate"]
        last = handle["lastObservedDate"]
        if first is not None and (
            aggregate["first"] is None or first < aggregate["first"]
        ):
            aggregate["first"] = first
        if last is not None and (
            aggregate["last"] is None or last > aggregate["last"]
        ):
            aggregate["last"] = last
    first_dates = [
        row["firstObservedDate"]
        for row in evidence
        if row["firstObservedDate"] is not None
    ]
    last_dates = [
        row["lastObservedDate"]
        for row in evidence
        if row["lastObservedDate"] is not None
    ]
    lines = [
        "# iMessage handle review summary",
        "",
        "> PRIVATE — ignored local human-reviewed configuration. Contact co-membership is suggestion evidence, not identity truth.",
        "",
        "## Progress",
        "",
        f"- Snapshot date range: {min(first_dates) if first_dates else 'unavailable'} to {max(last_dates) if last_dates else 'unavailable'}",
        f"- Total distinct handles: {len(evidence)}",
        f"- Reviewed: {len(current)}",
        f"- Unreviewed: {len(evidence) - len(current)}",
        f"- Mapped people: {len(mapped_people)}",
        f"- Exact email-handle confirmations: {sum(row.get('emailCorrelationKind') == 'exact-email-handle' for row in current)}",
        f"- Person-mediated correlations: {sum(row.get('emailCorrelationKind') == 'person-mediated' for row in current)}",
        f"- Contact-record suggestions confirmed: {sum(row.get('emailCorrelationKind') == 'contact-record-human-confirmed' for row in current)}",
        f"- Unresolved/deferred: {counts['unknown'] + counts['deferred']}",
        "",
        "### Decision statuses",
        "",
    ]
    for status in sorted(STATUSES):
        lines.append(f"- {status}: {counts[status]}")
    lines.extend(
        [
            "",
            "## Per-person aggregates",
            "",
            "| Person label | Handles | Confirmed emails | Direct rows | Chat-linked rows | First | Last |",
            "| --- | ---: | ---: | ---: | ---: | --- | --- |",
        ]
    )
    if not mapped_people:
        lines.append("| _No mapped people yet_ | 0 | 0 | 0 | 0 | — | — |")
    for row in sorted(
        mapped_people.values(),
        key=lambda item: str(item["label"]).casefold(),
    ):
        label = str(row["label"]).replace("|", "\\|")
        lines.append(
            f"| {label} | {row['handles']} | {len(row['emails'])} | "
            f"{row['direct']} | {row['chat']} | "
            f"{row['first'] or '—'} | {row['last'] or '—'} |"
        )
    lines.extend(
        [
            "",
            "## Cautions",
            "",
            "- Every natural-person mapping is explicit private human configuration.",
            "- Contact phone/email co-membership is suggestion evidence only.",
            "- Person/email correlation does not prove relationship meaning.",
            "- Direct and chat-linked counts have different semantics.",
            "- Group-linked counts can duplicate one message across several handles.",
            "- No message body, attachment metadata, or attachment content was read.",
            "- No global Outlook/Gmail person map was changed.",
            "",
        ]
    )
    return "\n".join(lines)


def save_review(
    review: dict[str, object],
    evidence: list[dict[str, object]],
    integrity: dict[str, object],
    decisions_path: Path,
    summary_path: Path,
    now: datetime | None = None,
) -> None:
    review["updatedAt"] = iso_timestamp(now)
    review["sourceSnapshotIntegrity"] = integrity
    validate_review(review)
    atomic_write_json(decisions_path, review)
    atomic_write_text(summary_path, render_summary(evidence, review))


def choose(
    rows: list[dict[str, object]],
    label_key: str,
    prompt: str,
    input_fn: InputFunction,
    output_fn: OutputFunction,
) -> dict[str, object] | None:
    if not rows:
        output_fn("No eligible records are available.")
        return None
    for index, row in enumerate(rows, 1):
        output_fn(
            f"{index}. {row[label_key]} "
            f"[{row.get('personOrigin') or row.get('source')}]"
        )
    raw = input_fn(prompt).strip()
    if not raw.isdigit() or not 1 <= int(raw) <= len(rows):
        output_fn("Selection cancelled.")
        return None
    return rows[int(raw) - 1]


def confirm(
    message: str,
    input_fn: InputFunction,
    output_fn: OutputFunction,
) -> bool:
    output_fn(message)
    return input_fn("Confirm this decision? [y/N]: ").strip().casefold() == "y"


def show_handle(
    evidence: dict[str, object],
    position: int,
    remaining: int,
    output_fn: OutputFunction,
) -> None:
    output_fn("")
    output_fn(f"Review item {position}; {remaining} unreviewed including this item")
    candidates = evidence.get("macosContactCandidates", [])
    if candidates:
        output_fn("Exact macOS Contact candidates:")
        for index, candidate in enumerate(candidates, 1):
            output_fn(
                f"  {index}. {candidate.get('displayLabel') or '(no display label)'}"
            )
    else:
        output_fn("Exact macOS Contact candidates: none")
    output_fn(f"Match category: {evidence.get('matchCategory', 'legacy-review')}")
    output_fn(f"Raw handle: {evidence['rawHandle']}")
    output_fn(f"Normalized key: {evidence['normalizedHandleKey']}")
    output_fn(f"Kind: {evidence['handleKind']}")
    output_fn(f"Services: {', '.join(evidence['services'])}")
    output_fn(
        "Direct rows: "
        f"{evidence['directMessageRows']} "
        f"(sent {evidence['directSentRows']}, "
        f"received {evidence['directReceivedRows']}, "
        f"unknown {evidence['directUnknownRows']})"
    )
    output_fn(
        "Chat-linked rows: "
        f"{evidence['chatLinkedMessageRows']} "
        f"(one-to-one {evidence['oneToOneChatMessageRows']}, "
        f"group {evidence['groupChatMessageRows']})"
    )
    output_fn(f"Associated chats: {evidence['associatedChatCount']}")
    output_fn(
        f"Observed: {evidence['firstObservedDate'] or 'unavailable'} "
        f"to {evidence['lastObservedDate'] or 'unavailable'}"
    )
    distribution = ", ".join(
        f"{year}:{count}"
        for year, count in evidence["yearlyDistribution"].items()
    ) or "unavailable"
    output_fn(f"Yearly distribution: {distribution}")
    output_fn(
        "Exact known mailbox equality: "
        f"{'yes' if evidence['exactEmailSuggestions'] else 'no'}"
    )
    output_fn(
        f"Same-Contact-record suggestions: "
        f"{len(evidence['contactSuggestions'])}"
    )
    output_fn(
        "Caution: direct and chat-linked counts differ; group-linked "
        "counts can repeat a message across handles; frequency does not "
        "prove identity or relationship importance."
    )


def create_local_person(
    review: dict[str, object],
    input_fn: InputFunction,
    output_fn: OutputFunction,
    now: datetime | None = None,
) -> dict[str, object] | None:
    label = normalize_text(input_fn("Private person label: "))
    if not label:
        output_fn("A label is required.")
        return None
    addresses = []
    raw_addresses = input_fn(
        "Optional confirmed emails (comma-separated): "
    )
    for value in raw_addresses.split(","):
        if not value.strip():
            continue
        address = normalize_email(value)
        if address is None:
            output_fn("A supplied email did not have an ordinary shape.")
            return None
        addresses.append(address)
    person = {
        "personId": opaque_id("IMessagePerson"),
        "displayName": label,
        "confirmedEmailAddressKeys": sorted(set(addresses)),
        "note": normalize_text(input_fn("Optional private note: ")),
        "createdAt": iso_timestamp(now),
    }
    review["localPeople"].append(person)
    return {
        "personId": person["personId"],
        "displayName": person["displayName"],
        "addressKeys": person["confirmedEmailAddressKeys"],
        "personOrigin": "mapping-local-person",
        "addressSource": "new handle-review decision",
    }


def decision_menu(output_fn: OutputFunction) -> None:
    output_fn("1. Assign to an existing configured person")
    output_fn("2. Assign to a mapping-local person")
    output_fn("3. Create a new mapping-local person")
    output_fn("4. Confirm an exact email-mailbox suggestion")
    output_fn("5. Confirm a same-Contact-record suggestion")
    output_fn("6. Classify as service/organization/short code")
    output_fn("7. Classify as group/shared/household")
    output_fn("8. Mark unknown")
    output_fn("9. Defer")
    output_fn("10. Edit a previous decision")
    output_fn("11. Quit")


def run_interactive(
    evidence: list[dict[str, object]],
    review: dict[str, object],
    integrity: dict[str, object],
    external_people: list[dict[str, object]],
    decisions_path: Path,
    summary_path: Path,
    existed: bool,
    input_fn: InputFunction = input,
    output_fn: OutputFunction = print,
) -> None:
    backup_created = False

    def persist() -> None:
        nonlocal backup_created
        if existed and not backup_created:
            backup = create_timestamped_backup(decisions_path)
            backup_created = True
            output_fn(
                f"Private backup created: {repository_display_path(backup)}"
            )
        save_review(
            review,
            evidence,
            integrity,
            decisions_path,
            summary_path,
        )

    position = 1
    while True:
        local_people = local_people_from_review(review)
        people = merge_people_with_decisions(
            [*external_people, *local_people],
            review,
        )
        configured_people = [
            person
            for person in people
            if person["personOrigin"] != "mapping-local-person"
        ]
        mapping_local_people = [
            person
            for person in people
            if person["personOrigin"] == "mapping-local-person"
        ]
        exact_index = build_exact_email_index(people)
        enriched = enrich_evidence(
            evidence,
            exact_index,
            {
                key: suggestions
                for row in evidence
                for key, suggestions in [
                    (
                        str(row["normalizedHandleKey"]),
                        row.get("contactSuggestions", []),
                    )
                ]
                if suggestions
            },
        )
        queue = queue_unreviewed(enriched, review)
        if not queue:
            output_fn("All current handles have a decision.")
            return
        current = queue[0]
        show_handle(current, position, len(queue), output_fn)
        decision_menu(output_fn)
        action = input_fn("Action: ").strip()
        decision = None
        if action == "1":
            person = choose(
                configured_people,
                "displayName",
                "Configured person number: ",
                input_fn,
                output_fn,
            )
            if person is not None:
                decision = make_mapped_decision(current, person)
        elif action == "2":
            person = choose(
                mapping_local_people,
                "displayName",
                "Mapping-local person number: ",
                input_fn,
                output_fn,
            )
            if person is not None:
                decision = make_mapped_decision(current, person)
        elif action == "3":
            person = create_local_person(
                review,
                input_fn,
                output_fn,
            )
            if person is not None:
                decision = make_mapped_decision(current, person)
        elif action == "4":
            for suggestion in current["exactEmailSuggestions"]:
                output_fn(
                    "Exact mailbox equality suggestion: "
                    f"{suggestion['displayName']} · "
                    f"{suggestion['addressKey']} · "
                    f"{suggestion['addressSource']}"
                )
            suggestion = choose(
                current["exactEmailSuggestions"],
                "displayName",
                "Exact-mailbox suggestion number: ",
                input_fn,
                output_fn,
            )
            if suggestion is not None:
                person = {
                    **suggestion,
                    "addressKeys": [suggestion["addressKey"]],
                }
                decision = make_mapped_decision(
                    current,
                    person,
                    "exact-email-handle",
                )
        elif action == "5":
            for suggestion in current["contactSuggestions"]:
                output_fn(
                    "Same Contact record suggestion: "
                    f"{suggestion['source']} · "
                    f"{suggestion['displayName']} · "
                    f"emails {', '.join(suggestion['emailAddressKeys'])} · "
                    f"cautions "
                    f"{', '.join(suggestion['cautions']) or 'none'}"
                )
            suggestion = choose(
                current["contactSuggestions"],
                "displayName",
                "Contact suggestion number: ",
                input_fn,
                output_fn,
            )
            if suggestion is not None:
                output_fn(
                    "Contact evidence remains suggestion-only. Select or "
                    "create the person that you explicitly confirm."
                )
                combined = people
                person = choose(
                    combined,
                    "displayName",
                    "Existing person number, or blank to create: ",
                    input_fn,
                    output_fn,
                )
                if person is None:
                    person = create_local_person(
                        review,
                        input_fn,
                        output_fn,
                    )
                if person is not None:
                    decision = make_mapped_decision(
                        current,
                        person,
                        contact_suggestion=suggestion,
                    )
        elif action == "6":
            decision = make_classification_decision(
                current,
                "service-or-organization",
            )
        elif action == "7":
            decision = make_classification_decision(
                current,
                "group-or-shared",
            )
        elif action == "8":
            decision = make_classification_decision(current, "unknown")
        elif action == "9":
            decision = make_classification_decision(current, "deferred")
        elif action == "10":
            previous = choose(
                list(review["decisions"]),
                "rawHandle",
                "Decision number to edit: ",
                input_fn,
                output_fn,
            )
            if previous is not None:
                review["decisions"].remove(previous)
                persist()
                position = 1
            continue
        elif action == "11":
            output_fn("Review saved through the last completed decision.")
            return
        else:
            output_fn("Choose a numbered action.")
            continue
        if decision is None:
            continue
        emails = decision["confirmedEmailAddressKeys"]
        summary = (
            f"Person/label: {decision['personDisplayLabel'] or decision['status']}; "
            f"handle kind: {decision['handleKind']}; "
            f"email correlation: {decision['emailCorrelationKind']}; "
            f"confirmed emails: {', '.join(emails) or 'none'}; "
            f"cautions: {', '.join(decision['cautions'])}"
        )
        if not confirm(summary, input_fn, output_fn):
            if any(
                person["personId"] == decision["personId"]
                for person in review["localPeople"]
            ):
                created_id = decision["personId"]
                review["localPeople"] = [
                    person
                    for person in review["localPeople"]
                    if person["personId"] != created_id
                ]
            output_fn("Decision cancelled.")
            continue
        review["decisions"].append(decision)
        persist()
        output_fn("Decision saved privately.")


def exception_decision_menu(output_fn: OutputFunction) -> None:
    output_fn("1. Assign an exact ambiguous macOS Contact card")
    output_fn("2. Assign to an existing mapping-local person")
    output_fn("3. Create a mapping-local person")
    output_fn("4. Classify as service/organization/short code")
    output_fn("5. Classify as group/shared/household")
    output_fn("6. Mark unknown")
    output_fn("7. Defer")
    output_fn("8. Edit a previous decision")
    output_fn("9. Quit")


def run_exception_interactive(
    evidence: list[dict[str, object]],
    review: dict[str, object],
    integrity: dict[str, object],
    decisions_path: Path,
    summary_path: Path,
    existed: bool,
    input_fn: InputFunction = input,
    output_fn: OutputFunction = print,
) -> None:
    backup_created = False

    def persist() -> None:
        nonlocal backup_created
        if existed and not backup_created:
            backup = create_timestamped_backup(decisions_path)
            backup_created = True
            output_fn(
                f"Private backup created: {repository_display_path(backup)}"
            )
        save_review(
            review,
            evidence,
            integrity,
            decisions_path,
            summary_path,
        )

    position = 1
    while True:
        queue = queue_unreviewed(evidence, review)
        if not queue:
            output_fn("No unresolved exception handles remain.")
            return
        current = queue[0]
        show_handle(current, position, len(queue), output_fn)
        exception_decision_menu(output_fn)
        action = input_fn("Action: ").strip()
        decision = None
        if action == "1":
            suggestions = current.get("contactSuggestions", [])
            suggestion = choose(
                suggestions,
                "displayName",
                "macOS Contact number: ",
                input_fn,
                output_fn,
            )
            if suggestion is not None:
                person = {
                    "personId": suggestion["recordId"],
                    "displayName": suggestion["displayName"],
                    "addressKeys": suggestion["emailAddressKeys"],
                    "personOrigin": "macos-contact",
                }
                decision = make_mapped_decision(
                    current,
                    person,
                    contact_suggestion=suggestion,
                )
        elif action == "2":
            person = choose(
                local_people_from_review(review),
                "displayName",
                "Mapping-local person number: ",
                input_fn,
                output_fn,
            )
            if person is not None:
                decision = make_mapped_decision(current, person)
        elif action == "3":
            person = create_local_person(review, input_fn, output_fn)
            if person is not None:
                decision = make_mapped_decision(current, person)
        elif action == "4":
            decision = make_classification_decision(
                current,
                "service-or-organization",
            )
        elif action == "5":
            decision = make_classification_decision(
                current,
                "group-or-shared",
            )
        elif action == "6":
            decision = make_classification_decision(current, "unknown")
        elif action == "7":
            decision = make_classification_decision(current, "deferred")
        elif action == "8":
            previous = choose(
                list(review["decisions"]),
                "rawHandle",
                "Decision number to edit: ",
                input_fn,
                output_fn,
            )
            if previous is not None:
                review["decisions"].remove(previous)
                persist()
                position = 1
            continue
        elif action == "9":
            output_fn("Review saved through the last completed decision.")
            return
        else:
            output_fn("Choose a numbered action.")
            continue
        if decision is None:
            continue
        summary = (
            f"Person/label: {decision['personDisplayLabel'] or decision['status']}; "
            f"match source: macOS Contacts or explicit manual classification; "
            f"cautions: {', '.join(decision['cautions'])}"
        )
        if not confirm(summary, input_fn, output_fn):
            output_fn("Decision cancelled.")
            continue
        review["decisions"].append(decision)
        persist()
        output_fn("Decision saved privately.")
        position += 1
        position += 1


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Privately review iMessage handles using aggregate structural "
            "evidence without reading message bodies or attachments."
        )
    )
    parser.add_argument("--status", action="store_true")
    parser.add_argument(
        "--all",
        action="store_true",
        help="Include exact-unique matches instead of the default exception queue.",
    )
    parser.add_argument("--database", type=Path, default=DEFAULT_DATABASE_PATH)
    parser.add_argument("--inventory", type=Path, default=DEFAULT_INVENTORY_PATH)
    parser.add_argument(
        "--matches",
        type=Path,
        default=DEFAULT_MATCHES_PATH,
    )
    parser.add_argument("--human-context", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--person-map", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--outlook-contacts", type=Path, help=argparse.SUPPRESS)
    parser.add_argument("--gmail-contacts", type=Path, help=argparse.SUPPRESS)
    parser.add_argument(
        "--decisions",
        type=Path,
        default=DEFAULT_DECISIONS_PATH,
    )
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY_PATH)
    return parser


def main(
    arguments: Iterable[str] | None = None,
    input_fn: InputFunction = input,
    output_fn: OutputFunction = print,
) -> int:
    raw_arguments = list(
        arguments if arguments is not None else sys.argv[1:]
    )
    if raw_arguments[:1] == ["--"]:
        raw_arguments = raw_arguments[1:]
    options = build_parser().parse_args(raw_arguments)
    try:
        base_evidence, integrity = read_snapshot(options.database)
        legacy_explicit = any(
            value is not None
            for value in (
                options.human_context,
                options.person_map,
                options.outlook_contacts,
                options.gmail_contacts,
            )
        )
        if legacy_explicit and not options.matches.is_file():
            human_people = load_human_context_people(
                options.human_context or Path("__absent__")
            )
            explicit_people = load_explicit_people(
                options.person_map or Path("__absent__")
            )
            contacts, availability = load_contact_records(
                {
                    "outlookContacts":
                        options.outlook_contacts or Path("__absent__"),
                    "gmailContacts":
                        options.gmail_contacts or Path("__absent__"),
                }
            )
            review, existed = load_review(options.decisions, integrity)
            people = merge_people_with_decisions(
                [
                    *human_people,
                    *explicit_people,
                    *local_people_from_review(review),
                ],
                review,
            )
            evidence = enrich_evidence(
                base_evidence,
                build_exact_email_index(people),
                build_contact_index(contacts),
            )
            inventory_count = load_inventory_count(options.inventory)
            status = status_payload(
                evidence,
                review,
                integrity,
                people,
                {
                    "inventory": options.inventory.is_file(),
                    "humanContext": bool(
                        options.human_context
                        and options.human_context.is_file()
                    ),
                    "personEmailMap": bool(
                        options.person_map and options.person_map.is_file()
                    ),
                    **availability,
                    "existingDecisions": existed,
                },
                options.decisions,
                options.summary,
                inventory_count,
            )
            if not status["inventoryHandleCountMatches"]:
                raise RuntimeError(
                    "Current all-handle accounting does not match the completed inventory."
                )
            if options.status:
                if not existed:
                    save_review(
                        review,
                        evidence,
                        integrity,
                        options.decisions,
                        options.summary,
                    )
                else:
                    atomic_write_text(
                        options.summary,
                        render_summary(evidence, review),
                    )
                output_fn(json.dumps(status, sort_keys=True))
                return 0
            run_interactive(
                evidence,
                review,
                integrity,
                [*human_people, *explicit_people],
                options.decisions,
                options.summary,
                existed,
                input_fn,
                output_fn,
            )
            return 0
        matches = load_contact_matches(options.matches)
        evidence_handles = {
            normalize_text(row["rawHandle"]) for row in base_evidence
        }
        match_handles = {
            normalize_text(row["rawHandle"]) for row in matches
        }
        if evidence_handles != match_handles:
            raise RuntimeError(
                "Current Messages handle set does not match the Contact match result."
            )
        inventory_count = load_inventory_count(options.inventory)
        if (
            inventory_count is not None
            and inventory_count != len(matches)
        ):
            raise RuntimeError(
                "Current all-handle accounting does not match the completed inventory."
            )
        review, existed = load_review(options.decisions, integrity)
        evidence = exception_rows(matches, options.all)
        status = status_payload(
            evidence,
            review,
            integrity,
            local_people_from_review(review),
            {
                "inventory": options.inventory.is_file(),
                "macosContactMatches": options.matches.is_file(),
                "outlookContacts": False,
                "gmailContacts": False,
                "existingDecisions": existed,
            },
            options.decisions,
            options.summary,
            len(evidence),
        )
        status["totalMatchedHandles"] = len(matches)
        status["exceptionHandles"] = len(exception_rows(matches))
        status["defaultQueueIsExceptionOnly"] = not options.all
        status["outlookGmailContactMatchingUsed"] = False
        if options.status:
            if not existed:
                save_review(
                    review,
                    evidence,
                    integrity,
                    options.decisions,
                    options.summary,
                )
            else:
                atomic_write_text(
                    options.summary,
                    render_summary(evidence, review),
                )
            output_fn(json.dumps(status, sort_keys=True))
            return 0
        run_exception_interactive(
            evidence,
            review,
            integrity,
            options.decisions,
            options.summary,
            existed,
            input_fn,
            output_fn,
        )
        return 0
    except (
        FileNotFoundError,
        RuntimeError,
        sqlite3.DatabaseError,
        ValueError,
    ) as error:
        print(f"iMessage handle review stopped: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
