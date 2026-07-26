import ast
import hashlib
import importlib.util
import json
import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock


MODULE_PATH = (
    Path(__file__).resolve().parents[2]
    / "scripts"
    / "imessage_inventory.py"
)
SPEC = importlib.util.spec_from_file_location(
    "imessage_inventory",
    MODULE_PATH,
)
assert SPEC is not None and SPEC.loader is not None
imessage_inventory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(imessage_inventory)

APPLE_EPOCH = datetime(2001, 1, 1, tzinfo=timezone.utc)


def apple_nanoseconds(value):
    return int((value - APPLE_EPOCH).total_seconds() * 1_000_000_000)


def file_sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def create_fixture(root):
    snapshot = root / "Messages"
    attachments = snapshot / "Attachments" / "fictional"
    attachments.mkdir(parents=True)
    present_attachment = attachments / "present.bin"
    present_attachment.write_bytes(b"abcde")
    database = snapshot / "chat.db"
    connection = sqlite3.connect(database)
    connection.executescript(
        """
        CREATE TABLE handle (
          ROWID INTEGER PRIMARY KEY,
          id TEXT,
          service TEXT
        );
        CREATE TABLE chat (
          ROWID INTEGER PRIMARY KEY,
          guid TEXT
        );
        CREATE TABLE message (
          ROWID INTEGER PRIMARY KEY,
          guid TEXT,
          text TEXT,
          attributedBody BLOB,
          date INTEGER,
          is_from_me INTEGER,
          service TEXT,
          handle_id INTEGER,
          date_deleted INTEGER,
          recoverable_marker INTEGER
        );
        CREATE TABLE chat_message_join (
          chat_id INTEGER,
          message_id INTEGER
        );
        CREATE TABLE chat_handle_join (
          chat_id INTEGER,
          handle_id INTEGER
        );
        CREATE TABLE attachment (
          ROWID INTEGER PRIMARY KEY,
          filename TEXT,
          transfer_name TEXT
        );
        CREATE TABLE message_attachment_join (
          message_id INTEGER,
          attachment_id INTEGER
        );
        CREATE TABLE deleted_messages (
          ROWID INTEGER PRIMARY KEY
        );
        """
    )
    connection.executemany(
        "INSERT INTO handle(ROWID, id, service) VALUES (?, ?, ?)",
        [
            (1, "fictional-one@example.invalid", "iMessage"),
            (2, "+15550000102", "SMS"),
        ],
    )
    connection.executemany(
        "INSERT INTO chat(ROWID, guid) VALUES (?, ?)",
        [(1, "fictional-chat-1"), (2, "fictional-chat-2")],
    )
    dates = [
        datetime(2020, 1, 2, 3, 4, 5, tzinfo=timezone.utc),
        datetime(2021, 2, 3, 4, 5, 6, tzinfo=timezone.utc),
        datetime(2022, 3, 4, 5, 6, 7, tzinfo=timezone.utc),
        datetime(2023, 4, 5, 6, 7, 8, tzinfo=timezone.utc),
        datetime(2024, 5, 6, 7, 8, 9, tzinfo=timezone.utc),
    ]
    rows = [
        (1, "fixture-1", "PRIVATE BODY ONE", b"PRIVATE BLOB ONE", apple_nanoseconds(dates[0]), 0, "iMessage", 1, 0, 0),
        (2, "fixture-2", "PRIVATE BODY TWO", b"PRIVATE BLOB TWO", apple_nanoseconds(dates[1]), 1, "iMessage", 1, 0, 0),
        (3, "fixture-3", "PRIVATE BODY THREE", b"PRIVATE BLOB THREE", apple_nanoseconds(dates[2]), 0, "SMS", 2, 0, 0),
        (4, "fixture-4", "PRIVATE BODY FOUR", b"PRIVATE BLOB FOUR", apple_nanoseconds(dates[3]), 1, "RCS", 2, apple_nanoseconds(dates[4]), 1),
        (5, "fixture-5", "ORPHAN PRIVATE BODY", b"ORPHAN PRIVATE BLOB", apple_nanoseconds(dates[4]), 0, "iMessage", 1, 0, 0),
    ]
    connection.executemany(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows,
    )
    connection.executemany(
        "INSERT INTO chat_message_join(chat_id, message_id) VALUES (?, ?)",
        [(1, 1), (1, 2), (2, 3), (2, 4)],
    )
    connection.executemany(
        "INSERT INTO chat_handle_join(chat_id, handle_id) VALUES (?, ?)",
        [(1, 1), (2, 2)],
    )
    connection.executemany(
        "INSERT INTO attachment(ROWID, filename, transfer_name) VALUES (?, ?, ?)",
        [
            (
                1,
                "~/Library/Messages/Attachments/fictional/present.bin",
                "private-present-name.bin",
            ),
            (
                2,
                "~/Library/Messages/Attachments/fictional/missing.bin",
                "private-missing-name.bin",
            ),
            (3, None, "private-no-path-name.bin"),
        ],
    )
    connection.executemany(
        "INSERT INTO message_attachment_join(message_id, attachment_id) VALUES (?, ?)",
        [(1, 1), (3, 2)],
    )
    connection.execute("INSERT INTO deleted_messages(ROWID) VALUES (1)")
    connection.commit()
    connection.close()
    return database, present_attachment, dates


