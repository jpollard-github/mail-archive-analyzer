import importlib.util
import io
import json
import stat
import tempfile
import unittest
import zipfile
from pathlib import Path


MODULE_PATH = Path(__file__).resolve().parents[2] / "scripts" / "olm_metadata.py"
SPEC = importlib.util.spec_from_file_location("olm_metadata", MODULE_PATH)
assert SPEC is not None and SPEC.loader is not None
olm_metadata = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(olm_metadata)


def message_xml(sent_time=None, message_id=None, extra=""):
    sent = f"<OPFMessageCopySentTime>{sent_time}</OPFMessageCopySentTime>" if sent_time else ""
    identifier = (
        f"<OPFMessageCopyMessageID>{message_id}</OPFMessageCopyMessageID>" if message_id else ""
    )
    return f"<emails><email>{sent}{identifier}{extra}</email></emails>".encode()


class MetadataTests(unittest.TestCase):
    entry = "Accounts/fixture@example.invalid/com.microsoft.__Messages/Inbox/message_00001.xml"

    def parse(self, content):
        return olm_metadata.parse_message_stream(io.BytesIO(content), self.entry)

    def test_normal_message_with_unknown_timezone(self):
        record = self.parse(message_xml("2020-03-04T05:06:07", "fictional-id@example.invalid"))
        self.assertEqual(record["parseStatus"], "complete")
        self.assertEqual(record["sentAt"]["year"], 2020)
        self.assertEqual(record["sentAt"]["timezone"], "unknown")
        self.assertEqual(record["sourceMessageNumber"], 1)

    def test_explicit_offset_and_z_are_identified(self):
        offset = self.parse(message_xml("2021-01-02T03:04:05-05:00", "offset@example.invalid"))
        zulu = self.parse(message_xml("2022-01-02T03:04:05Z", "zulu@example.invalid"))
        self.assertEqual(offset["sentAt"]["timezone"], "explicit-offset")
        self.assertEqual(zulu["sentAt"]["timezone"], "explicit-offset")

    def test_missing_fields_emit_partial_rows(self):
        missing_id = self.parse(message_xml("2019-02-03T04:05:06"))
        missing_sent = self.parse(message_xml(message_id="missing-sent@example.invalid"))
        self.assertEqual(missing_id["parseStatus"], "partial")
        self.assertIn("missing-message-id", missing_id["warnings"])
        self.assertEqual(missing_sent["parseStatus"], "partial")
        self.assertIn("missing-sent-time", missing_sent["warnings"])

    def test_malformed_xml_emits_failed_row(self):
        record = self.parse(b"<emails><email><OPFMessageCopySentTime>2020-01-02")
        self.assertEqual(record["parseStatus"], "failed")
        self.assertIn("malformed-xml", record["warnings"])

    def test_body_and_html_values_are_ignored(self):
        secret = "PRIVATE-BODY-SENTINEL"
        record = self.parse(
            message_xml(
                "2020-01-02T03:04:05",
                "body-test@example.invalid",
                f"<OPFMessageCopyBody>{secret}</OPFMessageCopyBody><OPFMessageCopyHTMLBody>{secret}</OPFMessageCopyHTMLBody>",
            )
        )
        self.assertNotIn(secret, json.dumps(record))
        self.assertEqual(set(record), {
            "sourceEntryPath", "folderPath", "sourceMessageNumber", "messageId", "sentAt", "parseStatus", "warnings"
        })

    def test_deterministic_sample_spans_roots_and_nested_folder(self):
        entries = []
        for index in range(1, 101):
            root = "first@example.invalid" if index <= 50 else "second@example.invalid"
            folder = "Inbox/Nested" if index == 37 else "Inbox"
            name = f"Accounts/{root}/com.microsoft.__Messages/{folder}/message_{index:05d}.xml"
            entries.append(zipfile.ZipInfo(name))
        sample_one = olm_metadata.deterministic_sample(entries, 20)
        sample_two = olm_metadata.deterministic_sample(entries, 20)
        self.assertEqual([entry.filename for entry in sample_one], [entry.filename for entry in sample_two])
        self.assertEqual(len(sample_one), 20)
        self.assertEqual(len({olm_metadata.root_key(entry.filename) for entry in sample_one}), 2)
        self.assertTrue(any(olm_metadata.is_nested_folder_entry(entry.filename) for entry in sample_one))

    def test_probe_output_contains_aggregates_only(self):
        secret_id = "SECRET-ID@example.invalid"
        secret_body = "SECRET-BODY"
        with tempfile.TemporaryDirectory() as directory:
            archive_path = Path(directory) / "fixture.olm"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(
                    self.entry,
                    message_xml(
                        "2020-01-02T03:04:05Z",
                        secret_id,
                        f"<OPFMessageCopyBody>{secret_body}</OPFMessageCopyBody>",
                    ),
                )
            output = json.dumps(olm_metadata.run_probe(archive_path))
        self.assertNotIn(secret_id, output)
        self.assertNotIn(secret_body, output)
        self.assertNotIn(self.entry, output)
        self.assertIn('"sampled": 1', output)

    def test_extract_emits_one_row_for_complete_and_failed_records(self):
        malformed_entry = self.entry.replace("00001", "00002")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive_path = root / "fixture.olm"
            output_path = root / "working" / "message-metadata.ndjson"
            summary_path = root / "working" / "folder-summary.json"
            summary_path.parent.mkdir()
            summary_path.write_text(
                json.dumps({"folders": [{"path": "fixture@example.invalid/Inbox", "messageCount": 2}]}),
                encoding="utf-8",
            )
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(self.entry, message_xml("2020-01-02T03:04:05", "ok@example.invalid"))
                archive.writestr(malformed_entry, b"<emails><email>")
            aggregate = olm_metadata.run_extract(archive_path, output_path, summary_path)
            rows = [json.loads(line) for line in output_path.read_text(encoding="utf-8").splitlines()]
            mode = stat.S_IMODE(output_path.stat().st_mode)
        self.assertEqual(aggregate["rowsWritten"], 2)
        self.assertEqual(len(rows), 2)
        self.assertEqual({row["parseStatus"] for row in rows}, {"complete", "failed"})
        self.assertEqual(mode, 0o600)


if __name__ == "__main__":
    unittest.main()

