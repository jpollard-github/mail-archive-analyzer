import importlib.util
import io
import json
import stat
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

MODULE = Path(__file__).resolve().parents[2] / "scripts" / "google_takeout.py"
SPEC = importlib.util.spec_from_file_location("google_takeout", MODULE)
assert SPEC and SPEC.loader
takeout = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = takeout
SPEC.loader.exec_module(takeout)


def boundary(number: int, crlf: bool = False) -> bytes:
    ending = b"\r\n" if crlf else b"\n"
    return f"From fixture-{number}@example.invalid Mon Jan  {number} 00:00:00 2020".encode() + ending


def message(number: int, *, crlf: bool = False, final: bool = False, malformed: bool = False) -> bytes:
    nl = b"\r\n" if crlf else b"\n"
    if malformed:
        headers = b"Broken header" + nl + nl
    else:
        headers = nl.join([
            b"Date: Mon, 1 Jan 2020 03:04:05 -0500",
            f"Message-ID: <Case{number}@EXAMPLE.INVALID>".encode(),
            b"From: =?utf-8?q?Jos=C3=A9_Example?= <sender@example.invalid>",
            b"To: One <one@example.invalid>,",
            b" Two <two@example.invalid>",
            b"Cc: Copy <copy@example.invalid>",
            b"Bcc: Blind <blind@example.invalid>",
            b'X-Gmail-Labels: "Label, One",Label Two,Unicode-\xe6\x9d\x8e',
            b"X-Gmail-Labels: Repeated",
            b"X-GM-THRID: 123",
            b"Content-Type: multipart/mixed; boundary=fixture",
            b"Subject: PRIVATE-SUBJECT-SENTINEL",
            b"",
            b">From escaped body line",
            b"PRIVATE-BODY-SENTINEL",
            b"X" * (takeout.MAX_HEADER_BYTES + 10),
        ]) + nl
    return boundary(number, crlf) + headers + (b"" if final else b"")


class TakeoutTests(unittest.TestCase):
    def test_safe_path_and_entry_rejections(self):
        for path in ("/absolute.mbox", "../traversal.mbox", "safe/../traversal.mbox", "nul\x00path"):
            with self.assertRaises(ValueError):
                takeout.safe_member_path(path)
        encrypted = zipfile.ZipInfo("Takeout/Mail/mail.mbox"); encrypted.flag_bits = 1
        with self.assertRaises(ValueError): takeout.validate_info(encrypted)
        link = zipfile.ZipInfo("Takeout/Mail/link"); link.create_system = 3; link.external_attr = (stat.S_IFLNK | 0o777) << 16
        with self.assertRaises(ValueError): takeout.validate_info(link)

    def test_two_part_inventory_classifies_and_reconciles_without_payload_reads(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); first = root / "one.zip"; second = root / "two.zip"
            with zipfile.ZipFile(first, "w") as archive:
                archive.writestr("Takeout/Mail/All mail.mbox", b"PRIVATE")
                archive.writestr("Takeout/archive_browser.html", b"PRIVATE")
            with zipfile.ZipFile(second, "w") as archive:
                archive.writestr("Takeout/Calendar/calendar.ics", b"PRIVATE")
                archive.writestr("Takeout/Contacts/contacts.vcf", b"PRIVATE")
                archive.writestr("Takeout/Other/file.bin", b"PRIVATE")
                archive.writestr("Takeout/archive_browser.html", b"PRIVATE")
            result = takeout.inventory_archives([first, second])
        self.assertEqual(result["archiveCount"], 2)
        self.assertEqual(result["totalEntries"], 6)
        self.assertEqual(sum(row["entryCount"] for row in result["families"]), 6)
        self.assertEqual(result["duplicateMemberPathCount"], 1)
        self.assertFalse(result["payloadsRead"])
        self.assertEqual({row["family"] for row in result["families"]}, {"mail-mbox", "calendar", "contacts", "metadata", "other"})

    def test_boundaries_lf_crlf_escaped_from_and_final_message(self):
        payload = message(1) + message(2, crlf=True, final=True)
        stats = takeout.BoundaryStats(); blocks = list(takeout.iter_mbox_headers(io.BytesIO(payload), stats))
        self.assertEqual(len(blocks), 2)
        self.assertEqual(stats.strict, 2)
        self.assertGreaterEqual(stats.generic, 2)

    def test_header_parsing_preserves_unicode_and_ignores_subject_body(self):
        stats = takeout.BoundaryStats(); block = next(iter(takeout.iter_mbox_headers(io.BytesIO(message(1)), stats)))
        record, diagnostics = takeout.parse_header(block, "takeout-part-001", "mail-member-001")
        encoded = json.dumps(record, ensure_ascii=False)
        self.assertEqual(record["sender"]["name"], "José Example")
        self.assertEqual(len(record["to"]), 2)
        self.assertEqual(len(record["cc"]), 1)
        self.assertEqual(len(record["bcc"]), 1)
        self.assertEqual(record["recordedAt"]["timezone"], "explicit-offset")
        self.assertEqual(record["gmailLabels"], ["Label, One", "Label Two", "Unicode-李", "Repeated"])
        self.assertNotIn("PRIVATE-SUBJECT", encoded)
        self.assertNotIn("PRIVATE-BODY", encoded)
        self.assertGreater(diagnostics["foldedHeaderLines"], 0)
        self.assertGreater(diagnostics["repeatedHeaderNames"], 0)

    def test_date_without_offset_is_unknown_and_malformed_is_retained(self):
        date, warnings = takeout.parse_date("Mon, 1 Jan 2020 03:04:05")
        self.assertEqual(date["timezone"], "unknown"); self.assertEqual(warnings, [])
        self.assertEqual(takeout.parse_date("not-a-date")[1], ["malformed-date"])
        malformed = takeout.HeaderBlock(1, b"Broken header", True)
        record, _ = takeout.parse_header(malformed, "takeout-part-001", "mail-member-001")
        self.assertIn(record["parseStatus"], {"partial", "failed"})

    def test_name_only_malformed_and_duplicate_recipients(self):
        rows, warnings = takeout.normalize_mailboxes(["Display Only, User <USER@example.invalid>, Again <user@example.invalid>, bad@"])
        self.assertEqual(len(rows), 2)
        self.assertIn("name-only-mailbox", warnings)
        self.assertIn("malformed-address", warnings)

    def test_probe_sampling_and_extract_are_deterministic_and_one_row_per_message(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); archive_path = root / "takeout.zip"; output = root / "working" / "gmail.ndjson"
            payload = b"".join(message(index) for index in range(1, 8))
            with zipfile.ZipFile(archive_path, "w", compression=zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("Takeout/Mail/All mail.mbox", payload)
            first = takeout.run_probe([archive_path], 3); second = takeout.run_probe([archive_path], 3)
            result = takeout.run_extract([archive_path], output); rows = output.read_text(encoding="utf-8").splitlines()
        self.assertEqual(first, second)
        self.assertEqual(first["sampledMessages"], 3)
        self.assertEqual(result["rowsWritten"], 7)
        self.assertEqual(len(rows), 7)
        self.assertNotIn("PRIVATE-SUBJECT", "\n".join(rows))
        self.assertNotIn("PRIVATE-BODY", "\n".join(rows))


if __name__ == "__main__": unittest.main()
