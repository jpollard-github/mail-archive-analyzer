import base64
import gzip
import importlib.util
import json
import stat
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest import mock


SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"
sys.path.insert(0, str(SCRIPTS))
MODULE_PATH = SCRIPTS / "macos_contacts_extract.py"
SPEC = importlib.util.spec_from_file_location(
    "macos_contacts_extract", MODULE_PATH
)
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
        "UID:fictional-contact-a\r\n"
        "FN;CHARSET=UTF-8:Fictional Person\r\n"
        "N:Person;Fictional;Middle;Dr.;Jr.\r\n"
        "NICKNAME:Fiction\r\n"
        "X-PHONETIC-FIRST-NAME:Fikshunal\r\n"
        "item1.TEL;TYPE=CELL:(202) 555-0101\r\n"
        "item1.X-ABLABEL:Mobile custom\r\n"
        "EMAIL;TYPE=HOME:CASEY@EXAMPLE.INVALID\r\n"
        "EMAIL;TYPE=WORK:shared@example.invalid\r\n"
        "ADR;TYPE=HOME:;;1 Example Street;Example City;EX;00000;US\r\n"
        "ORG:Fictional Organization;Example Department\r\n"
        "TITLE:Example Title\r\n"
        "ROLE:Example Role\r\n"
        "URL;TYPE=WORK:https://example.invalid/profile\r\n"
        "BDAY:1980-01-02\r\n"
        "ANNIVERSARY:2010-03-04\r\n"
        "item2.X-ABDATE:2012-05-06\r\n"
        "item2.X-ABLABEL:Example date\r\n"
        "RELATED;TYPE=friend:Fictional Relation\r\n"
        "IMPP;TYPE=HOME:xmpp:fictional@example.invalid\r\n"
        "X-SOCIALPROFILE;TYPE=example:x-apple:fictional\r\n"
        "CATEGORIES:Example,Fixture\r\n"
        "NOTE;ENCODING=QUOTED-PRINTABLE:Line=20one=\r\n"
        " =20continued\r\n"
        f"PHOTO;ENCODING=b;TYPE=PNG:{encoded}\r\n"
        "PHOTO;VALUE=uri:https://example.invalid/image.png\r\n"
        "X-FICTIONAL;X-PARAM=ONE;X-PARAM=TWO:value\r\n"
        "REV:20260101T010203Z\r\n"
        "END:VCARD\r\n"
        "BEGIN:VCARD\r\n"
        "VERSION:4.0\r\n"
        "UID:fictional-contact-b\r\n"
        "FN:Fictional Second\r\n"
        "TEL;TYPE=work:+1 202 555 0102\r\n"
        "EMAIL:shared@example.invalid\r\n"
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
        "BEGIN:VCARD\nVERSION:3.0\nFN:Framework Fiction\nEND:VCARD\n",
        encoding="utf-8",
    )
    base = {
        "opaqueRecordId": "UnifiedContact-000001",
        "frameworkIdentifier": "framework-fictional",
        "displayLabel": "Framework Fiction",
        "containerIdentifiers": ["container-fictional"],
        "phoneNumbers": [{"label": "mobile", "rawValue": "202-555-0199"}],
        "emailAddresses": [
            {"label": "home", "rawValue": "framework@example.invalid"}
        ],
        "note": "Framework-only fictional note",
        "imageReferences": [],
        "vcardReference": {
            "relativeTemporaryPath": "vcards/UnifiedContact-000001.vcf"
        },
        "warnings": [],
    }
    value = {
        "version": 1,
        "authorizationState": authorization,
        "frameworkAvailable": True,
        "extractionTimestamp": "2026-01-01T00:00:00Z",
        "requestedKeys": ["givenName", "note"],
        "readableKeys": ["givenName"],
        "unavailableKeys": [{"key": "note", "reason": "not-authorized"}],
        "unifiedContacts": [base],
        "rawContacts": [],
        "containers": [{"identifier": "container-fictional"}],
        "groups": [{"identifier": "group-fictional"}],
        "rawToUnifiedLinkage": {"available": False},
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
        "framework_output": root / "working" / "framework.ndjson.gz",
    }


