import importlib.util
import io
import json
import tempfile
import unittest
import zipfile
from pathlib import Path

MODULE = Path(__file__).resolve().parents[2] / "scripts" / "olm_correspondents.py"
SPEC = importlib.util.spec_from_file_location("olm_correspondents", MODULE)
assert SPEC and SPEC.loader
olm = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(olm)

ENTRY = "Accounts/owner@example.invalid/com.microsoft.__Messages/Inbox/message_00001.xml"


def xml(sender_name="Sender", sender="sender@example.invalid", to=None, cc=None, bcc=None, extra=""):
    def group(tag, values):
        return f"<{tag}>" + "".join(f"<emailAddress><OPFContactEmailAddressName>{name}</OPFContactEmailAddressName><OPFContactEmailAddressAddress>{address}</OPFContactEmailAddressAddress></emailAddress>" for name, address in (values or [])) + f"</{tag}>"
    sender_xml = "" if sender is None else f"<OPFMessageCopySenderName>{sender_name}</OPFMessageCopySenderName><OPFMessageCopySenderAddress>{sender}</OPFMessageCopySenderAddress>"
    return f"<emails><email>{sender_xml}{group('OPFMessageCopyToAddresses', to)}{group('OPFMessageCopyCCAddresses', cc)}{group('OPFMessageCopyBCCAddresses', bcc)}<OPFMessageCopySentTime>2020-01-02T03:04:05</OPFMessageCopySentTime>{extra}</email></emails>".encode()


class CorrespondentTests(unittest.TestCase):
    def parse(self, content, identities=None):
        return olm.parse_stream(io.BytesIO(content), ENTRY, identities)[0]

    def test_sender_multiple_recipients_cc_bcc_and_deduplication(self):
        record = self.parse(xml(to=[("One", "one@example.invalid"), ("Duplicate", "ONE@example.invalid")], cc=[("Cc", "cc@example.invalid")], bcc=[("Bcc", "bcc@example.invalid")]))
        self.assertEqual(record["sender"]["normalizedAddress"], "sender@example.invalid")
        self.assertEqual(len(record["to"]), 1)
        self.assertEqual(len(record["cc"]), 1)
        self.assertEqual(len(record["bcc"]), 1)

    def test_attribute_mailbox_and_unusual_group_wrapper(self):
        content = b'<emails><email><OPFMessageCopySenderAddress><emailAddress OPFContactEmailAddressName="Sender" OPFContactEmailAddressAddress="sender@example.invalid" OPFContactEmailAddressType="SMTP"/></OPFMessageCopySenderAddress><OPFMessageCopyToAddresses><group><emailAddress OPFContactEmailAddressName="Recipient" OPFContactEmailAddressAddress="recipient@example.invalid"/></group></OPFMessageCopyToAddresses></email></emails>'
        record = self.parse(content)
        self.assertEqual(record["sender"]["normalizedAddress"], "sender@example.invalid")
        self.assertEqual(record["to"][0]["normalizedAddress"], "recipient@example.invalid")

    def test_missing_sender_and_recipients_are_partial(self):
        record = self.parse(xml(sender=None))
        self.assertEqual(record["parseStatus"], "partial")
        self.assertIn("missing-sender", record["warnings"])
        self.assertIn("missing-recipients", record["warnings"])

    def test_malformed_and_name_only_mailboxes_are_retained(self):
        malformed = self.parse(xml(to=[("Broken", "not an address")]))
        name_only = self.parse(xml(to=[("Display Only", "")]))
        self.assertIn("malformed-address", malformed["warnings"])
        self.assertIn("name:display only", name_only["correspondentKeys"])

    def test_direction_rules_and_missing_config(self):
        content = xml(sender="owner@example.invalid", to=[("Other", "other@example.invalid")])
        self.assertEqual(self.parse(content)["direction"], "unknown")
        self.assertEqual(self.parse(content, {"owner@example.invalid"})["direction"], "sent")
        received = xml(sender="other@example.invalid", to=[("Owner", "owner@example.invalid")])
        self.assertEqual(self.parse(received, {"owner@example.invalid"})["direction"], "received")
        self.assertEqual(self.parse(xml(sender="owner@example.invalid", to=[("Owner", "owner@example.invalid")]), {"owner@example.invalid"})["direction"], "self")
        mixed = xml(sender="owner@example.invalid", to=[("Owner", "owner@example.invalid"), ("Other", "other@example.invalid")])
        self.assertEqual(self.parse(mixed, {"owner@example.invalid"})["direction"], "mixed")

    def test_malformed_xml_and_body_html_are_safe(self):
        failed = self.parse(b"<emails><email>")
        self.assertEqual(failed["parseStatus"], "failed")
        secret = "PRIVATE-BODY-SENTINEL"
        record = self.parse(xml(to=[("One", "one@example.invalid")], extra=f"<OPFMessageCopyBody>{secret}</OPFMessageCopyBody><OPFMessageCopyHTMLBody>{secret}</OPFMessageCopyHTMLBody>"))
        self.assertNotIn(secret, json.dumps(record))

    def test_probe_is_aggregate_only_and_extract_emits_every_row(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            archive_path = root / "fixture.olm"
            output = root / "working" / "message-correspondents.ndjson"
            with zipfile.ZipFile(archive_path, "w") as archive:
                archive.writestr(ENTRY, xml(to=[("Private", "private@example.invalid")]))
                archive.writestr(ENTRY.replace("00001", "00002"), b"<emails><email>")
            probe = json.dumps(olm.run_probe(archive_path))
            result = olm.run_extract(archive_path, output, root / "missing-identities.json")
            rows = output.read_text().splitlines()
        self.assertNotIn("private@example.invalid", probe)
        self.assertNotIn(ENTRY, probe)
        self.assertEqual(result["rowsWritten"], 2)
        self.assertEqual(len(rows), 2)

    def test_deterministic_sample_includes_required_and_nested_entries(self):
        entries = [zipfile.ZipInfo(f"Accounts/owner@example.invalid/com.microsoft.__Messages/{'Inbox/Nested' if index == 40 else 'Inbox'}/message_{index:05d}.xml") for index in range(1, 101)]
        required = {entries[10].filename, entries[90].filename}
        first = olm.deterministic_sample(entries, 20, required)
        second = olm.deterministic_sample(entries, 20, required)
        self.assertEqual([entry.filename for entry in first], [entry.filename for entry in second])
        self.assertTrue(required.issubset({entry.filename for entry in first}))
        self.assertTrue(any("/Nested/" in entry.filename for entry in first))

    def test_external_entities_are_disabled(self):
        payload = b'<!DOCTYPE x [<!ENTITY external SYSTEM "file:///etc/passwd">]><emails><email><OPFMessageCopySenderName>&external;</OPFMessageCopySenderName></email></emails>'
        record = self.parse(payload)
        self.assertNotIn("root:", json.dumps(record))


if __name__ == "__main__":
    unittest.main()