class IMessageInventoryTests(unittest.TestCase):
    def test_read_only_open_enforces_query_only(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            connection = imessage_inventory.open_database_readonly(database)
            try:
                self.assertEqual(
                    connection.execute("PRAGMA query_only").fetchone()[0],
                    1,
                )
                with self.assertRaises(sqlite3.OperationalError):
                    connection.execute(
                        "INSERT INTO chat(ROWID, guid) VALUES (9, 'blocked')"
                    )
            finally:
                connection.close()

    def test_inventory_counts_dates_services_handles_and_orphans(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, dates = create_fixture(Path(directory))
            inventory = imessage_inventory.inventory_snapshot(database, top=2)
            self.assertEqual(inventory["messages"]["totalRows"], 5)
            self.assertEqual(
                inventory["messages"]["directionCounts"],
                {"sent": 2, "received": 3, "unknown": 0},
            )
            self.assertEqual(
                inventory["messages"]["serviceCounts"],
                {"iMessage": 3, "RCS": 1, "SMS": 1},
            )
            self.assertEqual(
                inventory["messages"]["dates"]["timestampUnit"],
                "nanoseconds",
            )
            self.assertEqual(
                inventory["messages"]["dates"]["earliestStoredDate"],
                dates[0].isoformat().replace("+00:00", "Z"),
            )
            self.assertEqual(
                inventory["messages"]["dates"]["latestStoredDate"],
                dates[-1].isoformat().replace("+00:00", "Z"),
            )
            self.assertEqual(
                inventory["participants"]["distinctHandleValues"],
                2,
            )
            self.assertEqual(inventory["participants"]["chatRows"], 2)
            self.assertEqual(
                inventory["participants"]["chatHandleLinks"],
                2,
            )
            self.assertEqual(
                inventory["participants"]["chatMessageLinks"],
                4,
            )
            self.assertEqual(
                inventory["orphans"]["possibleOrphanMessageRows"],
                1,
            )
            proof = inventory["sourceSnapshotIntegrity"]
            self.assertEqual(proof["algorithm"], "SHA-256")
            self.assertTrue(proof["matches"])
            self.assertFalse(inventory["scope"]["sourceSnapshotModified"])
            self.assertEqual(
                [row["logicalFileName"] for row in proof["files"]],
                ["chat.db", "chat.db-wal", "chat.db-shm"],
            )

    def test_apple_timestamp_units_convert_safely(self):
        target = datetime(2025, 6, 7, 8, 9, 10, tzinfo=timezone.utc)
        seconds = int((target - APPLE_EPOCH).total_seconds())
        cases = [
            ("seconds", seconds, 1),
            ("milliseconds", seconds * 1_000, 1_000),
            ("microseconds", seconds * 1_000_000, 1_000_000),
            ("nanoseconds", seconds * 1_000_000_000, 1_000_000_000),
        ]
        for expected_unit, value, expected_divisor in cases:
            with self.subTest(unit=expected_unit):
                unit, divisor = (
                    imessage_inventory.detect_apple_timestamp_unit(value)
                )
                self.assertEqual((unit, divisor), (expected_unit, expected_divisor))
                self.assertEqual(
                    imessage_inventory.apple_timestamp_to_iso(value, divisor),
                    target.isoformat().replace("+00:00", "Z"),
                )

    def test_attachment_inventory_uses_metadata_only(self):
        with tempfile.TemporaryDirectory() as directory:
            database, attachment, _dates = create_fixture(Path(directory))
            original_read_bytes = Path.read_bytes

            def guarded_read_bytes(path):
                if path == attachment:
                    raise AssertionError("attachment content was read")
                return original_read_bytes(path)

            with mock.patch.object(Path, "read_bytes", guarded_read_bytes):
                inventory = imessage_inventory.inventory_snapshot(database)
            result = inventory["attachments"]
            self.assertEqual(result["metadataRows"], 3)
            self.assertEqual(result["attachmentLinks"], 2)
            self.assertEqual(result["metadataRowsWithPresentFile"], 1)
            self.assertEqual(result["metadataRowsWithMissingFile"], 1)
            self.assertEqual(result["metadataRowsWithoutUsablePath"], 1)
            self.assertEqual(result["presentFileCount"], 1)
            self.assertEqual(result["missingFileCount"], 1)
            self.assertEqual(result["presentBytes"], 5)

    def test_deleted_related_columns_are_optional_and_aggregate_only(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            inventory = imessage_inventory.inventory_snapshot(database)
            indicators = inventory["deletedOrRecoverableIndicators"]
            names = {
                (row["table"], row["column"])
                for row in indicators["columns"]
            }
            self.assertIn(("message", "date_deleted"), names)
            self.assertIn(("message", "recoverable_marker"), names)
            self.assertEqual(indicators["markedCellCount"], 2)
            self.assertEqual(
                indicators["relatedTables"],
                [{"table": "deleted_messages", "rowCount": 1}],
            )

    def test_deleted_related_inventory_accepts_schema_without_markers(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            connection = imessage_inventory.open_database_readonly(database)
            try:
                indicators = (
                    imessage_inventory.deleted_related_inventory(
                        connection,
                        {"message": {"date": "INTEGER"}},
                    )
                )
            finally:
                connection.close()
            self.assertEqual(indicators["columns"], [])
            self.assertEqual(indicators["relatedTables"], [])
            self.assertEqual(indicators["markedCellCount"], 0)

    def test_outputs_omit_bodies_attachment_names_and_absolute_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database, _attachment, _dates = create_fixture(root)
            output = root / "working" / "imessage-inventory.json"
            summary = root / "working" / "imessage-inventory-summary.md"
            result = imessage_inventory.main(
                [
                    "--database",
                    str(database),
                    "--output",
                    str(output),
                    "--summary",
                    str(summary),
                    "--top",
                    "2",
                ]
            )
            self.assertEqual(result, 0)
            persisted = output.read_text(encoding="utf-8")
            markdown = summary.read_text(encoding="utf-8")
            for private_value in [
                "PRIVATE BODY",
                "PRIVATE BLOB",
                "private-present-name.bin",
                "private-missing-name.bin",
                "private-no-path-name.bin",
            ]:
                self.assertNotIn(private_value, persisted)
                self.assertNotIn(private_value, markdown)
            self.assertNotIn(str(root), persisted)
            self.assertNotIn(str(root), markdown)
            self.assertEqual(
                json.loads(persisted)["scope"]["messageBodiesRead"],
                False,
            )
            scope = json.loads(persisted)["scope"]
            self.assertFalse(scope["messageBodyColumnsSelected"])
            self.assertFalse(scope["messageBodiesDecoded"])
            self.assertTrue(scope["attachmentFilenamesReadTransiently"])
            self.assertFalse(scope["attachmentNamesPersisted"])
            self.assertFalse(scope["attachmentPathsPersisted"])
            self.assertFalse(scope["identityMergePerformed"])
            self.assertFalse(scope["messageRecoveryPerformed"])
            self.assertIn("## Source snapshot integrity", markdown)
            self.assertIn("## Messages coverage", markdown)
            self.assertIn("## Services and direction", markdown)
            self.assertIn("## Participants and chats", markdown)
            self.assertIn("## Attachments", markdown)
            self.assertIn("## Deleted/orphan indicators", markdown)
            self.assertIn("## Warnings", markdown)
            self.assertIn("## Next decision", markdown)
            self.assertEqual(output.stat().st_mode & 0o777, 0o600)

    def test_database_remains_byte_identical(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            before = file_sha256(database)
            imessage_inventory.inventory_snapshot(database)
            after = file_sha256(database)
            self.assertEqual(before, after)

    def test_database_wal_and_shm_remain_byte_identical(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            writer = sqlite3.connect(database)
            try:
                writer.execute("PRAGMA journal_mode = WAL")
                writer.execute("PRAGMA wal_autocheckpoint = 0")
                writer.execute(
                    "INSERT INTO message("
                    "ROWID, guid, text, attributedBody, date, is_from_me, "
                    "service, handle_id, date_deleted, recoverable_marker"
                    ") VALUES (99, 'wal-fixture', 'PRIVATE WAL BODY', "
                    "NULL, 1, 1, 'iMessage', 1, 0, 0)"
                )
                writer.commit()
                files = [
                    database,
                    database.with_name("chat.db-wal"),
                    database.with_name("chat.db-shm"),
                ]
                self.assertTrue(all(path.is_file() for path in files))
                before = {path.name: file_sha256(path) for path in files}
                inventory = imessage_inventory.inventory_snapshot(database)
                after = {path.name: file_sha256(path) for path in files}
                self.assertEqual(before, after)
                self.assertTrue(
                    inventory["scope"]["temporarySQLiteCopyUsed"]
                )
                self.assertFalse(
                    inventory["scope"]["sourceSnapshotModified"]
                )
                proof = inventory["sourceSnapshotIntegrity"]
                self.assertTrue(proof["matches"])
                self.assertTrue(all(row["matches"] for row in proof["files"]))
                self.assertTrue(
                    all(
                        row["before"]["sha256"] == row["after"]["sha256"]
                        for row in proof["files"]
                    )
                )
            finally:
                writer.close()

    def test_missing_optional_wal_and_shm_are_stable_absent_state(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            inventory = imessage_inventory.inventory_snapshot(database)
            proof = inventory["sourceSnapshotIntegrity"]
            optional = proof["files"][1:]
            self.assertTrue(proof["matches"])
            for row in optional:
                self.assertEqual(
                    row["before"],
                    {"present": False, "sha256": None},
                )
                self.assertEqual(row["after"], row["before"])
                self.assertTrue(row["matches"])

    def test_changed_source_bytes_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            database, _attachment, _dates = create_fixture(Path(directory))
            original_quick_check = imessage_inventory.quick_check

            def mutate_source(connection):
                result = original_quick_check(connection)
                with database.open("ab") as source:
                    source.write(b"changed-after-staging")
                return result

            with mock.patch.object(
                imessage_inventory,
                "quick_check",
                mutate_source,
            ):
                with self.assertRaises(
                    imessage_inventory.SourceSnapshotChangedError
                ):
                    imessage_inventory.inventory_snapshot(database)

    def test_changed_source_presence_fails_closed(self):
        for transition in ("appeared", "disappeared"):
            with self.subTest(transition=transition):
                with tempfile.TemporaryDirectory() as directory:
                    database, _attachment, _dates = create_fixture(
                        Path(directory)
                    )
                    wal = database.with_name("chat.db-wal")
                    original_quick_check = imessage_inventory.quick_check
                    original_source_state = (
                        imessage_inventory.source_snapshot_state
                    )

                    def change_wal(connection):
                        result = original_quick_check(connection)
                        wal.write_bytes(b"appeared-after-staging")
                        return result

                    def capture_then_remove(path):
                        state = original_source_state(path)
                        if wal.exists():
                            wal.unlink()
                        return state

                    if transition == "appeared":
                        patcher = mock.patch.object(
                            imessage_inventory,
                            "quick_check",
                            change_wal,
                        )
                    else:
                        wal.write_bytes(b"present-before-staging")
                        patcher = mock.patch.object(
                            imessage_inventory,
                            "source_snapshot_state",
                            side_effect=[
                                capture_then_remove(database),
                                original_source_state(database),
                            ],
                        )
                    with patcher:
                        with self.assertRaises(
                            imessage_inventory.SourceSnapshotChangedError
                        ):
                            imessage_inventory.inventory_snapshot(database)

    def test_cli_mismatch_preserves_existing_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database, _attachment, _dates = create_fixture(root)
            output = root / "inventory.json"
            summary = root / "inventory.md"
            output.write_text("existing-json\n", encoding="utf-8")
            summary.write_text("existing-summary\n", encoding="utf-8")
            original_quick_check = imessage_inventory.quick_check

            def mutate_source(connection):
                result = original_quick_check(connection)
                with database.open("ab") as source:
                    source.write(b"changed-during-cli")
                return result

            with mock.patch.object(
                imessage_inventory,
                "quick_check",
                mutate_source,
            ):
                result = imessage_inventory.main(
                    [
                        "--database",
                        str(database),
                        "--output",
                        str(output),
                        "--summary",
                        str(summary),
                    ]
                )
            self.assertEqual(result, 2)
            self.assertEqual(
                output.read_text(encoding="utf-8"),
                "existing-json\n",
            )
            self.assertEqual(
                summary.read_text(encoding="utf-8"),
                "existing-summary\n",
            )

    def test_missing_database_stops_without_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / "inventory.json"
            summary = root / "inventory.md"
            result = imessage_inventory.main(
                [
                    "--database",
                    str(root / "missing.db"),
                    "--output",
                    str(output),
                    "--summary",
                    str(summary),
                ]
            )
            self.assertEqual(result, 2)
            self.assertFalse(output.exists())
            self.assertFalse(summary.exists())

    def test_source_has_no_network_body_or_attachment_content_queries(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        tree = ast.parse(source)
        imports = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imports.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imports.add(node.module.split(".")[0])
        self.assertTrue(
            imports.isdisjoint(
                {
                    "email",
                    "http",
                    "mailbox",
                    "requests",
                    "socket",
                    "urllib.request",
                    "zipfile",
                }
            )
        )
        self.assertNotIn('SELECT "text"', source)
        self.assertNotIn('SELECT "attributedBody"', source)
        self.assertNotIn("read_bytes()", source)
        self.assertNotIn("read_text()", source)
        self.assertIn("?mode=ro", source)
        self.assertIn("PRAGMA query_only = ON", source)


if __name__ == "__main__":
    unittest.main()