def read_gzip_rows(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        return [json.loads(line) for line in stream]


class MacOSContactsExtractTests(unittest.TestCase):
    def test_default_is_vcard_first_and_never_launches_framework(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            with mock.patch.object(
                tool,
                "run_swift_export",
                side_effect=AssertionError("framework must not run"),
            ):
                state = tool.extract(
                    staged_inputs(root),
                    **outputs,
                    now=datetime(2026, 1, 2, tzinfo=timezone.utc),
                )
            self.assertEqual(state["version"], 2)
            self.assertEqual(
                state["canonicalSource"]["sourceKind"],
                "staged-macos-vcard",
            )
            self.assertEqual(
                state["frameworkEnrichment"]["status"], "not-requested"
            )
            self.assertEqual(state["summary"]["canonicalContactCount"], 2)
            self.assertEqual(
                len(read_gzip_rows(outputs["contacts_output"])), 2
            )

    def test_semantic_projection_preserves_fields_repetition_labels_and_provenance(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            tool.extract(staged_inputs(root), **outputs)
            contacts = read_gzip_rows(outputs["contacts_output"])
            first = contacts[0]
            self.assertEqual(first["names"]["givenName"], "Fictional")
            self.assertEqual(first["names"]["honorificPrefixes"], "Dr.")
            self.assertEqual(len(first["emailAddresses"]), 2)
            self.assertEqual(len(first["phoneNumbers"]), 1)
            self.assertEqual(
                first["phoneNumbers"][0]["appleCustomLabel"],
                "Mobile custom",
            )
            for field in (
                "organizations",
                "titles",
                "roles",
                "postalAddresses",
                "urlAddresses",
                "dates",
                "notes",
                "categories",
                "contactRelations",
                "instantMessageAddresses",
                "socialProfiles",
            ):
                self.assertTrue(first[field], field)
            self.assertEqual(
                first["provenance"]["sourceKind"], "staged-macos-vcard"
            )
            self.assertEqual(first["provenance"]["cardOrdinal"], 1)
            self.assertEqual(len(first["provenance"]["cardSha256"]), 64)
            self.assertEqual(
                len(first["provenance"]["sourceFileSha256"]), 64
            )
            self.assertTrue(first["explicitSourceIdentifiers"])

    def test_lossless_layer_unknowns_qp_images_and_uri_no_fetch(self):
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
            self.assertEqual(len(rows), 2)
            props = rows[0]["properties"]
            note = next(row for row in props if row.get("name") == "NOTE")
            unknown = next(
                row for row in props if row.get("name") == "X-FICTIONAL"
            )
            self.assertEqual(note["decodedText"], "Line one continued")
            self.assertEqual(len(unknown["parameters"]), 2)
            self.assertEqual(summary["embeddedImageCount"], 1)
            self.assertEqual(summary["uriImageCount"], 1)
            self.assertGreater(summary["appleSpecificPropertyCount"], 0)
            self.assertEqual(len(list(images.iterdir())), 1)

    def test_index_records_exact_keys_collisions_governance_and_no_sensitive_fields(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            tool.extract(staged_inputs(root), **outputs)
            index = json.loads(
                outputs["index_output"].read_text(encoding="utf-8")
            )
            self.assertEqual(index["version"], 2)
            self.assertTrue(
                index["entries"]["phone:+12025550101"][
                    "uniqueCanonicalContact"
                ]
            )
            shared = index["entries"]["email:shared@example.invalid"]
            self.assertEqual(shared["matchingCanonicalContactCount"], 2)
            self.assertFalse(shared["uniqueCanonicalContact"])
            self.assertEqual(
                index["governance"]["automaticMatchRule"],
                "exact-unique-normalized-phone-or-email",
            )
            serialized = json.dumps(index)
            for prohibited in ("postalAddresses", "notes", "imageReferences"):
                self.assertNotIn(prohibited, serialized)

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

    def test_denied_optional_enrichment_preserves_canonical_and_prior_enrichment(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            outputs["framework_output"].parent.mkdir(parents=True)
            outputs["framework_output"].write_bytes(b"prior-success")
            state = tool.extract(
                staged_inputs(root),
                **outputs,
                framework_export_path=framework_fixture(root, "denied"),
            )
            self.assertEqual(
                state["frameworkEnrichment"]["status"], "denied"
            )
            self.assertTrue(
                state["frameworkEnrichment"][
                    "previousSuccessfulOutputPreserved"
                ]
            )
            self.assertEqual(
                outputs["framework_output"].read_bytes(), b"prior-success"
            )
            self.assertEqual(
                len(read_gzip_rows(outputs["contacts_output"])), 2
            )

    def test_successful_optional_enrichment_is_separate_and_does_not_replace_vcard(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            state = tool.extract(
                staged_inputs(root),
                **outputs,
                framework_export_path=framework_fixture(root),
            )
            self.assertEqual(
                state["frameworkEnrichment"]["status"],
                "authorized-and-completed",
            )
            self.assertEqual(
                len(read_gzip_rows(outputs["contacts_output"])), 2
            )
            enrichment = read_gzip_rows(outputs["framework_output"])
            self.assertEqual(len(enrichment), 1)
            self.assertEqual(
                enrichment[0]["recordKind"],
                "framework-enrichment-unified",
            )

    def test_malformed_vcard_fails_without_replacing_successful_outputs(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = staged_inputs(root)
            outputs = output_paths(root)
            tool.extract(source, **outputs)
            before = {
                key: path.read_bytes()
                for key, path in outputs.items()
                if key.endswith("_output") and path.is_file()
            }
            (source / "all.vcf").write_text(
                "BEGIN:VCARD\nFN:Broken\n", encoding="utf-8"
            )
            with self.assertRaises(ValueError):
                tool.extract(source, **outputs)
            for key, content in before.items():
                self.assertEqual(outputs[key].read_bytes(), content)

    def test_status_is_aggregate_private_and_outputs_have_private_permissions(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            outputs = output_paths(root)
            tool.extract(staged_inputs(root), **outputs)
            status = tool.aggregate_status(outputs["state_output"])
            serialized = json.dumps(status)
            self.assertNotIn(str(root), serialized)
            self.assertNotIn("Fictional Person", serialized)
            self.assertEqual(
                status["canonicalSemanticSource"], "staged-macos-vcard"
            )
            self.assertEqual(
                status["frameworkEnrichmentStatus"], "not-requested"
            )
            self.assertTrue(status["handleIndexReady"])
            self.assertFalse(status["outlookGmailContactMatchingUsed"])
            self.assertEqual(
                stat.S_IMODE(outputs["index_output"].stat().st_mode),
                0o600,
            )
            self.assertEqual(
                stat.S_IMODE(outputs["vcard_assets"].stat().st_mode),
                0o700,
            )

    def test_source_is_dependency_free_offline_and_avoids_sqlite_semantics(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        swift = (
            SCRIPTS / "macos_contacts_export.swift"
        ).read_text(encoding="utf-8")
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
