import importlib.util
import json
import sqlite3
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock


SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
MODULE_PATH = SCRIPTS / "imessage_contact_match.py"
SPEC = importlib.util.spec_from_file_location("imessage_contact_match", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
tool = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tool)

APPLE_EPOCH = datetime(2001, 1, 1, tzinfo=timezone.utc)


def apple_ns(value):
    return int((value - APPLE_EPOCH).total_seconds() * 1_000_000_000)


def database_fixture(root):
    path = root / "Messages" / "chat.db"
    path.parent.mkdir()
    connection = sqlite3.connect(path)
    connection.executescript(
        """
        CREATE TABLE handle (ROWID INTEGER PRIMARY KEY, id TEXT, service TEXT);
        CREATE TABLE message (
          ROWID INTEGER PRIMARY KEY, date INTEGER, is_from_me INTEGER,
          handle_id INTEGER
        );
        CREATE TABLE chat (ROWID INTEGER PRIMARY KEY);
        CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER);
        CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER);
        """
    )
    handles = [
        (1, "+1 (202) 555-0101", "iMessage"),
        (2, "casey@example.invalid", "iMessage"),
        (3, "shared@example.invalid", "iMessage"),
        (4, "55555", "SMS"),
        (5, "nobody@example.invalid", "iMessage"),
    ]
    connection.executemany("INSERT INTO handle VALUES (?, ?, ?)", handles)
    now = apple_ns(datetime(2020, 1, 1, tzinfo=timezone.utc))
    connection.executemany(
        "INSERT INTO message VALUES (?, ?, ?, ?)",
        [
            (1, now, 0, 1),
            (2, now, 1, 1),
            (3, now, 0, 2),
            (4, now, 0, 3),
            (5, now, 0, 4),
            (6, now, 1, 5),
        ],
    )
    connection.executemany("INSERT INTO chat VALUES (?)", [(1,), (2,)])
    connection.executemany(
        "INSERT INTO chat_handle_join VALUES (?, ?)",
        [(1, 1), (2, 2), (2, 3)],
    )
    connection.executemany(
        "INSERT INTO chat_message_join VALUES (?, ?)",
        [(1, 1), (1, 2), (2, 3), (2, 4)],
    )
    connection.commit()
    connection.close()
    return path


def candidate(identifier, label):
    return {
        "canonicalContactId": identifier,
        "unifiedContactId": identifier,
        "displayLabel": label,
        "allEmailAddresses": [],
        "allPhoneNumbers": [],
        "matchingOccurrences": [
            {
                "normalizationRule": "exact-normalized-value",
                "equivalence": "exact-digit-equivalent",
            }
        ],
    }


def contact_index(path):
    entries = {
        "phone:+12025550101": {
            "unifiedCandidates": [candidate("contact-a", "Fictional Alpha")]
        },
        "phone:2025550101": {
            "unifiedCandidates": [candidate("contact-a", "Fictional Alpha")]
        },
        "email:casey@example.invalid": {
            "unifiedCandidates": [candidate("contact-b", "Fictional Casey")]
        },
        "email:shared@example.invalid": {
            "unifiedCandidates": [
                candidate("contact-c", "Fictional Shared One"),
                candidate("contact-d", "Fictional Shared Two"),
            ]
        },
    }
    value = {
        "version": 2,
        "normalization": {
            "email": "exact",
            "phone": "exact plus explicit US equivalence",
            "suffixMatching": False,
            "fuzzyMatching": False,
        },
        "entries": entries,
        "summary": {"canonicalContactCount": 4},
        "governance": {
            "canonicalSource": "staged-macos-vcard",
            "automaticMatchRule":
                "exact-unique-normalized-phone-or-email",
            "ambiguousMatchPolicy": "human-review",
            "manualOverridePrecedence": True,
        },
    }
    path.write_text(json.dumps(value), encoding="utf-8")


