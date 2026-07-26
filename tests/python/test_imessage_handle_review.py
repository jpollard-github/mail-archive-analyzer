import gzip
import hashlib
import importlib.util
import io
import json
import os
import re
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock


SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
MODULE_PATH = SCRIPTS / "imessage_handle_review.py"
SPEC = importlib.util.spec_from_file_location(
    "imessage_handle_review",
    MODULE_PATH,
)
assert SPEC is not None and SPEC.loader is not None
review_tool = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(review_tool)

APPLE_EPOCH = datetime(2001, 1, 1, tzinfo=timezone.utc)


def apple_nanoseconds(value):
    return int((value - APPLE_EPOCH).total_seconds() * 1_000_000_000)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024):
            digest.update(chunk)
    return digest.hexdigest()


def create_fixture(root):
    snapshot = root / "Messages"
    snapshot.mkdir(parents=True)
    database = snapshot / "chat.db"
    connection = sqlite3.connect(database)
    connection.executescript(
        """
        CREATE TABLE handle (
          ROWID INTEGER PRIMARY KEY,
          id TEXT,
          service TEXT
        );
        CREATE TABLE message (
          ROWID INTEGER PRIMARY KEY,
          text TEXT,
          attributedBody BLOB,
          date INTEGER,
          is_from_me INTEGER,
          handle_id INTEGER
        );
        CREATE TABLE chat (
          ROWID INTEGER PRIMARY KEY
        );
        CREATE TABLE chat_handle_join (
          chat_id INTEGER,
          handle_id INTEGER
        );
        CREATE TABLE chat_message_join (
          chat_id INTEGER,
          message_id INTEGER
        );
        """
    )
    handles = [
        (1, "+1 (202) 555-0101", "iMessage"),
        (2, "casey@example.invalid", "iMessage"),
        (3, "55555", "SMS"),
        (4, "fictional-service", "SMS"),
    ]
    connection.executemany(
        "INSERT INTO handle(ROWID, id, service) VALUES (?, ?, ?)",
        handles,
    )
    dates = [
        datetime(2020, 1, 1, tzinfo=timezone.utc),
        datetime(2020, 2, 1, tzinfo=timezone.utc),
        datetime(2021, 3, 1, tzinfo=timezone.utc),
        datetime(2021, 4, 1, tzinfo=timezone.utc),
        datetime(2022, 5, 1, tzinfo=timezone.utc),
    ]
    messages = [
        (1, "FICTIONAL BODY A", b"FICTIONAL BLOB A", apple_nanoseconds(dates[0]), 0, 1),
        (2, "FICTIONAL BODY B", b"FICTIONAL BLOB B", apple_nanoseconds(dates[1]), 1, 1),
        (3, "FICTIONAL BODY C", b"FICTIONAL BLOB C", apple_nanoseconds(dates[2]), 0, 2),
        (4, "FICTIONAL BODY D", b"FICTIONAL BLOB D", apple_nanoseconds(dates[3]), 0, 2),
        (5, "FICTIONAL BODY E", b"FICTIONAL BLOB E", apple_nanoseconds(dates[4]), 1, 4),
    ]
    connection.executemany(
        "INSERT INTO message VALUES (?, ?, ?, ?, ?, ?)",
        messages,
    )
    connection.executemany(
        "INSERT INTO chat(ROWID) VALUES (?)",
        [(1,), (2,)],
    )
    connection.executemany(
        "INSERT INTO chat_handle_join VALUES (?, ?)",
        [(1, 1), (2, 2), (2, 3)],
    )
    connection.executemany(
        "INSERT INTO chat_message_join VALUES (?, ?)",
        [(1, 1), (1, 2), (2, 3), (2, 4), (2, 5)],
    )
    connection.commit()
    connection.close()
    return database


def read_evidence(database):
    evidence, integrity = review_tool.read_snapshot(database)
    return evidence, integrity


def person():
    return {
        "personId": "person-fictional",
        "displayName": "Fictional Casey",
        "addressKeys": ["casey@example.invalid"],
        "personOrigin": "human-context",
        "addressSource": "user-supplied context",
    }


def empty_integrity():
    return {
        "algorithm": "SHA-256",
        "matches": True,
        "files": [],
    }


