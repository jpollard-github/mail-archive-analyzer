#!/usr/bin/env python3
"""Create a read-only, aggregate inventory of a macOS Messages snapshot."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Iterable
from urllib.parse import quote

DEFAULT_DATABASE_PATH = Path("private-data/imessage/Messages/chat.db")
DEFAULT_OUTPUT_PATH = Path("working/context/imessage-inventory.json")
DEFAULT_SUMMARY_PATH = Path("working/context/imessage-inventory-summary.md")
APPLE_EPOCH = datetime(2001, 1, 1, tzinfo=timezone.utc)
DELETED_RELATED_RE = re.compile(
    r"(?:deleted|deletion|recoverable|recovered|tombstone|purged|purge|expired)",
    re.IGNORECASE,
)
WARNINGS = (
    "Orphan message rows are recovery candidates only; they are not proof of deletion.",
    "Deletion-related schema markers do not guarantee that message bodies are recoverable.",
    "iCloud Messages may leave attachment references whose files are not present in this snapshot.",
    "Handle IDs may be phone numbers, email addresses, services, or group participants; this inventory does not resolve them to people.",
)
SOURCE_SNAPSHOT_FILES = (
    ("chat.db", ""),
    ("chat.db-wal", "-wal"),
    ("chat.db-shm", "-shm"),
)
HASH_CHUNK_SIZE = 1024 * 1024


class SourceSnapshotChangedError(RuntimeError):
    """Raised when the source SQLite snapshot changes during inventory."""


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_timestamp(value: datetime | None = None) -> str:
    current = value or utc_now()
    return current.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def quote_identifier(value: str) -> str:
    return f'"{value.replace(chr(34), chr(34) * 2)}"'


def repository_display_path(path: Path) -> str:
    absolute = path.absolute()
    try:
        return absolute.relative_to(Path.cwd().absolute()).as_posix()
    except ValueError:
        return path.name


def ensure_private_directory(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(path, 0o700)


def atomic_write_text(path: Path, value: str) -> None:
    ensure_private_directory(path.parent)
    temporary_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as output:
            temporary_name = output.name
            os.chmod(temporary_name, 0o600)
            output.write(value)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_name, path)
        temporary_name = None
        os.chmod(path, 0o600)
    finally:
        if temporary_name is not None:
            try:
                os.unlink(temporary_name)
            except FileNotFoundError:
                pass


def atomic_write_json(path: Path, value: dict[str, object]) -> None:
    atomic_write_text(
        path,
        f"{json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)}\n",
    )


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(HASH_CHUNK_SIZE):
            digest.update(chunk)
    return digest.hexdigest()


def source_snapshot_state(database: Path) -> list[dict[str, object]]:
    state = []
    for logical_name, suffix in SOURCE_SNAPSHOT_FILES:
        path = database.with_name(f"{database.name}{suffix}")
        try:
            digest = sha256_file(path) if path.is_file() else None
        except FileNotFoundError:
            digest = None
        state.append(
            {
                "logicalFileName": logical_name,
                "present": digest is not None,
                "sha256": digest,
            }
        )
    return state


def source_snapshot_integrity(
    before: list[dict[str, object]],
    after: list[dict[str, object]],
) -> dict[str, object]:
    files = []
    for before_file, after_file in zip(before, after, strict=True):
        matches = (
            before_file["present"] == after_file["present"]
            and before_file["sha256"] == after_file["sha256"]
        )
        files.append(
            {
                "logicalFileName": before_file["logicalFileName"],
                "before": {
                    "present": before_file["present"],
                    "sha256": before_file["sha256"],
                },
                "after": {
                    "present": after_file["present"],
                    "sha256": after_file["sha256"],
                },
                "matches": matches,
            }
        )
    return {
        "algorithm": "SHA-256",
        "matches": all(file["matches"] for file in files),
        "files": files,
    }


def open_database_readonly(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise FileNotFoundError(
            f"iMessage database is missing: {path}. "
            "Place the complete Messages snapshot under "
            "private-data/imessage/Messages/ before running this command."
        )
    uri = f"{path.absolute().as_uri()}?mode=ro"
    connection = sqlite3.connect(
        uri,
        uri=True,
        timeout=30,
        isolation_level=None,
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA query_only = ON")
    query_only = connection.execute("PRAGMA query_only").fetchone()
    if query_only is None or int(query_only[0]) != 1:
        connection.close()
        raise RuntimeError("SQLite query-only mode could not be enabled.")
    return connection


def copy_sqlite_snapshot(database: Path, destination: Path) -> Path:
    if not database.is_file():
        raise FileNotFoundError(
            f"iMessage database is missing: {database}. "
            "Place the complete Messages snapshot under "
            "private-data/imessage/Messages/ before running this command."
        )
    staged_database = destination / database.name
    for suffix in ("", "-wal", "-shm"):
        source = database.with_name(f"{database.name}{suffix}")
        if source.is_file():
            shutil.copyfile(
                source,
                staged_database.with_name(f"{staged_database.name}{suffix}"),
            )
    return staged_database


def table_names(connection: sqlite3.Connection) -> list[str]:
    rows = connection.execute(
        "SELECT name FROM sqlite_master "
        "WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    ).fetchall()
    return [str(row[0]) for row in rows]


def table_columns(
    connection: sqlite3.Connection,
    table: str,
) -> dict[str, str]:
    rows = connection.execute(
        f"PRAGMA table_info({quote_identifier(table)})"
    ).fetchall()
    return {str(row["name"]): str(row["type"] or "") for row in rows}


def require_table(
    schemas: dict[str, dict[str, str]],
    table: str,
) -> dict[str, str]:
    columns = schemas.get(table)
    if columns is None:
        raise RuntimeError(f"Required Messages table is missing: {table}")
    return columns


def scalar_count(connection: sqlite3.Connection, sql: str) -> int:
    row = connection.execute(sql).fetchone()
    return int(row[0]) if row is not None else 0


def detect_apple_timestamp_unit(maximum_absolute_value: int) -> tuple[str, int]:
    value = abs(maximum_absolute_value)
    if value >= 100_000_000_000_000_000:
        return ("nanoseconds", 1_000_000_000)
    if value >= 100_000_000_000_000:
        return ("microseconds", 1_000_000)
    if value >= 100_000_000_000:
        return ("milliseconds", 1_000)
    return ("seconds", 1)


def apple_timestamp_to_iso(value: int | float, divisor: int) -> str | None:
    try:
        seconds = float(value) / divisor
        converted = APPLE_EPOCH + timedelta(seconds=seconds)
    except (OverflowError, TypeError, ValueError):
        return None
    return converted.isoformat().replace("+00:00", "Z")


def message_coverage(
    connection: sqlite3.Connection,
    schemas: dict[str, dict[str, str]],
) -> dict[str, object]:
    columns = require_table(schemas, "message")
    total_rows = scalar_count(connection, 'SELECT COUNT(*) FROM "message"')
    direction_counts = {"sent": 0, "received": 0, "unknown": total_rows}
    if "is_from_me" in columns:
        rows = connection.execute(
            'SELECT "is_from_me", COUNT(*) AS row_count '
            'FROM "message" GROUP BY "is_from_me"'
        ).fetchall()
        direction_counts = {"sent": 0, "received": 0, "unknown": 0}
        for row in rows:
            marker = row["is_from_me"]
            count = int(row["row_count"])
            if marker == 1:
                direction_counts["sent"] += count
            elif marker == 0:
                direction_counts["received"] += count
            else:
                direction_counts["unknown"] += count

    service_counts: dict[str, int] = {"unknown": total_rows}
    if "service" in columns:
        rows = connection.execute(
            'SELECT COALESCE(NULLIF(TRIM("service"), \'\'), \'unknown\') '
            'AS service_name, COUNT(*) AS row_count '
            'FROM "message" GROUP BY service_name '
            'ORDER BY row_count DESC, service_name'
        ).fetchall()
        service_counts = {
            str(row["service_name"]): int(row["row_count"]) for row in rows
        }

    date_inventory: dict[str, object] = {
        "columnPresent": "date" in columns,
        "timestampUnit": None,
        "earliestStoredDate": None,
        "latestStoredDate": None,
        "positiveTimestampRows": 0,
        "zeroOrNegativeTimestampRows": 0,
        "conversionWarnings": [],
    }
    if "date" in columns:
        row = connection.execute(
            'SELECT MIN(CASE WHEN "date" > 0 THEN "date" END) AS minimum_date, '
            'MAX(CASE WHEN "date" > 0 THEN "date" END) AS maximum_date, '
            'COUNT(CASE WHEN "date" > 0 THEN 1 END) AS positive_rows, '
            'COUNT(CASE WHEN "date" IS NOT NULL AND "date" <= 0 THEN 1 END) '
            'AS nonpositive_rows FROM "message"'
        ).fetchone()
        minimum = row["minimum_date"]
        maximum = row["maximum_date"]
        date_inventory["positiveTimestampRows"] = int(row["positive_rows"])
        date_inventory["zeroOrNegativeTimestampRows"] = int(
            row["nonpositive_rows"]
        )
        if maximum is not None:
            unit, divisor = detect_apple_timestamp_unit(int(maximum))
            date_inventory["timestampUnit"] = unit
            date_inventory["earliestStoredDate"] = apple_timestamp_to_iso(
                minimum,
                divisor,
            )
            date_inventory["latestStoredDate"] = apple_timestamp_to_iso(
                maximum,
                divisor,
            )
            if date_inventory["earliestStoredDate"] is None:
                date_inventory["conversionWarnings"].append(
                    "Earliest positive timestamp could not be converted."
                )
            if date_inventory["latestStoredDate"] is None:
                date_inventory["conversionWarnings"].append(
                    "Latest positive timestamp could not be converted."
                )
    return {
        "totalRows": total_rows,
        "dates": date_inventory,
        "directionCounts": direction_counts,
        "serviceCounts": service_counts,
    }


def participant_inventory(
    connection: sqlite3.Connection,
    schemas: dict[str, dict[str, str]],
    top: int,
) -> dict[str, object]:
    handle_columns = require_table(schemas, "handle")
    require_table(schemas, "chat")
    handle_rows = scalar_count(connection, 'SELECT COUNT(*) FROM "handle"')
    distinct_handles = (
        scalar_count(
            connection,
            'SELECT COUNT(DISTINCT "id") FROM "handle" '
            'WHERE "id" IS NOT NULL AND TRIM("id") <> \'\'',
        )
        if "id" in handle_columns
        else 0
    )
    chat_rows = scalar_count(connection, 'SELECT COUNT(*) FROM "chat"')
    chat_handle_links = (
        scalar_count(
            connection,
            'SELECT COUNT(*) FROM "chat_handle_join"',
        )
        if "chat_handle_join" in schemas
        else 0
    )
    chat_message_links = (
        scalar_count(
            connection,
            'SELECT COUNT(*) FROM "chat_message_join"',
        )
        if "chat_message_join" in schemas
        else 0
    )

    direct_counts: Counter[int] = Counter()
    if "handle_id" in schemas.get("message", {}):
        for row in connection.execute(
            'SELECT "handle_id", COUNT(*) AS row_count FROM "message" '
            'WHERE "handle_id" IS NOT NULL AND "handle_id" > 0 '
            'GROUP BY "handle_id"'
        ):
            direct_counts[int(row["handle_id"])] = int(row["row_count"])

    chat_linked_counts: Counter[int] = Counter()
    if "chat_handle_join" in schemas and "chat_message_join" in schemas:
        for row in connection.execute(
            'SELECT chj."handle_id" AS handle_id, COUNT(cmj."message_id") '
            'AS row_count FROM "chat_handle_join" AS chj '
            'JOIN "chat_message_join" AS cmj '
            'ON cmj."chat_id" = chj."chat_id" '
            'GROUP BY chj."handle_id"'
        ):
            chat_linked_counts[int(row["handle_id"])] = int(row["row_count"])

    id_expression = '"id"' if "id" in handle_columns else "NULL"
    service_expression = (
        '"service"' if "service" in handle_columns else "NULL"
    )
    handles = []
    for row in connection.execute(
        f'SELECT ROWID AS row_id, {id_expression} AS handle_value, '
        f'{service_expression} AS handle_service FROM "handle"'
    ):
        row_id = int(row["row_id"])
        handles.append(
            {
                "handle": str(row["handle_value"] or ""),
                "service": str(row["handle_service"] or "unknown"),
                "directMessageRows": direct_counts[row_id],
                "chatLinkedMessageRows": chat_linked_counts[row_id],
            }
        )
    handles.sort(
        key=lambda item: (
            -int(item["chatLinkedMessageRows"]),
            -int(item["directMessageRows"]),
            str(item["handle"]).casefold(),
        )
    )
    return {
        "handleRows": handle_rows,
        "distinctHandleValues": distinct_handles,
        "chatRows": chat_rows,
        "chatHandleLinks": chat_handle_links,
        "chatMessageLinks": chat_message_links,
        "topHandleLimit": top,
        "topHandles": handles[:top],
        "topHandleSemantics": (
            "chatLinkedMessageRows counts messages in chats linked to the "
            "handle and can count one group-chat message for multiple handles; "
            "directMessageRows uses message.handle_id only."
        ),
    }


def mapped_attachment_path(
    stored_path: str,
    snapshot_root: Path,
) -> Path | None:
    value = stored_path.strip()
    if not value:
        return None
    normalized = value.replace("\\", "/")
    marker = "/Library/Messages/"
    if marker in normalized:
        relative_value = normalized.split(marker, 1)[1]
    elif normalized.startswith("~/Library/Messages/"):
        relative_value = normalized[len("~/Library/Messages/") :]
    elif normalized.startswith("Attachments/"):
        relative_value = normalized
    else:
        return None
    parts = Path(relative_value).parts
    if not parts or parts[0] != "Attachments" or ".." in parts:
        return None
    root = snapshot_root.absolute().resolve(strict=False)
    candidate = snapshot_root.joinpath(*parts).absolute()
    resolved = candidate.resolve(strict=False)
    try:
        resolved.relative_to(root)
    except ValueError:
        return None
    return resolved


def attachment_inventory(
    connection: sqlite3.Connection,
    schemas: dict[str, dict[str, str]],
    snapshot_root: Path,
) -> dict[str, object]:
    columns = schemas.get("attachment")
    if columns is None:
        return {
            "metadataRows": 0,
            "attachmentLinks": 0,
            "metadataRowsWithPresentFile": 0,
            "metadataRowsWithMissingFile": 0,
            "metadataRowsWithoutUsablePath": 0,
            "presentFileCount": 0,
            "missingFileCount": 0,
            "presentBytes": 0,
            "filenameColumnPresent": False,
        }
    metadata_rows = scalar_count(
        connection,
        'SELECT COUNT(*) FROM "attachment"',
    )
    attachment_links = (
        scalar_count(
            connection,
            'SELECT COUNT(*) FROM "message_attachment_join"',
        )
        if "message_attachment_join" in schemas
        else 0
    )
    if "filename" not in columns:
        return {
            "metadataRows": metadata_rows,
            "attachmentLinks": attachment_links,
            "metadataRowsWithPresentFile": 0,
            "metadataRowsWithMissingFile": 0,
            "metadataRowsWithoutUsablePath": metadata_rows,
            "presentFileCount": 0,
            "missingFileCount": 0,
            "presentBytes": 0,
            "filenameColumnPresent": False,
        }

    present_rows = 0
    missing_rows = 0
    unusable_rows = 0
    present_files: dict[Path, int] = {}
    missing_files: set[Path] = set()
    rows = connection.execute(
        'SELECT "filename" FROM "attachment"'
    )
    for row in rows:
        candidate = mapped_attachment_path(
            str(row["filename"] or ""),
            snapshot_root,
        )
        if candidate is None:
            unusable_rows += 1
            continue
        try:
            metadata = candidate.stat()
        except FileNotFoundError:
            missing_rows += 1
            missing_files.add(candidate)
            continue
        if not candidate.is_file() or candidate.is_symlink():
            unusable_rows += 1
            continue
        present_rows += 1
        present_files[candidate] = metadata.st_size
    return {
        "metadataRows": metadata_rows,
        "attachmentLinks": attachment_links,
        "metadataRowsWithPresentFile": present_rows,
        "metadataRowsWithMissingFile": missing_rows,
        "metadataRowsWithoutUsablePath": unusable_rows,
        "presentFileCount": len(present_files),
        "missingFileCount": len(missing_files),
        "presentBytes": sum(present_files.values()),
        "filenameColumnPresent": True,
    }


def marker_count_sql(table: str, column: str) -> str:
    table_name = quote_identifier(table)
    column_name = quote_identifier(column)
    return (
        f"SELECT COUNT(*) AS populated_rows, "
        f"SUM(CASE WHEN {column_name} IS NULL THEN 0 "
        f"WHEN typeof({column_name}) IN ('integer', 'real') "
        f"AND {column_name} <> 0 THEN 1 "
        f"WHEN typeof({column_name}) = 'text' "
        f"AND TRIM({column_name}) NOT IN ('', '0') THEN 1 "
        f"WHEN typeof({column_name}) = 'blob' "
        f"AND length({column_name}) > 0 THEN 1 ELSE 0 END) "
        f"AS marked_rows FROM {table_name}"
    )


def deleted_related_inventory(
    connection: sqlite3.Connection,
    schemas: dict[str, dict[str, str]],
) -> dict[str, object]:
    columns = []
    for table, table_schema in sorted(schemas.items()):
        for column, declared_type in sorted(table_schema.items()):
            if not DELETED_RELATED_RE.search(column):
                continue
            row = connection.execute(
                marker_count_sql(table, column)
            ).fetchone()
            columns.append(
                {
                    "table": table,
                    "column": column,
                    "declaredType": declared_type,
                    "populatedRowCount": int(row["populated_rows"] or 0),
                    "markedRowCount": int(row["marked_rows"] or 0),
                }
            )
    related_tables = []
    for table in sorted(schemas):
        if DELETED_RELATED_RE.search(table):
            related_tables.append(
                {
                    "table": table,
                    "rowCount": scalar_count(
                        connection,
                        f"SELECT COUNT(*) FROM {quote_identifier(table)}",
                    ),
                }
            )
    return {
        "columns": columns,
        "relatedTables": related_tables,
        "markedCellCount": sum(
            int(column["markedRowCount"]) for column in columns
        ),
        "caution": (
            "These are explicit schema-column or table-name indicators only. "
            "They do not prove deletion and do not guarantee recoverable bodies."
        ),
    }


def orphan_inventory(
    connection: sqlite3.Connection,
    schemas: dict[str, dict[str, str]],
) -> dict[str, object]:
    if "message" not in schemas or "chat_message_join" not in schemas:
        return {
            "calculationAvailable": False,
            "possibleOrphanMessageRows": None,
            "caution": (
                "Required message/chat_message_join tables were unavailable; "
                "no orphan calculation was made."
            ),
        }
    count = scalar_count(
        connection,
        'SELECT COUNT(*) FROM "message" AS m '
        'LEFT JOIN "chat_message_join" AS cmj '
        'ON cmj."message_id" = m.ROWID '
        'WHERE cmj."message_id" IS NULL',
    )
    return {
        "calculationAvailable": True,
        "possibleOrphanMessageRows": count,
        "caution": (
            "An unlinked row is a recovery candidate only and is not proof "
            "that the message was deleted."
        ),
    }


def quick_check(connection: sqlite3.Connection) -> dict[str, object]:
    rows = [str(row[0]) for row in connection.execute("PRAGMA quick_check")]
    return {
        "passed": rows == ["ok"],
        "resultRows": rows,
    }


def inventory_snapshot(
    database: Path,
    top: int = 20,
    now: datetime | None = None,
) -> dict[str, object]:
    if top < 1 or top > 500:
        raise ValueError("--top must be between 1 and 500.")
    snapshot_before = source_snapshot_state(database)
    with tempfile.TemporaryDirectory(prefix="imessage-inventory-") as directory:
        staged_database = copy_sqlite_snapshot(database, Path(directory))
        connection = open_database_readonly(staged_database)
        try:
            names = table_names(connection)
            schemas = {
                name: table_columns(connection, name) for name in names
            }
            messages = message_coverage(connection, schemas)
            participants = participant_inventory(connection, schemas, top)
            attachments = attachment_inventory(
                connection,
                schemas,
                database.parent,
            )
            deleted_related = deleted_related_inventory(connection, schemas)
            orphans = orphan_inventory(connection, schemas)
            integrity = quick_check(connection)
        finally:
            connection.close()
    snapshot_after = source_snapshot_state(database)
    snapshot_integrity = source_snapshot_integrity(
        snapshot_before,
        snapshot_after,
    )
    snapshot_by_name = {
        file["logicalFileName"]: file for file in snapshot_before
    }
    inventory = {
        "version": 1,
        "generatedAt": iso_timestamp(now),
        "scope": {
            "databasePath": repository_display_path(database),
            "snapshotDirectory": repository_display_path(database.parent),
            "databaseOpenedReadOnly": True,
            "sqliteQueryOnly": True,
            "temporarySQLiteCopyUsed": True,
            "temporarySQLiteCopyRemovedAfterRun": True,
            "sourceSnapshotModified": not snapshot_integrity["matches"],
            "networkAccess": False,
            "messageBodyColumnsSelected": False,
            "messageBodiesRead": False,
            "messageBodiesDecoded": False,
            "attachmentContentsRead": False,
            "attachmentFilenamesReadTransiently": True,
            "attachmentNamesPersisted": False,
            "attachmentPathsPersisted": False,
            "identityMergePerformed": False,
            "messageRecoveryPerformed": False,
        },
        "snapshotFiles": {
            "chatDbPresent": snapshot_by_name["chat.db"]["present"],
            "walPresent": snapshot_by_name["chat.db-wal"]["present"],
            "shmPresent": snapshot_by_name["chat.db-shm"]["present"],
            "attachmentsDirectoryPresent": (
                database.parent / "Attachments"
            ).is_dir(),
        },
        "sourceSnapshotIntegrity": snapshot_integrity,
        "messages": messages,
        "participants": participants,
        "attachments": attachments,
        "deletedOrRecoverableIndicators": deleted_related,
        "orphans": orphans,
        "sqliteQuickCheck": integrity,
        "warnings": list(WARNINGS),
        "nextDecision": (
            "Review inventory coverage and snapshot completeness before "
            "authorizing any future body-level import or recovery experiment."
        ),
    }
    if not snapshot_integrity["matches"]:
        raise SourceSnapshotChangedError(
            "source Messages snapshot changed during inventory; "
            "existing outputs were not replaced."
        )
    return inventory


def markdown_table_rows(values: dict[str, int]) -> str:
    if not values:
        return "| — | 0 |"
    return "\n".join(
        f"| {name.replace('|', '\\|')} | {count:,} |"
        for name, count in values.items()
    )


def render_summary(inventory: dict[str, object]) -> str:
    messages = inventory["messages"]
    participants = inventory["participants"]
    attachments = inventory["attachments"]
    indicators = inventory["deletedOrRecoverableIndicators"]
    orphans = inventory["orphans"]
    integrity = inventory["sqliteQuickCheck"]
    snapshot_integrity = inventory["sourceSnapshotIntegrity"]
    dates = messages["dates"]
    directions = messages["directionCounts"]
    services = messages["serviceCounts"]
    marker_columns = indicators["columns"]
    marker_tables = indicators["relatedTables"]
    marker_lines = (
        "\n".join(
            f"- `{row['table']}.{row['column']}`: "
            f"{row['markedRowCount']:,} marked rows "
            f"({row['populatedRowCount']:,} populated)"
            for row in marker_columns
        )
        if marker_columns
        else "- No explicitly deletion/recovery-named columns were found."
    )
    related_table_lines = (
        "\n".join(
            f"- Related table `{row['table']}`: {row['rowCount']:,} rows"
            for row in marker_tables
        )
        if marker_tables
        else "- No explicitly deletion/recovery-named tables were found."
    )
    warnings = "\n".join(
        f"- {warning}" for warning in inventory["warnings"]
    )
    snapshot_integrity_lines = "\n".join(
        "- "
        f"`{file['logicalFileName']}`: "
        f"{'match' if file['matches'] else 'changed'}; "
        f"before {str(file['before']['sha256'])[:12] if file['before']['present'] else 'absent'}; "
        f"after {str(file['after']['sha256'])[:12] if file['after']['present'] else 'absent'}"
        for file in snapshot_integrity["files"]
    )
    return f"""# iMessage snapshot inventory

