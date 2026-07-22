import importlib.util
import json
import tempfile
import unittest
import zipfile
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[2] / "scripts" / "olm_inventory.py"
SPEC = importlib.util.spec_from_file_location("olm_inventory", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
olm_inventory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(olm_inventory)


class InventoryTests(unittest.TestCase):
    def make_archive(self, directory):
        archive_path = Path(directory) / "synthetic.olm"
        entries = {
            "Accounts/fixture@example.invalid/com.microsoft.__Messages/Inbox/": b"",
            "Accounts/fixture@example.invalid/com.microsoft.__Messages/Inbox/message_00001.xml": b"message",
            "Accounts/fixture@example.invalid/com.microsoft.__Attachments/item/private-name.bin": b"attachment",
            "Accounts/fixture@example.invalid/Calendar.xml": b"calendar",
            "Accounts/fixture@example.invalid/Contacts.xml": b"contacts",
            "Accounts/fixture@example.invalid/Tasks.xml": b"tasks",
            "Accounts/fixture@example.invalid/Notes.xml": b"notes",
            "Accounts/fixture@example.invalid/Unknown/private-name.dat": b"other",
        }
        with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, content in entries.items():
                archive.writestr(name, content)
        return archive_path, entries

    def test_classifies_evidence_based_families_and_unknown_as_other(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path, _ = self.make_archive(directory)
            summary = olm_inventory.build_inventory(archive_path)
        counts = {family["family"]: family["entryCount"] for family in summary["families"]}
        self.assertEqual(counts, {
            "messages": 2,
            "calendar": 1,
            "contacts": 1,
            "tasks": 1,
            "notes": 1,
            "attachments": 1,
            "other": 1,
        })

    def test_all_counts_and_sizes_reconcile(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path, entries = self.make_archive(directory)
            summary = olm_inventory.build_inventory(archive_path)
        self.assertEqual(summary["totalEntries"], len(entries))
        self.assertEqual(sum(family["entryCount"] for family in summary["families"]), len(entries))
        self.assertEqual(
            sum(family["compressedBytes"] for family in summary["families"]),
            summary["summedCompressedMemberBytes"],
        )
        self.assertEqual(
            sum(family["uncompressedBytes"] for family in summary["families"]),
            summary["summedUncompressedMemberBytes"],
        )
        self.assertEqual(summary["totalDirectoryEntries"] + summary["totalFileEntries"], len(entries))

    def test_output_is_deterministic_and_patterns_are_sanitized(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path, _ = self.make_archive(directory)
            first = olm_inventory.build_inventory(archive_path)
            second = olm_inventory.build_inventory(archive_path)
        self.assertEqual(json.dumps(first, sort_keys=True), json.dumps(second, sort_keys=True))
        serialized = json.dumps(first)
        self.assertNotIn("fixture@example.invalid", serialized)
        self.assertNotIn("private-name", serialized)
        self.assertIn("<account>", serialized)

    def test_console_summary_has_no_patterns_or_extensions(self):
        with tempfile.TemporaryDirectory() as directory:
            archive_path, _ = self.make_archive(directory)
            summary = olm_inventory.build_inventory(archive_path)
            console = olm_inventory.console_summary(summary, Path("working/output.json"))
        serialized = json.dumps(console)
        self.assertNotIn("sanitizedPattern", serialized)
        self.assertNotIn("extensionCounts", serialized)
        self.assertNotIn("fixture@example.invalid", serialized)


if __name__ == "__main__":
    unittest.main()