class IMessageHandleReviewTests(unittest.TestCase):
    def test_default_exception_queue_skips_exact_unique_macos_contact_matches(self):
        rows = [
            {
                "rawHandle": "unique@example.invalid",
                "matchCategory": "exact-unique-macos-contact",
            },
            {
                "rawHandle": "ambiguous@example.invalid",
                "matchCategory": "exact-ambiguous-macos-contact",
            },
            {
                "rawHandle": "unmatched@example.invalid",
                "matchCategory": "no-macos-contact-match",
            },
        ]
        self.assertEqual(
            [
                row["matchCategory"]
                for row in review_tool.exception_rows(rows)
            ],
            [
                "exact-ambiguous-macos-contact",
                "no-macos-contact-match",
            ],
        )
        self.assertEqual(len(review_tool.exception_rows(rows, True)), 3)

    def test_queue_uses_all_handles_and_prioritizes_direct_then_one_to_one(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, _integrity = read_evidence(database)
            self.assertEqual(len(evidence), 4)
            review = review_tool.new_review(empty_integrity())
            queue = review_tool.queue_unreviewed(evidence, review)
            self.assertEqual(
                [row["handleKind"] for row in queue],
                ["phone", "email", "other", "short-code-or-service"],
            )
            review["decisions"].append(
                review_tool.make_classification_decision(
                    queue[0],
                    "unknown",
                )
            )
            self.assertEqual(len(review_tool.queue_unreviewed(evidence, review)), 3)

    def test_aggregate_counts_dates_years_and_chat_semantics_reconcile(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, _integrity = read_evidence(database)
            by_kind = {row["handleKind"]: row for row in evidence}
            phone = by_kind["phone"]
            self.assertEqual(phone["directMessageRows"], 2)
            self.assertEqual(phone["directSentRows"], 1)
            self.assertEqual(phone["directReceivedRows"], 1)
            self.assertEqual(phone["chatLinkedMessageRows"], 2)
            self.assertEqual(phone["oneToOneChatMessageRows"], 2)
            self.assertEqual(phone["groupChatMessageRows"], 0)
            self.assertEqual(phone["associatedChatCount"], 1)
            self.assertEqual(phone["yearlyDistribution"], {"2020": 2})
            email = by_kind["email"]
            self.assertEqual(email["chatLinkedMessageRows"], 3)
            self.assertEqual(email["groupChatMessageRows"], 3)
            self.assertEqual(email["associatedChatCount"], 1)
            self.assertTrue(email["firstObservedDate"].startswith("2021-"))
            self.assertTrue(email["lastObservedDate"].startswith("2022-"))

    def test_source_never_selects_bodies_or_accesses_attachments_or_network(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        self.assertNotIn('SELECT "text"', source)
        self.assertNotIn('SELECT m."text"', source)
        self.assertNotIn('SELECT "attributedBody"', source)
        self.assertNotRegex(source, r'FROM\s+"attachment"')
        self.assertNotRegex(source, r'JOIN\s+"attachment"')
        self.assertNotIn("message_attachment_join", source)
        for prohibited in (
            "requests",
            "socket",
            "urllib.request",
            "http.client",
        ):
            self.assertNotIn(f"import {prohibited}", source)

    def test_exact_email_equality_is_suggestion_only_until_confirmed(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, _integrity = read_evidence(database)
            exact = review_tool.build_exact_email_index([person()])
            enriched = review_tool.enrich_evidence(evidence, exact, {})
            email = next(row for row in enriched if row["handleKind"] == "email")
            self.assertEqual(len(email["exactEmailSuggestions"]), 1)
            review = review_tool.new_review(empty_integrity())
            self.assertEqual(review["decisions"], [])
            decision = review_tool.make_mapped_decision(email, person())
            self.assertEqual(decision["emailCorrelationKind"], "exact-email-handle")

    def test_person_mediated_phone_correlation_requires_mapped_decision(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, _integrity = read_evidence(database)
            phone = next(row for row in evidence if row["handleKind"] == "phone")
            decision = review_tool.make_mapped_decision(phone, person())
            self.assertEqual(decision["emailCorrelationKind"], "person-mediated")
            self.assertIn(
                "human-confirmed person-mediated correlation",
                decision["evidenceProvenance"],
            )

    def test_contact_suggestions_remain_source_separated_and_cautious(self):
        records = [
            {
                "source": "outlookContacts",
                "recordId": "outlook-contact-fictional-1",
                "displayName": "Fictional Service",
                "emailAddressKeys": [
                    "casey@example.invalid",
                    "shared@example.invalid",
                ],
                "phones": [
                    {
                        "keys": review_tool.phone_comparison_keys(
                            "+1 (202) 555-0101"
                        )
                    },
                    {
                        "keys": review_tool.phone_comparison_keys(
                            "+1 (202) 555-0102"
                        )
                    },
                ],
                "cautions": [
                    "multiple-phone-values",
                    "multiple-email-values",
                    "service-indicator",
                ],
            },
            {
                "source": "gmailContacts",
                "recordId": "gmail-contact-fictional-1",
                "displayName": "Fictional Casey",
                "emailAddressKeys": ["casey@example.invalid"],
                "phones": [
                    {
                        "keys": review_tool.phone_comparison_keys(
                            "202-555-0101"
                        )
                    }
                ],
                "cautions": [],
            },
        ]
        index = review_tool.build_contact_index(records)
        suggestions = index["+12025550101"]
        self.assertEqual(
            {row["source"] for row in suggestions},
            {"outlookContacts", "gmailContacts"},
        )
        self.assertTrue(
            all(
                "phone-appears-in-multiple-contact-records"
                in row["cautions"]
                for row in suggestions
            )
        )
        self.assertTrue(
            all(
                "contradictory-contact-display-names" in row["cautions"]
                for row in suggestions
            )
        )
        decision = review_tool.make_mapped_decision(
            {
                "rawHandle": "+1 (202) 555-0101",
                "normalizedHandleKey": "+12025550101",
                "handleKind": "phone",
            },
            person(),
            contact_suggestion=suggestions[0],
        )
        self.assertEqual(
            decision["emailCorrelationKind"],
            "contact-record-human-confirmed",
        )

    def test_contact_stream_loader_reads_minimum_identity_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outlook = root / "outlook.ndjson.gz"
            gmail = root / "gmail.ndjson.gz"
            with gzip.open(outlook, "wt", encoding="utf-8") as target:
                target.write(
                    json.dumps(
                        {
                            "stableSourceIdentity": "outlook-fictional-1",
                            "displayName": "Fictional Shared Service",
                            "emailAddresses": [
                                {
                                    "address": "shared@example.invalid",
                                    "type": "work",
                                },
                                {
                                    "address": "casey@example.invalid",
                                    "type": "other",
                                },
                            ],
                            "phoneNumbers": [
                                {
                                    "value": "+1 (202) 555-0101",
                                    "sourceField": "work",
                                },
                                {
                                    "value": "+1 (202) 555-0102",
                                    "sourceField": "home",
                                },
                            ],
                            "organization": "Fictional Organization",
                            "title": "Shared Role",
                            "groupsOrCategories": ["Fictional Household"],
                            "notes": "PROHIBITED NOTE VALUE",
                            "urls": ["https://example.invalid/private"],
                            "postalAddress": "PROHIBITED ADDRESS VALUE",
                        }
                    )
                    + "\n"
                )
            with gzip.open(gmail, "wt", encoding="utf-8") as target:
                target.write(
                    json.dumps(
                        {
                            "stableSourceIdentity": "gmail-fictional-1",
                            "displayName": "Fictional Casey",
                            "emailAddresses": [
                                {"address": "casey@example.invalid"}
                            ],
                            "phoneNumbers": [
                                {"value": "202-555-0101"}
                            ],
                            "organization": "",
                            "title": "",
                            "groupsOrCategories": [],
                        }
                    )
                    + "\n"
                )
            records, availability = review_tool.load_contact_records(
                {
                    "outlookContacts": outlook,
                    "gmailContacts": gmail,
                }
            )
            self.assertEqual(len(records), 2)
            self.assertTrue(all(availability.values()))
            serialized = json.dumps(records)
            self.assertNotIn("PROHIBITED", serialized)
            outlook_record = next(
                row for row in records if row["source"] == "outlookContacts"
            )
            for caution in (
                "multiple-phone-values",
                "multiple-email-values",
                "organization-indicator",
                "shared-indicator",
                "role-indicator",
                "household-indicator",
            ):
                self.assertIn(caution, outlook_record["cautions"])

    def test_no_name_frequency_or_fuzzy_correlation_is_created(self):
        evidence = [
            {
                "rawHandle": "Fictional Casey",
                "normalizedHandleKey": "fictional casey",
                "handleKind": "other",
            }
        ]
        exact = review_tool.build_exact_email_index([person()])
        enriched = review_tool.enrich_evidence(evidence, exact, {})
        self.assertEqual(enriched[0]["exactEmailSuggestions"], [])
        self.assertEqual(enriched[0]["contactSuggestions"], [])

    def test_interactive_decision_saves_atomically_and_resumes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = create_fixture(root)
            evidence, integrity = read_evidence(database)
            evidence = review_tool.enrich_evidence(evidence, {}, {})
            review = review_tool.new_review(integrity)
            decisions = root / "private" / "map.json"
            summary = root / "working" / "summary.md"
            answers = iter(["8", "y", "11"])
            output = []
            review_tool.run_interactive(
                evidence,
                review,
                integrity,
                [],
                decisions,
                summary,
                False,
                lambda _prompt: next(answers),
                output.append,
            )
            loaded, existed = review_tool.load_review(decisions, integrity)
            self.assertTrue(existed)
            self.assertEqual(len(loaded["decisions"]), 1)
            self.assertEqual(loaded["decisions"][0]["status"], "unknown")
            self.assertEqual(len(review_tool.queue_unreviewed(evidence, loaded)), 3)
            self.assertFalse(
                any(path.suffix == ".tmp" for path in decisions.parent.iterdir())
            )
            self.assertTrue(summary.is_file())

    def test_backup_precedes_first_edit_of_existing_file(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = create_fixture(root)
            evidence, integrity = read_evidence(database)
            evidence = review_tool.enrich_evidence(evidence, {}, {})
            review = review_tool.new_review(integrity)
            decisions = root / "private" / "map.json"
            summary = root / "working" / "summary.md"
            review_tool.save_review(
                review,
                evidence,
                integrity,
                decisions,
                summary,
            )
            before = decisions.read_bytes()
            answers = iter(["9", "y", "11"])
            review_tool.run_interactive(
                evidence,
                review,
                integrity,
                [],
                decisions,
                summary,
                True,
                lambda _prompt: next(answers),
                lambda _value: None,
            )
            backups = list(decisions.parent.glob("map.backup-*.json"))
            self.assertEqual(len(backups), 1)
            self.assertEqual(backups[0].read_bytes(), before)

    def test_all_nonmapped_statuses_and_multiple_handles_per_person_work(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, integrity = read_evidence(database)
            review = review_tool.new_review(integrity)
            for row, status in zip(
                evidence,
                [
                    "service-or-organization",
                    "group-or-shared",
                    "unknown",
                    "deferred",
                ],
            ):
                review["decisions"].append(
                    review_tool.make_classification_decision(row, status)
                )
            self.assertEqual(
                {row["status"] for row in review["decisions"]},
                {
                    "service-or-organization",
                    "group-or-shared",
                    "unknown",
                    "deferred",
                },
            )
            mapped = review_tool.new_review(integrity)
            mapped["decisions"] = [
                review_tool.make_mapped_decision(evidence[0], person()),
                review_tool.make_mapped_decision(evidence[1], person()),
            ]
            self.assertEqual(
                {row["personId"] for row in mapped["decisions"]},
                {"person-fictional"},
            )

    def test_snapshot_database_wal_and_shm_remain_byte_identical(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            writer = sqlite3.connect(database)
            try:
                writer.execute("PRAGMA journal_mode = WAL")
                writer.execute("PRAGMA wal_autocheckpoint = 0")
                writer.execute(
                    "INSERT INTO message VALUES "
                    "(99, 'FICTIONAL WAL BODY', NULL, 1, 1, 1)"
                )
                writer.commit()
                files = [
                    database,
                    database.with_name("chat.db-wal"),
                    database.with_name("chat.db-shm"),
                ]
                self.assertTrue(all(path.is_file() for path in files))
                before = {path.name: sha256(path) for path in files}
                _evidence, integrity = read_evidence(database)
                after = {path.name: sha256(path) for path in files}
                self.assertEqual(before, after)
                self.assertTrue(integrity["matches"])
                self.assertTrue(
                    all(row["matches"] for row in integrity["files"])
                )
            finally:
                writer.close()

    def test_snapshot_byte_and_presence_change_fail_without_replacing_outputs(self):
        for change in ("bytes", "presence"):
            with self.subTest(change=change):
                with tempfile.TemporaryDirectory() as directory:
                    root = Path(directory)
                    database = create_fixture(root)
                    decisions = root / "map.json"
                    summary = root / "summary.md"
                    decisions.write_text("existing decisions\n", encoding="utf-8")
                    summary.write_text("existing summary\n", encoding="utf-8")
                    original_query = review_tool.query_handle_evidence

                    def mutate(connection):
                        result = original_query(connection)
                        if change == "bytes":
                            with database.open("ab") as source:
                                source.write(b"changed")
                        else:
                            database.with_name("chat.db-wal").write_bytes(
                                b"appeared"
                            )
                        return result

                    with mock.patch.object(
                        review_tool,
                        "query_handle_evidence",
                        mutate,
                    ):
                        result = review_tool.main(
                            [
                                "--status",
                                "--database",
                                str(database),
                                "--inventory",
                                str(root / "absent-inventory.json"),
                                "--human-context",
                                str(root / "absent-context.json"),
                                "--person-map",
                                str(root / "absent-map.json"),
                                "--outlook-contacts",
                                str(root / "absent-outlook.gz"),
                                "--gmail-contacts",
                                str(root / "absent-gmail.gz"),
                                "--decisions",
                                str(decisions),
                                "--summary",
                                str(summary),
                            ]
                        )
                    self.assertEqual(result, 2)
                    self.assertEqual(
                        decisions.read_text(encoding="utf-8"),
                        "existing decisions\n",
                    )
                    self.assertEqual(
                        summary.read_text(encoding="utf-8"),
                        "existing summary\n",
                    )

    def test_status_is_aggregate_only_reconciles_and_writes_private_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = create_fixture(root)
            inventory = root / "inventory.json"
            inventory.write_text(
                json.dumps(
                    {"participants": {"distinctHandleValues": 4}}
                ),
                encoding="utf-8",
            )
            human = root / "human.json"
            human.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "people": [
                            {
                                "id": "human-fictional",
                                "name": "Fictional Casey",
                                "knownEmailAddresses": [
                                    "casey@example.invalid"
                                ],
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            decisions = root / "private" / "map.json"
            summary = root / "working" / "summary.md"
            output = []
            result = review_tool.main(
                [
                    "--",
                    "--status",
                    "--database",
                    str(database),
                    "--inventory",
                    str(inventory),
                    "--matches",
                    str(root / "absent-matches.json"),
                    "--human-context",
                    str(human),
                    "--person-map",
                    str(root / "absent-map.json"),
                    "--outlook-contacts",
                    str(root / "absent-outlook.gz"),
                    "--gmail-contacts",
                    str(root / "absent-gmail.gz"),
                    "--decisions",
                    str(decisions),
                    "--summary",
                    str(summary),
                ],
                output_fn=output.append,
            )
            self.assertEqual(result, 0)
            payload = json.loads(output[-1])
            self.assertEqual(payload["totalHandles"], 4)
            self.assertEqual(payload["reviewedHandles"], 0)
            self.assertEqual(payload["unreviewedHandles"], 4)
            self.assertTrue(payload["inventoryHandleCountMatches"])
            serialized = output[-1]
            for private_value in (
                "+1 (202) 555-0101",
                "casey@example.invalid",
                "Fictional Casey",
            ):
                self.assertNotIn(private_value, serialized)
            self.assertTrue(decisions.is_file())
            self.assertTrue(summary.is_file())
            self.assertEqual(decisions.stat().st_mode & 0o777, 0o600)
            self.assertEqual(summary.stat().st_mode & 0o777, 0o600)
            self.assertEqual(decisions.parent.stat().st_mode & 0o777, 0o700)
            self.assertEqual(summary.parent.stat().st_mode & 0o777, 0o700)

    def test_summary_counts_reconcile_with_decisions(self):
        with tempfile.TemporaryDirectory() as directory:
            database = create_fixture(Path(directory))
            evidence, integrity = read_evidence(database)
            review = review_tool.new_review(integrity)
            review["decisions"] = [
                review_tool.make_mapped_decision(evidence[0], person()),
                review_tool.make_classification_decision(
                    evidence[1],
                    "deferred",
                ),
            ]
            summary = review_tool.render_summary(evidence, review)
            self.assertIn("- Total distinct handles: 4", summary)
            self.assertIn("- Reviewed: 2", summary)
            self.assertIn("- Unreviewed: 2", summary)
            self.assertIn("- Mapped people: 1", summary)
            self.assertIn("- Person-mediated correlations: 1", summary)
            self.assertIn("- Unresolved/deferred: 1", summary)

    def test_new_tracked_files_use_reserved_fictional_identifiers_only(self):
        email_pattern = re.compile(
            r"[\w.+-]+@(?:[\w-]+\.)+[A-Za-z]{2,63}"
        )
        phone_pattern = re.compile(
            r"(?:\+?1[\s().-]*)?202[\s().-]*555[\s.-]*01\d{2}"
        )
        allowed_domains = {
            "example.invalid",
            "example.test",
            "example.example",
            "example.com",
            "example.net",
            "example.org",
        }
        for path in (
            MODULE_PATH,
            Path(__file__),
        ):
            source = path.read_text(encoding="utf-8")
            for token in email_pattern.findall(source):
                self.assertIn(token.rsplit("@", 1)[1].lower(), allowed_domains)
            for token in phone_pattern.findall(source):
                digits = re.sub(r"\D", "", token)
                self.assertTrue(
                    digits.endswith(
                        tuple(f"20255501{suffix:02d}" for suffix in range(100))
                    )
                )


if __name__ == "__main__":
    unittest.main()