Private local aggregate inventory. Message-body columns were not selected or decoded. Attachment filenames were read transiently only for local path resolution and size checks; names and paths were not persisted. Attachment contents were not opened.

## Source snapshot integrity

- Algorithm: {snapshot_integrity['algorithm']}
- Overall before/after match: {'yes' if snapshot_integrity['matches'] else 'no'}

{snapshot_integrity_lines}

## Messages coverage

- Total message rows: {messages['totalRows']:,}
- Earliest positive stored date: {dates['earliestStoredDate'] or 'unavailable'}
- Latest positive stored date: {dates['latestStoredDate'] or 'unavailable'}
- Detected Apple timestamp unit: {dates['timestampUnit'] or 'unavailable'}
- Positive timestamp rows: {dates['positiveTimestampRows']:,}
- Zero/negative timestamp rows: {dates['zeroOrNegativeTimestampRows']:,}
- SQLite quick check: {'passed' if integrity['passed'] else 'did not pass'}

## Services and direction

- Sent: {directions['sent']:,}
- Received: {directions['received']:,}
- Unknown direction: {directions['unknown']:,}

| Service | Messages |
| --- | ---: |
{markdown_table_rows(services)}

## Participants and chats

- Handle rows: {participants['handleRows']:,}
- Distinct nonempty handle values: {participants['distinctHandleValues']:,}
- Chats: {participants['chatRows']:,}
- Chat/handle links: {participants['chatHandleLinks']:,}
- Chat/message links: {participants['chatMessageLinks']:,}
- Top handle-linked counts are retained only in the ignored JSON.