class IMessageContactMatchTests(unittest.TestCase):
    def test_exact_unique_ambiguous_unmatched_and_short_code_categories(self):
        evidence = [
            {"rawHandle": value, "handleKind": kind}
            for value, kind in (
                ("+1 (202) 555-0101", "phone"),
                ("casey@example.invalid", "email"),
                ("shared@example.invalid", "email"),
                ("nobody@example.invalid", "email"),
                ("55555", "short-code-or-service"),
            )
        ]
        entries_path = Path(tempfile.gettempdir()) / "unused"
        entries = {
            "phone:+12025550101": {
                "unifiedCandidates": [candidate("a", "Alpha")]
            },
            "phone:2025550101": {
                "unifiedCandidates": [candidate("a", "Alpha")]
            },
            "email:casey@example.invalid": {
                "unifiedCandidates": [candidate("b", "Casey")]
            },
            "email:shared@example.invalid": {
                "unifiedCandidates": [
                    candidate("c", "One"),
                    candidate("d", "Two"),
                ]
            },
        }
        categories = [
            tool.match_one(row, entries, {})["matchCategory"]
            for row in evidence
        ]
        self.assertEqual(
            categories,
            [
                "exact-unique-macos-contact",
                "exact-unique-macos-contact",
                "exact-ambiguous-macos-contact",
                "no-macos-contact-match",
                "non-contact-service-or-short-code",
            ],
        )

    def test_manual_override_wins_without_modifying_the_decision(self):
        evidence = {"rawHandle": "casey@example.invalid", "handleKind": "email"}
        decision = {
            "rawHandle": "casey@example.invalid",
            "status": "unknown",
            "personId": None,
            "personDisplayLabel": None,
            "personOrigin": None,
        }
        before = json.dumps(decision, sort_keys=True)
        result = tool.match_one(
            evidence,
            {
                "email:casey@example.invalid": {
                    "unifiedCandidates": [candidate("b", "Casey")]
                }
            },
            {"casey@example.invalid": decision},
        )
        self.assertEqual(result["matchCategory"], "manual-override")
        self.assertEqual(
            result["matchProvenance"]["outcome"], "manual-override"
        )
        self.assertTrue(
            result["matchProvenance"]["manualDecisionProvenance"][
                "precedenceApplied"
            ]
        )
        self.assertEqual(json.dumps(decision, sort_keys=True), before)

    def test_match_provenance_names_source_rule_key_kind_and_candidates(self):
        result = tool.match_one(
            {
                "rawHandle": "+1 (202) 555-0101",
                "handleKind": "phone",
            },
            {
                "phone:+12025550101": {
                    "unifiedCandidates": [
                        candidate("contact-a", "Fictional Alpha")
                    ]
                }
            },
            {},
        )
        provenance = result["matchProvenance"]
        self.assertEqual(
            provenance["sourceKind"], "staged-macos-vcard"
        )
        self.assertEqual(provenance["matchedValueKind"], "phone")
        self.assertEqual(provenance["candidateContactCount"], 1)
        self.assertEqual(
            provenance["outcome"], "automatic-exact-unique"
        )
        self.assertEqual(
            provenance["exactComparisonKeys"],
            ["phone:+12025550101"],
        )
        self.assertTrue(provenance["normalizationRules"])

    def test_run_reconciles_all_handles_and_reports_direct_and_chat_coverage(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = database_fixture(root)
            database_before = database.read_bytes()
            inventory = root / "inventory.json"
            inventory.write_text(
                json.dumps({"participants": {"distinctHandleValues": 5}}),
                encoding="utf-8",
            )
            index = root / "index.json"
            contact_index(index)
            output = root / "working" / "matches.json"
            summary = root / "working" / "summary.md"
            status = tool.run(
                database,
                inventory,
                index,
                root / "absent-decisions.json",
                output,
                summary,
            )
            self.assertEqual(status["totalHandles"], 5)
            self.assertTrue(status["inventoryHandleCountMatches"])
            self.assertEqual(
                status["categoryCounts"]["exact-unique-macos-contact"], 2
            )
            self.assertEqual(status["linkedHandleCoverage"]["linked"], 2)
            self.assertGreater(
                status["linkedDirectMessageCoverage"]["percent"], 0
            )
            self.assertFalse(status["outlookGmailContactMatchingUsed"])
            self.assertEqual(database.read_bytes(), database_before)
            result = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(result["version"], 2)
            self.assertEqual(
                result["governance"]["canonicalSource"],
                "staged-macos-vcard",
            )

    def test_source_mutation_fails_closed_without_replacing_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            database = database_fixture(root)
            inventory = root / "inventory.json"
            inventory.write_text(
                json.dumps({"participants": {"distinctHandleValues": 0}}),
                encoding="utf-8",
            )
            index = root / "index.json"
            contact_index(index)
            output = root / "matches.json"
            summary = root / "summary.md"
            output.write_text("existing output\n", encoding="utf-8")
            summary.write_text("existing summary\n", encoding="utf-8")
            with mock.patch.object(
                tool,
                "read_snapshot",
                return_value=([], {"matches": False, "files": []}),
            ):
                with self.assertRaises(RuntimeError):
                    tool.run(
                        database,
                        inventory,
                        index,
                        root / "absent.json",
                        output,
                        summary,
                    )
            self.assertEqual(output.read_text(encoding="utf-8"), "existing output\n")
            self.assertEqual(summary.read_text(encoding="utf-8"), "existing summary\n")

    def test_suffix_and_fuzzy_matching_are_not_performed(self):
        evidence = {"rawHandle": "5550101", "handleKind": "phone"}
        entries = {
            "phone:+12025550101": {
                "unifiedCandidates": [candidate("a", "Alpha")]
            }
        }
        self.assertEqual(
            tool.match_one(evidence, entries, {})["matchCategory"],
            "no-macos-contact-match",
        )

    def test_source_does_not_reference_other_contact_sources_or_network(self):
        source = MODULE_PATH.read_text(encoding="utf-8").lower()
        self.assertNotIn("outlook/contacts", source)
        self.assertNotIn("gmail/contacts", source)
        for prohibited in (
            "import requests",
            "import socket",
            "urllib.request",
            "http.client",
        ):
            self.assertNotIn(prohibited, source)

    def test_aggregate_status_contains_no_handle_or_contact_values(self):
        rows = [
            {
                "matchCategory": "exact-unique-macos-contact",
                "manualDecisionStatus": None,
                "directMessageRows": 3,
                "chatLinkedMessageRows": 2,
            }
        ]
        summary = tool.aggregate(
            rows,
            {"matches": True},
            1,
            {"summary": {"unifiedContactCount": 1}, "normalization": {}},
        )
        serialized = json.dumps(summary)
        self.assertNotIn("casey@example.invalid", serialized)
        self.assertNotIn("Fictional", serialized)


if __name__ == "__main__":
    unittest.main()
