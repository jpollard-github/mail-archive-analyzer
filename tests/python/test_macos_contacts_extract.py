import base64
import gzip
import importlib.util
import json
import os
import stat
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
MODULE_PATH = SCRIPTS / "macos_contacts_extract.py"
SPEC = importlib.util.spec_from_file_location("macos_contacts_extract", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
tool = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(tool)


def staged_inputs(root):
    source = root / "private-data" / "contacts" / "macos"
    source.mkdir(parents=True)
    image = b"\x89PNG\r\n\x1a\nFICTIONAL"
    encoded = base64.b64encode(image).decode("ascii")
    (source / "all.vcf").write_text(
        "BEGIN:VCARD\r\n"
        "VERSION:3.0\r\n"
        "FN;CHARSET=UTF-8:Fictional Person\r\n"
        "item1.EMAIL;TYPE=HOME:CASEY@EXAMPLE.INVALID\r\n"
        "item1.X-ABLABEL:Custom\r\n"
        "NOTE;ENCODING=QUOTED-PRINTABLE:Line=20one=\r\n"
        " =20continued\r\n"
        f"PHOTO;ENCODING=b;TYPE=PNG:{encoded}\r\n"
        "PHOTO;VALUE=uri:https://example.invalid/image.png\r\n"
        "X-FICTIONAL;X-PARAM=ONE;X-PARAM=TWO:value\r\n"
        "END:VCARD\r\n",
        encoding="utf-8",
    )
    archive = source / "Contacts.abbu"
    raw = source / "AddressBook"
    for view in (archive, raw):
        db = view / "Sources" / "opaque-source" / "AddressBook-v22.abcddb"
        db.parent.mkdir(parents=True)
        db.write_bytes(b"fictional-db")
        db.with_name(f"{db.name}-wal").write_bytes(b"fictional-wal")
        db.with_name(f"{db.name}-shm").write_bytes(b"fictional-shm")
    return source


def framework_fixture(root, authorization="authorized"):
    fixture = root / "framework"
    (fixture / "vcards").mkdir(parents=True)
    (fixture / "images").mkdir()
    (fixture / "vcards" / "UnifiedContact-000001.vcf").write_text(
        "BEGIN:VCARD\nVERSION:3.0\nFN:Fictional Person\nEND:VCARD\n",
        encoding="utf-8",
    )
    (fixture / "images" / "UnifiedContact-000001-thumbnail.png").write_bytes(
        b"\x89PNG\r\n\x1a\nFICTIONAL"
    )
    base = {
        "opaqueRecordId": "UnifiedContact-000001",
        "frameworkIdentifier": "framework-fictional",
        "displayLabel": "Fictional Person",
        "containerIdentifiers": ["container-fictional"],
        "phoneNumbers": [{"label": "mobile", "rawValue": "(202) 555-0101"}],
        "emailAddresses": [
            {"label": "home", "rawValue": "CASEY@EXAMPLE.INVALID"}
        ],
        "postalAddresses": [{"label": "home", "street": "Example Street"}],
        "dates": [{"label": "anniversary", "value": {"year": 2010}}],
        "contactRelations": [{"label": "friend", "name": "Fictional Relation"}],
        "socialProfiles": [{"label": "profile", "username": "fictional"}],
        "instantMessageAddresses": [
            {"label": "chat", "username": "fictional", "service": "example"}
        ],
        "urlAddresses": [{"label": "site", "rawValue": "https://example.invalid"}],
        "note": "Fictional note",
        "birthday": {"year": 1980},
        "nonGregorianBirthday": None,
        "imageReferences": [
            {
                "kind": "thumbnail",
                "relativeTemporaryPath":
                    "images/UnifiedContact-000001-thumbnail.png",
            }
        ],
        "vcardReference": {
            "relativeTemporaryPath": "vcards/UnifiedContact-000001.vcf"
        },
        "warnings": [],
        "fieldAvailability": {
            "note": {"requested": True, "readableForRecord": True}
        },
    }
    value = {
        "version": 1,
        "authorizationState": authorization,
        "frameworkAvailable": True,
        "extractionTimestamp": "2026-01-01T00:00:00Z",
        "requestedKeys": ["givenName", "note", "imageData"],
        "readableKeys": ["givenName", "imageData"],
        "unavailableKeys": [{"key": "note", "reason": "not-authorized"}],
        "unifiedContacts": [base],
        "rawContacts": [
            {
                **base,
                "opaqueRecordId": "RawContact-000001",
                "vcardReference": None,
                "imageReferences": [],
            }
        ],
        "containers": [{"opaqueContainerId": "Container-000001", "type": 1}],
        "groups": [
            {
                "opaqueGroupId": "Group-000001",
                "memberFrameworkIdentifiers": ["framework-fictional"],
            }
        ],
        "rawToUnifiedLinkage": {
            "available": False,
            "reason": "public-api-does-not-expose-linkage",
        },
        "warnings": [],
    }
    path = fixture / "framework-export.json"
    path.write_text(json.dumps(value), encoding="utf-8")
    return path


def output_paths(root):
    return {
        "contacts_output": root / "working" / "macos-contacts.ndjson.gz",
        "raw_vcard_output": root / "working" / "raw-vcard.ndjson.gz",
        "summary_output": root / "working" / "summary.md",
        "index_output": root / "working" / "index.json",
        "state_output": root / "working" / "state.json",
        "vcard_assets": root / "private" / "vcards",
        "image_assets": root / "private" / "images",
    }


class MacOSContactsExtractTests(unittest.TestCase):
    def test_complete_fixture_extraction_preserves_fields_assets_and_index(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = staged_inputs(root)
            framework = framework_fixture(root)
            outputs = output_paths(root)
            state = tool.extract(
                source,
                **outputs,
                framework_export_path=framework,
                now=datetime(2026, 1, 2, tzinfo=timezone.utc),
            )
            self.assertEqual(state["summary"]["unifiedContactCount"], 1)
            self.assertEqual(state["summary"]["rawContactCount"], 1)
            self.assertEqual(state["summary"]["groupMembershipCount"], 1)
            self.assertFalse(state["summary"]["outlookGmailContactMatchingUsed"])
            with gzip.open(outputs["contacts_output"], "rt", encoding="utf-8") as stream:
                contacts = [json.loads(line) for line in stream]
            self.assertEqual({row["canonicalView"] for row in contacts}, {"unified", "raw"})
            self.assertEqual(contacts[0]["note"], "Fictional note")
            self.assertEqual(
                contacts[0]["phoneNumbers"][0]["comparisonKeys"],
                {
                    "2025550101": "exact-digit-equivalent",
                    "+12025550101": "us-10-digit-plus-one-equivalence",
                },
            )
            index = json.loads(outputs["index_output"].read_text(encoding="utf-8"))
            self.assertTrue(index["entries"]["email:casey@example.invalid"]["uniqueUnifiedContact"])
            self.assertTrue(index["entries"]["phone:+12025550101"]["uniqueUnifiedContact"])
            self.assertEqual(stat.S_IMODE(outputs["index_output"].stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(outputs["vcard_assets"].stat().st_mode), 0o700)

    def test_vcard_parser_preserves_grouping_parameters_unknowns_qp_and_images(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = staged_inputs(root)
            vcards = root / "vcards"
            images = root / "images"
            vcards.mkdir()
            images.mkdir()
            rows, summary = tool.parse_staged_vcards(
                source / "all.vcf", vcards, images
            )
            props = rows[0]["properties"]
            email = next(row for row in props if row.get("name") == "EMAIL")
            custom = next(row for row in props if row.get("name") == "X-FICTIONAL")
            note = next(row for row in props if row.get("name") == "NOTE")
            self.assertEqual(email["group"], "item1")
            self.assertEqual(len(custom["parameters"]), 2)
            self.assertEqual(note["decodedText"], "Line one continued")
            self.assertEqual(summary["embeddedImageCount"], 1)
            self.assertEqual(summary["uriImageCount"], 1)
            self.assertEqual(len(list(images.iterdir())), 1)

    def test_archive_and_raw_views_are_compared_not_double_counted(self):
        with tempfile.TemporaryDirectory() as directory:
            source = staged_inputs(Path(directory))
            preservation = tool.inventory_preservation_inputs(
                tool.discover_inputs(source)
            )
            comparison = preservation["archiveRawComparison"]
            self.assertTrue(comparison["doubleCountingProhibited"])
            self.assertEqual(comparison["matchingPathAndHashCount"], 3)
            self.assertEqual(
                preservation["archivePackage"]["databaseStructure"][
                    "completeDatabaseTripletCount"
                ],
                1,
            )

    def test_authorization_failure_does_not_replace_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = staged_inputs(root)
            framework = framework_fixture(root, "denied")
            outputs = output_paths(root)
            outputs["state_output"].parent.mkdir(parents=True)
            outputs["state_output"].write_text("existing\n", encoding="utf-8")
            with self.assertRaises(RuntimeError):
                tool.extract(
                    source,
                    **outputs,
                    framework_export_path=framework,
                )
            self.assertEqual(
                outputs["state_output"].read_text(encoding="utf-8"),
                "existing\n",
            )

    def test_status_contains_only_aggregate_values_and_no_absolute_paths(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = staged_inputs(root)
            outputs = output_paths(root)
            tool.extract(
                source,
                **outputs,
                framework_export_path=framework_fixture(root),
            )
            status = tool.aggregate_status(outputs["state_output"])
            serialized = json.dumps(status)
            self.assertNotIn(str(root), serialized)
            self.assertNotIn("Fictional Person", serialized)
            self.assertFalse(status["outlookGmailContactMatchingUsed"])

    def test_source_is_dependency_free_and_does_not_use_network_or_sqlite_semantics(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        swift = (SCRIPTS / "macos_contacts_export.swift").read_text(encoding="utf-8")
        for prohibited in (
            "import requests",
            "import socket",
            "urllib.request",
            "http.client",
            "sqlite3",
        ):
            self.assertNotIn(prohibited, source)
        self.assertIn("import Contacts", swift)
        self.assertNotIn("AddressBook-v22.abcddb", swift)


if __name__ == "__main__":
    unittest.main()