## Attachments

- Attachment metadata rows: {attachments['metadataRows']:,}
- Message/attachment links: {attachments['attachmentLinks']:,}
- Unique referenced files present: {attachments['presentFileCount']:,}
- Unique referenced files missing: {attachments['missingFileCount']:,}
- Metadata rows without a usable snapshot path: {attachments['metadataRowsWithoutUsablePath']:,}
- Bytes physically present across unique referenced files: {attachments['presentBytes']:,}

## Deleted/orphan indicators

- Possible orphan message rows: {orphans['possibleOrphanMessageRows'] if orphans['possibleOrphanMessageRows'] is not None else 'unavailable'}
- Total marked cells in deletion/recovery-named columns: {indicators['markedCellCount']:,}

{marker_lines}

{related_table_lines}

## Warnings

{warnings}

## Next decision

{inventory['nextDecision']}
"""


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Inventory a complete macOS Messages snapshot without reading "
            "message bodies or attachment contents."
        )
    )
    parser.add_argument(
        "--database",
        type=Path,
        default=DEFAULT_DATABASE_PATH,
        help=f"Messages SQLite database (default: {DEFAULT_DATABASE_PATH})",
    )
    parser.add_argument(
        "--top",
        type=int,
        default=20,
        help="Number of private top-handle rows to retain in JSON (1-500).",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=DEFAULT_OUTPUT_PATH,
        help=f"Ignored private JSON output (default: {DEFAULT_OUTPUT_PATH})",
    )
    parser.add_argument(
        "--summary",
        type=Path,
        default=DEFAULT_SUMMARY_PATH,
        help=f"Ignored private Markdown output (default: {DEFAULT_SUMMARY_PATH})",
    )
    return parser


def main(arguments: Iterable[str] | None = None) -> int:
    parser = build_parser()
    options = parser.parse_args(arguments)
    try:
        inventory = inventory_snapshot(options.database, options.top)
        summary = render_summary(inventory)
        atomic_write_json(options.output, inventory)
        atomic_write_text(options.summary, summary)
    except (FileNotFoundError, RuntimeError, sqlite3.DatabaseError, ValueError) as error:
        print(f"iMessage inventory stopped: {error}", file=sys.stderr)
        return 2
    messages = inventory["messages"]
    participants = inventory["participants"]
    attachments = inventory["attachments"]
    print(
        json.dumps(
            {
                "database": repository_display_path(options.database),
                "messageRows": messages["totalRows"],
                "sent": messages["directionCounts"]["sent"],
                "received": messages["directionCounts"]["received"],
                "distinctHandles": participants["distinctHandleValues"],
                "chats": participants["chatRows"],
                "attachmentMetadataRows": attachments["metadataRows"],
                "presentAttachmentFiles": attachments["presentFileCount"],
                "missingAttachmentFiles": attachments["missingFileCount"],
                "output": repository_display_path(options.output),
                "summary": repository_display_path(options.summary),
                "sourceSnapshotHashMatch": inventory[
                    "sourceSnapshotIntegrity"
                ]["matches"],
                "messageBodiesRead": False,
                "attachmentContentsRead": False,
                "databaseOpenedReadOnly": True,
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
