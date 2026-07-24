import json
import gzip
import os
import tempfile
import unittest
import zipfile
from pathlib import Path

from scripts.deep_context_adapter import (
    build_failed_representation_audit,
    build_identity_evidence,
    build_integrity_closeout,
    build_thread_evidence,
    canonical_record,
    contains_active_markup,
    extract_gmail_messages,
    extract_google_calendar,
    extract_google_contacts,
    extract_outlook_calendar,
    extract_outlook_contacts,
    extract_outlook_messages,
    html_to_text,
    normalize_calendar_identity,
    prepare_ical_lines,
    required_probe_family_coverage,
    select_review_class,
    run_probe,
    segment_text,
)


class DeepContextProbeTests(unittest.TestCase):
    def test_required_probe_family_counts_are_computed_and_gate_reconciliation(self) -> None:
        families = {
            f"synthetic-family-{index}": {"safeToProceed": True}
            for index in range(8)
        }
        passed = required_probe_family_coverage({
            "families": families,
            "requiredFamilyCount": 8,
            "safeFamilyCount": 8,
            "allRequiredFamiliesSafeToProceed": True,
        })
        self.assertEqual(passed["requiredProbeFamilyCount"], 8)
        self.assertEqual(passed["safeProbeFamilyCount"], 8)
        self.assertTrue(passed["countInvariantPassed"])
        self.assertTrue(passed["passed"])

        families["synthetic-family-7"]["safeToProceed"] = False
        failed = required_probe_family_coverage({
            "families": families,
            "requiredFamilyCount": 8,
            "safeFamilyCount": 8,
            "allRequiredFamiliesSafeToProceed": True,
        })
        self.assertEqual(failed["safeProbeFamilyCount"], 7)
        self.assertFalse(failed["countInvariantPassed"])
        self.assertFalse(failed["passed"])

    def test_deterministic_probe_covers_all_required_families_without_decoding_binary(self) -> None:
        with tempfile.TemporaryDirectory(prefix="deep-probe-") as directory:
            root = Path(directory)
            olm = root / "fixture.olm"
            with zipfile.ZipFile(olm, "w") as archive:
                archive.writestr(
                    "Accounts/fixture/com.microsoft.__Messages/Inbox/message_00001.xml",
                    """<?xml version="1.0" encoding="UTF-8"?><emails><email><OPFMessageCopySubject>Fictional subject</OPFMessageCopySubject><OPFMessageCopyBody>&lt;html&gt;&lt;body&gt;&lt;p&gt;Fictional body&lt;/p&gt;&lt;/body&gt;&lt;/html&gt;</OPFMessageCopyBody><OPFMessageCopyHTMLBody>&lt;p&gt;Fictional body&lt;/p&gt;</OPFMessageCopyHTMLBody><OPFMessageCopyAttachmentList><messageAttachment OPFAttachmentName="fixture.bin" OPFAttachmentURL="Accounts/fixture/com.microsoft.__Attachments/fixture.bin" OPFAttachmentContentFileSize="18" OPFAttachmentContentType="application/octet-stream" OPFAttachmentContentID="fixture-id"/></OPFMessageCopyAttachmentList></email></emails>""",
                )
                archive.writestr(
                    "Accounts/fixture/Contacts.xml",
                    """<?xml version="1.0"?><contacts><contact><OPFContactCopyDisplayName>Fictional Person</OPFContactCopyDisplayName><OPFContactCopyNotesPlain>&lt;html&gt;&lt;body&gt;&lt;p&gt;Fictional note&lt;/p&gt;&lt;/body&gt;&lt;/html&gt;</OPFContactCopyNotesPlain></contact></contacts>""",
                )
                archive.writestr(
                    "Accounts/fixture/Calendar.xml",
                    """<?xml version="1.0"?><appointments><appointment><OPFCalendarEventCopySummary>Fictional event</OPFCalendarEventCopySummary><OPFCalendarEventCopyDescriptionPlain>&lt;html&gt;&lt;body&gt;&lt;p&gt;Fictional description&lt;/p&gt;&lt;/body&gt;&lt;/html&gt;</OPFCalendarEventCopyDescriptionPlain><OPFCalendarEventCopyOrganizer>mailto:organizer@example.invalid</OPFCalendarEventCopyOrganizer><OPFCalendarEventCopyRecurrence><OPFRecurrencePattern>weekly</OPFRecurrencePattern></OPFCalendarEventCopyRecurrence></appointment></appointments>""",
                )
                archive.writestr(
                    "Accounts/fixture/com.microsoft.__Attachments/fixture.bin",
                    b"\x00\x01synthetic-binary",
                )
            takeout = root / "takeout.zip"
            mbox = (
                b"From fixture@example.invalid Mon Jan 01 00:00:00 2024\n"
                b"From: Fixture <fixture@example.invalid>\n"
                b"To: Recipient <recipient@example.invalid>\n"
                b"Subject: =?UTF-8?Q?Fictional_=E2=9C=93?=\n"
                b"MIME-Version: 1.0\n"
                b"Content-Type: multipart/mixed; boundary=fixture\n\n"
                b"--fixture\nContent-Type: text/plain; charset=utf-8\n\nFictional body.\n"
                b"--fixture\nContent-Type: application/octet-stream; name*=utf-8''fixture.bin\n"
                b"Content-Disposition: attachment; filename*=utf-8''fixture.bin\n"
                b"Content-Transfer-Encoding: base64\n\nAAE=\n--fixture--\n"
            )
            with zipfile.ZipFile(takeout, "w") as archive:
                archive.writestr("Takeout/Mail/fixture.mbox", mbox)
                archive.writestr("Takeout/Contacts/fixture.vcf", "BEGIN:VCARD\nVERSION:3.0\nFN:Fictional Person\nNICKNAME:\nitem1.EMAIL:mailto:person@example.invalid\nitem1.TEL:+1 202 555 0100\nitem1.ADR:;;1 Fictional Way;Exampleville;ZZ;00000;Testland\nitem1.URL:https://example.invalid\nitem1.X-ABLABEL:Fictional label\nPHOTO;VALUE=uri:https://example.invalid/photo\nEND:VCARD\n")
                archive.writestr("Takeout/Calendar/fixture.ics", "BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:fixture\ncontinuation\nORGANIZER;CN=Fictional Organizer:mailto:organizer@example.invalid\nATTENDEE;CN=Fictional Attendee;ROLE=REQ-PARTICIPANT:mailto:attendee@example.invalid\nRRULE:FREQ=WEEKLY\nEND:VEVENT\nEND:VCALENDAR\n")
            takeout_stat = takeout.stat()
            inventory = root / "inventory.json"
            inventory.write_text(json.dumps({
                "archives": [{
                    "path": str(takeout),
                    "sizeBytes": takeout_stat.st_size,
                    "modifiedAt": "2024-01-01T00:00:00Z",
                    "members": [
                        {"path": "Takeout/Mail/fixture.mbox", "family": "mail-mbox", "directory": False},
                        {"path": "Takeout/Contacts/fixture.vcf", "family": "contacts", "directory": False},
                        {"path": "Takeout/Calendar/fixture.ics", "family": "calendar", "directory": False},
                    ],
                }],
            }))
            output = root / "probes"
            result = run_probe(olm, inventory, output)
            self.assertTrue(result["allRequiredFamiliesSafeToProceed"])
            self.assertEqual(result["safeFamilyCount"], 8)
            self.assertFalse(result["binaryAttachmentBodiesDecoded"])
            attachment = json.loads((output / "olm-attachment-reference.json").read_text())
            self.assertFalse(attachment["binaryAttachmentEntriesOpened"])
            gmail = json.loads((output / "gmail-message.json").read_text())
            self.assertEqual(gmail["messageBoundaryCount"], 1)
            self.assertGreater(gmail["maximumObservedSampleBytes"], 0)

            outlook_base = root / "outlook-base.ndjson"
            outlook_base.write_text(json.dumps({
                "sourceEntryPath": "Accounts/fixture/com.microsoft.__Messages/Inbox/message_00001.xml",
                "folderPath": "fixture/Inbox", "to": [], "cc": [], "bcc": [],
                "correspondentKeys": [], "direction": "unknown", "parseStatus": "complete", "warnings": [],
            }) + "\n")
            gmail_base = root / "gmail-base.ndjson"
            gmail_base.write_text(json.dumps({
                "source": "gmail-takeout", "sourceArchiveId": "takeout-part-001",
                "sourceMemberId": "mail-member-001", "sourceOrdinal": 1,
                "to": [], "cc": [], "bcc": [], "gmailLabels": [],
                "parseStatus": "complete", "warnings": [],
            }) + "\n")
            outlook_output = root / "outlook"
            gmail_output = root / "gmail"
            outlook_messages = extract_outlook_messages(olm, outlook_base, outlook_output)
            gmail_messages = extract_gmail_messages(inventory, gmail_base, gmail_output)
            outlook_contacts = extract_outlook_contacts(olm, outlook_output)
            google_contacts = extract_google_contacts(inventory, gmail_output)
            outlook_calendar = extract_outlook_calendar(olm, outlook_output)
            google_calendar = extract_google_calendar(inventory, gmail_output)
            self.assertEqual(outlook_messages["messageRows"], 1)
            self.assertEqual(gmail_messages["messageRows"], 1)
            self.assertEqual(outlook_messages["attachmentMetadataRows"], 1)
            self.assertEqual(gmail_messages["attachmentMetadataRows"], 1)
            self.assertEqual(outlook_contacts["contactRows"], 1)
            self.assertEqual(google_contacts["contactRows"], 1)
            self.assertEqual(outlook_calendar["calendarEventRows"], 1)
            self.assertEqual(google_calendar["calendarEventRows"], 1)
            body_audit = json.loads((outlook_output / "body-representation-audit.json").read_text())
            self.assertEqual(body_audit["nominalPlainFieldsClassifiedHtmlLike"], 1)
            self.assertEqual(body_audit["canonicalHtmlToText"], 1)
            attachment_reconciliation = json.loads((outlook_output / "attachment-reference-reconciliation.json").read_text())
            self.assertEqual(attachment_reconciliation["matchedUniquePhysicalEntryCount"], 1)
            self.assertFalse(attachment_reconciliation["physicalAttachmentEntriesOpened"])
            contacts_reconciliation = json.loads((gmail_output / "google-contacts-property-reconciliation.json").read_text())
            self.assertTrue(contacts_reconciliation["pass"])
            self.assertEqual(contacts_reconciliation["groupedOccurrences"]["EMAIL"], 1)
            self.assertEqual(contacts_reconciliation["accountedMetadataOccurrences"]["PHOTO"], 1)
            self.assertEqual(contacts_reconciliation["unresolvedFields"]["PHOTO"], 0)
            calendar_audit = json.loads((gmail_output / "google-calendar-line-audit.json").read_text())
            self.assertEqual(calendar_audit["eventAffectingLineCount"], 1)
            self.assertEqual(calendar_audit["categoryCounts"]["nonstandard-uid-continuation"], 1)
            with gzip.open(gmail_output / "message-content.ndjson.gz", "rt", encoding="utf-8") as source:
                content = json.loads(next(source))
            self.assertEqual(content["canonicalText"], "Fictional body.")
            self.assertEqual(content["rawDecodedSubject"], "Fictional \u2713")
            self.assertNotIn("AAE=", json.dumps(content))
            for span in content["segmentation"]["spans"]:
                self.assertGreaterEqual(span["start"], 0)
                self.assertLessEqual(span["end"], len(content["canonicalText"]))
            with gzip.open(gmail_output / "attachments.ndjson.gz", "rt", encoding="utf-8") as source:
                attachment_row = json.loads(next(source))
            self.assertFalse(attachment_row["binaryPayloadDecoded"])
            self.assertEqual(attachment_row["decodedFilename"], "fixture.bin")
            self.assertFalse(gmail_messages["memoryStrategy"]["wholeMboxBuffered"])
            self.assertEqual(os.stat(gmail_output / "message-content.ndjson.gz").st_mode & 0o777, 0o600)
            with gzip.open(gmail_output / "calendar-events.ndjson.gz", "rt", encoding="utf-8") as source:
                event = json.loads(next(source))
            self.assertEqual(event["recurrenceRule"], ["FREQ=WEEKLY"])
            self.assertEqual(event["organizer"]["normalizedEmailAddress"], "organizer@example.invalid")
            self.assertEqual(event["attendees"][0]["normalizedEmailAddress"], "attendee@example.invalid")
            self.assertFalse(event["recurrenceExpanded"])
            with gzip.open(outlook_output / "contacts.ndjson.gz", "rt", encoding="utf-8") as source:
                contact = json.loads(next(source))
            self.assertEqual(contact["notes"], "Fictional note")
            self.assertEqual(contact["sourceParseStatus"], "complete")
            self.assertEqual(contact["representationStatus"], "readable")
            with gzip.open(outlook_output / "calendar-events.ndjson.gz", "rt", encoding="utf-8") as source:
                outlook_event = json.loads(next(source))
            self.assertEqual(outlook_event["description"], "Fictional description")
            self.assertEqual(outlook_event["sourceParseStatus"], "complete")
            self.assertEqual(outlook_event["representationStatus"], "readable")
            self.assertEqual(outlook_calendar["parseStatusCounts"], {"complete": 1})
            self.assertEqual(outlook_calendar["recurrenceCounts"], {"recurring": 1})

    def test_html_to_text_suppresses_active_content_and_never_loads_remote_resources(self) -> None:
        text, external, warnings = html_to_text(
            '<p>Fictional hello.</p><script>secret()</script><style>body{display:none}</style><img src="https://example.invalid/pixel">'
        )
        self.assertEqual(text, "Fictional hello.")
        self.assertTrue(external)
        self.assertEqual(warnings, [])

    def test_body_representation_classifier_prefers_real_plain_and_converts_nominal_html(self) -> None:
        converted, distribution = canonical_record(
            "<html><body><p>Fictional readable body.</p></body></html>",
            "<p>Fictional readable body.</p>",
            classify_nominal_plain=True,
        )
        self.assertEqual(converted["canonicalText"], "Fictional readable body.")
        self.assertEqual(distribution, {"html-to-text": 1})
        self.assertIn("nominal-plain-contained-html", converted["conversionWarnings"])
        self.assertNotRegex(converted["canonicalText"], r"<(?:html|body|p)\b")

        plain, _ = canonical_record(
            "Fictional actual plain body.",
            "<p>Fictional alternate body.</p>",
            classify_nominal_plain=True,
        )
        self.assertEqual(plain["canonicalTextSource"], "plain")
        self.assertIn("plain-and-html-disagree", plain["conversionWarnings"])

    def test_representation_classifier_distinguishes_shell_nested_and_rtf(self) -> None:
        shell, _ = canonical_record("", "<html><body><br></body></html>")
        self.assertEqual(shell["canonicalTextSource"], "empty")
        self.assertEqual(shell["representationAudit"]["category"], "genuinely-empty-html-shell")
        self.assertEqual(shell["representationAudit"]["outcome"], "legitimate-empty")

        nested, _ = canonical_record("", "&lt;div&gt;&lt;p&gt;Fictional nested text.&lt;/p&gt;&lt;/div&gt;")
        self.assertEqual(nested["canonicalText"], "Fictional nested text.")
        self.assertEqual(nested["canonicalTextSource"], "html-to-text")
        self.assertFalse(contains_active_markup(nested["canonicalText"]))

        rtf, _ = canonical_record(r"{\rtf1\ansi Fictional RTF text.\par Second line.}", "")
        self.assertEqual(rtf["canonicalText"], "Fictional RTF text.\nSecond line.")
        self.assertEqual(rtf["representationAudit"]["category"], "rtf-or-non-html-textual-representation")
        self.assertEqual(rtf["representationAudit"]["outcome"], "recovered")

    def test_multi_reason_selection_preserves_class_coverage_without_duplicate_rows(self) -> None:
        rows = [
            {"stableSourceIdentity": "fixture-001", "kind": "both"},
            {"stableSourceIdentity": "fixture-002", "kind": "second"},
        ]
        selected: list[dict[str, object]] = []
        coverage: list[dict[str, object]] = []
        select_review_class(
            source="fixture", section="messages", class_name="class-a", rows=rows,
            predicate=lambda row: row["kind"] == "both", selected=selected,
            identity_key="stableSourceIdentity", section_cap=2, coverage=coverage,
        )
        select_review_class(
            source="fixture", section="messages", class_name="class-b", rows=rows,
            predicate=lambda row: row["kind"] in {"both", "second"}, selected=selected,
            identity_key="stableSourceIdentity", section_cap=2, coverage=coverage,
        )
        select_review_class(
            source="fixture", section="messages", class_name="unavailable", rows=rows,
            predicate=lambda row: False, selected=selected,
            identity_key="stableSourceIdentity", section_cap=2, coverage=coverage,
        )
        self.assertEqual(len(selected), 1)
        self.assertEqual(selected[0]["selectionReasons"], ["class-a", "class-b"])
        self.assertTrue(coverage[1]["satisfiedByRowAlreadySelectedForAnotherClass"])
        self.assertEqual(coverage[1]["qualifyingRowCount"], 2)
        self.assertTrue(coverage[1]["truncatedByCap"])
        self.assertTrue(coverage[2]["unavailable"])

    def test_failed_representation_and_canonical_residue_audits_cover_all_field_families(self) -> None:
        with tempfile.TemporaryDirectory(prefix="representation-audit-") as directory:
            root = Path(directory)
            (root / "outlook").mkdir(parents=True)
            (root / "gmail").mkdir(parents=True)
            shell, _ = canonical_record("", "<html><body><br></body></html>")
            readable, _ = canonical_record("Fictional readable text.", "")
            message_rows = {
                "outlook": {"contentRecordId": "outlook-message-0001", **shell},
                "gmail": {"contentRecordId": "gmail-message-0001", **shell},
            }
            for source_name, row in message_rows.items():
                with gzip.open(root / source_name / "message-content.ndjson.gz", "wt", encoding="utf-8") as target:
                    target.write(json.dumps(row) + "\n")
            with gzip.open(root / "outlook/contacts.ndjson.gz", "wt", encoding="utf-8") as target:
                target.write(json.dumps({
                    "stableSourceIdentity": "outlook-contact-0001",
                    "notes": shell["canonicalText"],
                    "notesRepresentationAudit": shell["representationAudit"],
                }) + "\n")
            with gzip.open(root / "gmail/contacts.ndjson.gz", "wt", encoding="utf-8") as target:
                target.write(json.dumps({"stableSourceIdentity": "gmail-contact-0001", "notes": "Fictional note."}) + "\n")
            with gzip.open(root / "outlook/calendar-events.ndjson.gz", "wt", encoding="utf-8") as target:
                target.write(json.dumps({
                    "stableSourceIdentity": "outlook-event-0001",
                    "description": shell["canonicalText"],
                    "descriptionRepresentationAudit": shell["representationAudit"],
                }) + "\n")
            with gzip.open(root / "gmail/calendar-events.ndjson.gz", "wt", encoding="utf-8") as target:
                target.write(json.dumps({"stableSourceIdentity": "gmail-event-0001", "description": readable["canonicalText"]}) + "\n")
            result = build_failed_representation_audit(
                root,
                root / "failed-representation-audit.json",
                root / "failed-representation-review.html",
                root / "canonical-markup-residue-audit.json",
            )
            self.assertEqual(result["totals"]["failedBeforeRecovery"], 4)
            self.assertEqual(result["totals"]["legitimateEmpty"], 4)
            self.assertEqual(result["totals"]["failedAfterRecovery"], 0)
            self.assertEqual(result["totals"]["unresolved"], 0)
            self.assertTrue(result["passed"])
            residue = json.loads((root / "canonical-markup-residue-audit.json").read_text())
            self.assertEqual(residue["activeMarkupResidueCount"], 0)
            self.assertTrue(residue["passed"])
            report = (root / "failed-representation-review.html").read_text()
            self.assertIn('data-private-revealed="false"', report)

    def test_calendar_identity_normalizes_mailto_without_asserting_identity(self) -> None:
        identity, warnings = normalize_calendar_identity(
            "mailto:fixture@example.invalid",
            display_name="Fictional Fixture",
            role="REQ-PARTICIPANT",
            parameters={"CN": "Fictional Fixture"},
        )
        self.assertEqual(identity["normalizedEmailAddress"], "fixture@example.invalid")
        self.assertEqual(warnings, [])
        self.assertNotIn("personIdentity", identity)

    def test_event_affecting_unknown_calendar_line_fails_closed(self) -> None:
        with self.assertRaisesRegex(ValueError, "could not be safely classified"):
            prepare_ical_lines(
                b"BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Fictional\nnot-a-property\nEND:VEVENT\nEND:VCALENDAR\n",
                archive_ordinal=1,
            )

    def test_outlook_contact_photo_flag_and_field_coverage_are_source_grounded(self) -> None:
        with tempfile.TemporaryDirectory(prefix="contact-fields-") as directory:
            root = Path(directory)
            olm = root / "fixture.olm"
            with zipfile.ZipFile(olm, "w") as archive:
                archive.writestr(
                    "Accounts/fixture/Contacts.xml",
                    """<contacts><contact>
                    <OPFContactCopyDisplayName>Fictional Person</OPFContactCopyDisplayName>
                    <OPFContactCopyCompany>Fictional Organization</OPFContactCopyCompany>
                    <OPFContactCopyJobTitle>Fictional Title</OPFContactCopyJobTitle>
                    <OPFContactCopyContactImage>0</OPFContactCopyContactImage>
                    </contact></contacts>""",
                )
            output = root / "output"
            summary = extract_outlook_contacts(olm, output)
            self.assertEqual(summary["photoPresentCount"], 0)
            self.assertEqual(summary["photoSourceFlagFalseyCount"], 1)
            with gzip.open(output / "contacts.ndjson.gz", "rt", encoding="utf-8") as source:
                contact = json.loads(next(source))
            self.assertEqual(contact["organization"], "Fictional Organization")
            self.assertEqual(contact["title"], "Fictional Title")
            self.assertFalse(contact["photo"]["present"])
            audit = json.loads((output / "contact-field-coverage-audit.json").read_text())
            self.assertEqual(audit["photoSemanticConclusion"], "boolean-like-source-flag")
            self.assertEqual(audit["organizationCandidateTagCoverage"]["OPFContactCopyCompany"], 1)
            self.assertEqual(audit["titleCandidateTagCoverage"]["OPFContactCopyJobTitle"], 1)

    def test_signature_segmentation_is_bounded_and_footer_is_separate(self) -> None:
        text = (
            "Fictional authored prose.\n\nFictional Person\nFictional Title\n"
            "fixture@example.invalid\n+1 202 555 0100\n\n"
            "Unsubscribe from this fictional service.\nservice@example.invalid\n"
        )
        segmentation = segment_text(text)
        signature = next(span for span in segmentation["spans"] if span["kind"] == "signature")
        footer = next(span for span in segmentation["spans"] if span["kind"] == "automated-footer")
        self.assertGreaterEqual(signature["confidence"], 0.85)
        self.assertGreater(footer["start"], signature["start"])
        self.assertLess(len(text[signature["start"]:footer["start"]]), 2500)

    def test_signature_span_stops_before_quoted_history_and_later_footer(self) -> None:
        text = (
            "Fictional authored prose.\n\n--\nFictional Person\n"
            "fixture@example.invalid\n+1 202 555 0100\n\n"
            "On Tue, Fictional Writer wrote:\n> Fictional quoted history\n\n"
            "Unsubscribe from this fictional service.\n"
        )
        spans = segment_text(text)["spans"]
        signature = next(span for span in spans if span["kind"] == "signature")
        quoted = next(span for span in spans if span["kind"] == "quoted-history")
        footer = next(span for span in spans if span["kind"] == "automated-footer")
        self.assertLessEqual(signature["end"], quoted["start"])
        self.assertLess(signature["end"], footer["start"])
        signature_text = text[signature["start"]:signature["end"]]
        self.assertNotIn("quoted history", signature_text)
        self.assertNotIn("Unsubscribe", signature_text)

    def test_thread_candidates_require_participants_and_actual_time_distance(self) -> None:
        with tempfile.TemporaryDirectory(prefix="thread-evidence-") as directory:
            root = Path(directory)
            for source_name in ("outlook", "gmail"):
                source_root = root / source_name
                source_root.mkdir(parents=True)
                rows = []
                contents = []
                if source_name == "outlook":
                    rows = [
                        {
                            "stableSourceIdentity": "outlook-message-00000001",
                            "messageId": "fixture-1@example.invalid",
                            "inReplyTo": None,
                            "references": [],
                            "sender": {"normalizedAddress": "one@example.invalid"},
                            "to": [{"normalizedAddress": "two@example.invalid"}],
                            "cc": [],
                            "recordedAt": {"value": "2024-01-01T12:00:00"},
                        },
                        {
                            "stableSourceIdentity": "outlook-message-00000002",
                            "messageId": "fixture-2@example.invalid",
                            "inReplyTo": None,
                            "references": [],
                            "sender": {"normalizedAddress": "one@example.invalid"},
                            "to": [{"normalizedAddress": "two@example.invalid"}],
                            "cc": [],
                            "recordedAt": {"value": "2024-01-03T12:00:00"},
                        },
                        {
                            "stableSourceIdentity": "outlook-message-00000003",
                            "messageId": "fixture-3@example.invalid",
                            "inReplyTo": None,
                            "references": [],
                            "sender": {"normalizedAddress": "other@example.invalid"},
                            "to": [{"normalizedAddress": "third@example.invalid"}],
                            "cc": [],
                            "recordedAt": {"value": "2024-01-04T12:00:00"},
                        },
                    ]
                    contents = [
                        {"contentRecordId": row["stableSourceIdentity"], "normalizedSubject": "Fictional thread"}
                        for row in rows
                    ]
                (source_root / "message-index.ndjson").write_text(
                    "".join(json.dumps(row) + "\n" for row in rows),
                    encoding="utf-8",
                )
                with gzip.open(source_root / "message-content.ndjson.gz", "wt", encoding="utf-8") as target:
                    for row in contents:
                        target.write(json.dumps(row) + "\n")
            summary = build_thread_evidence(root, root / "thread-header-evidence.ndjson.gz")
            self.assertEqual(summary["evidenceTypeCounts"]["normalized-subject-participant-time"], 1)
            self.assertEqual(summary["evidenceTypeCounts"]["participants-actual-time-proximity"], 1)
            self.assertNotIn("normalized-subject", summary["evidenceTypeCounts"])

    def test_authoritative_self_identity_is_carried_without_new_ownership_and_signature_review_is_bounded(self) -> None:
        with tempfile.TemporaryDirectory(prefix="identity-evidence-") as directory:
            root = Path(directory)
            for source_name, sender_address in (
                ("outlook", "owned@example.invalid"),
                ("gmail", "unconfirmed@example.invalid"),
            ):
                source_root = root / source_name
                source_root.mkdir(parents=True)
                identity = f"{source_name}-message-00000001"
                index_row = {
                    "stableSourceIdentity": identity,
                    "sender": {"normalizedAddress": sender_address},
                    "to": [{"normalizedAddress": "recipient@example.invalid"}],
                    "cc": [],
                    "bcc": [],
                    "direction": "sent",
                    "recordedAt": {"year": 2024},
                }
                (source_root / "message-index.ndjson").write_text(json.dumps(index_row) + "\n")
                signature_text = (
                    "Fictional authored prose.\n\n--\nFictional Person\n"
                    f"{sender_address}\n+1 202 555 0100\n"
                )
                with gzip.open(source_root / "message-content.ndjson.gz", "wt", encoding="utf-8") as target:
                    target.write(json.dumps({
                        "contentRecordId": identity,
                        "canonicalText": signature_text,
                        "segmentation": segment_text(signature_text),
                    }) + "\n")
                for name in ("contacts.ndjson.gz", "calendar-events.ndjson.gz"):
                    with gzip.open(source_root / name, "wt", encoding="utf-8"):
                        pass
            authoritative = root / "mail-identities.json"
            authoritative.write_text(json.dumps({
                "version": 1,
                "identities": [{"label": "Fictional owner", "addresses": ["owned@example.invalid"], "aliases": []}],
            }))
            preflight = build_identity_evidence(
                root,
                root / "identity-evidence.ndjson.gz",
                root / "self-review.json",
                root / "preflight.json",
                authoritative,
            )
            review = json.loads((root / "self-review.json").read_text())
            owned = next(row for row in review["candidates"] if row["address"] == "owned@example.invalid")
            unconfirmed = next(row for row in review["candidates"] if row["address"] == "unconfirmed@example.invalid")
            self.assertTrue(owned["authoritativeOwnershipConfirmed"])
            self.assertTrue(owned["selected"])
            self.assertFalse(owned["newReviewSelection"])
            self.assertFalse(unconfirmed["authoritativeOwnershipConfirmed"])
            self.assertFalse(unconfirmed["selected"])
            self.assertFalse(unconfirmed["newReviewSelection"])
            self.assertEqual(preflight["authoritativeOwnershipConfirmedCandidateCount"], 1)
            self.assertEqual(preflight["newReviewSelectionCount"], 0)
            signature_review = json.loads((root / "identity-evidence-review.json").read_text())
            self.assertEqual(signature_review["signatureCandidateCount"], 2)
            self.assertGreater(signature_review["boundedSampleCount"], 0)
            self.assertTrue(signature_review["personMergeOrOwnershipDecisionAccepted"] is False)
            report = (root / "person-resolution-evidence-quality-report.html").read_text()
            self.assertIn('data-private-revealed="false"', report)

    def test_integrity_closeout_decisions_all_start_pending(self) -> None:
        with tempfile.TemporaryDirectory(prefix="integrity-closeout-") as directory:
            working = Path(directory) / "working"
            root = working / "deep-context"
            (root / "outlook").mkdir(parents=True)
            (root / "gmail").mkdir(parents=True)
            def write(relative: str, value: object) -> None:
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(value))
            write("failed-representation-audit.json", {"totals": {"failedBeforeRecovery": 1, "failedAfterRecovery": 0, "recovered": 0, "legitimateEmpty": 1, "unresolved": 0}, "passed": True})
            write("canonical-markup-residue-audit.json", {"activeMarkupResidueCount": 0, "passed": True})
            write("quality-selection-coverage.json", {"classCount": 4, "unavailableClassCount": 1, "passed": True})
            write("outlook/attachment-reference-reconciliation.json", {"logicalAttachmentReferenceCount": 3, "allMatchedLogicalReferenceCount": 2, "passed": True})
            write("identity-evidence-summary.json", {"evidenceRows": 5})
            write("identity-evidence-review.json", {"signatureCandidateCount": 2, "boundedSampleCount": 2})
            write("outlook/contact-field-coverage-audit.json", {"photoPresentCount": 0})
            write("gmail/google-contacts-property-reconciliation.json", {"accountedMetadataOccurrences": {"PHOTO": 1}})
            write("thread-header-evidence-summary.json", {"edgeRows": 7})
            write("deep-context-reconciliation.json", {
                "passed": True,
                "requiredProbeFamilyCoverage": {
                    "requiredProbeFamilyCount": 8,
                    "safeProbeFamilyCount": 8,
                    "passed": True,
                },
            })
            (working / "self-identities.deep-review.json").write_text(json.dumps({"authoritativeOwnershipConfirmedCandidateCount": 1}))
            result = build_integrity_closeout(
                root,
                root / "integrity-closeout.review.json",
                root / "integrity-closeout-report.html",
            )
            self.assertEqual(result["decisionCount"], 28)
            self.assertEqual(result["pendingDecisionCount"], 28)
            self.assertEqual(result["acceptedDecisionCount"], 0)
            self.assertTrue(result["phase5BBlocked"])
            self.assertTrue(all(row["decision"] == "pending" for row in result["decisions"]))
            report = (root / "integrity-closeout-report.html").read_text()
            self.assertIn('data-private-revealed="false"', report)

    def test_outlook_attachment_reconciliation_separates_duplicate_and_ambiguous_references(self) -> None:
        with tempfile.TemporaryDirectory(prefix="attachment-reconciliation-") as directory:
            root = Path(directory)
            olm = root / "fixture.olm"
            exact_path = "Accounts/one/com.microsoft.__Attachments/fixture.bin"
            ambiguous_path = "Accounts/two/com.microsoft.__Attachments/fixture.bin"
            message_path = "Accounts/one/com.microsoft.__Messages/Inbox/message_00001.xml"
            with zipfile.ZipFile(olm, "w") as archive:
                archive.writestr(exact_path, b"synthetic")
                archive.writestr(ambiguous_path, b"synthetic")
                archive.writestr(
                    message_path,
                    f"""<emails><email><OPFMessageCopyBody>Fictional body.</OPFMessageCopyBody><OPFMessageCopyAttachmentList>
                    <messageAttachment OPFAttachmentName="fixture.bin" OPFAttachmentURL="{exact_path}" OPFAttachmentContentFileSize="9"/>
                    <messageAttachment OPFAttachmentName="fixture.bin" OPFAttachmentURL="{exact_path}" OPFAttachmentContentFileSize="9"/>
                    <messageAttachment OPFAttachmentName="fixture.bin" OPFAttachmentContentFileSize="9"/>
                    </OPFMessageCopyAttachmentList></email></emails>""",
                )
            base = root / "base.ndjson"
            base.write_text(json.dumps({
                "sourceEntryPath": message_path,
                "to": [], "cc": [], "bcc": [], "warnings": [],
            }) + "\n")
            output = root / "output"
            extract_outlook_messages(olm, base, output)
            value = json.loads((output / "attachment-reference-reconciliation.json").read_text())
            self.assertEqual(value["duplicateLogicalReferenceCount"], 1)
            self.assertEqual(value["firstMatchedLogicalReferenceCount"], 1)
            self.assertEqual(value["allMatchedLogicalReferenceCount"], 2)
            self.assertEqual(value["ambiguousPhysicalMatchCount"], 1)
            self.assertEqual(value["matchedUniquePhysicalEntryCount"], 1)
            self.assertEqual(value["unreferencedPhysicalEntryCount"], 1)
            self.assertFalse(value["filenameOnlyMatchTreatedAsExact"])
            self.assertFalse(value["physicalAttachmentEntriesOpened"])
            self.assertEqual(
                value["byteMetrics"]["allLogicalDeclaredBytes"],
                value["byteMetrics"]["firstMatchedLogicalDeclaredBytes"]
                + value["byteMetrics"]["duplicateLogicalDeclaredBytes"]
                + value["byteMetrics"]["unmatchedLogicalDeclaredBytes"]
                + value["byteMetrics"]["ambiguousLogicalDeclaredBytes"],
            )
            self.assertEqual(value["matchEvidenceCounts"], {
                "exactSourceReference": 2,
                "uniqueNormalizedFilenamePlusSize": 0,
                "ambiguousCandidateSet": 1,
                "unmatched": 0,
            })

    def test_duplicate_zip_paths_receive_occurrence_qualified_identities_and_do_not_collapse(self) -> None:
        with tempfile.TemporaryDirectory(prefix="duplicate-zip-path-") as directory:
            root = Path(directory)
            olm = root / "fixture.olm"
            attachment_path = "Accounts/fixture/com.microsoft.__Attachments/duplicate.bin"
            message_path = "Accounts/fixture/com.microsoft.__Messages/Inbox/message_00001.xml"
            with zipfile.ZipFile(olm, "w") as archive:
                archive.writestr(attachment_path, b"first")
                archive.writestr(attachment_path, b"second")
                archive.writestr(
                    message_path,
                    f"""<emails><email><OPFMessageCopyBody>Fictional.</OPFMessageCopyBody>
                    <OPFMessageCopyAttachmentList><messageAttachment OPFAttachmentName="duplicate.bin"
                    OPFAttachmentURL="{attachment_path}" OPFAttachmentContentFileSize="5"/>
                    </OPFMessageCopyAttachmentList></email></emails>""",
                )
            base = root / "base.ndjson"
            base.write_text(json.dumps({"sourceEntryPath": message_path, "to": [], "cc": [], "bcc": [], "warnings": []}) + "\n")
            output = root / "output"
            extract_outlook_messages(olm, base, output)
            reconciliation = json.loads((output / "attachment-reference-reconciliation.json").read_text())
            self.assertEqual(reconciliation["duplicateZipCentralDirectoryPathCount"], 1)
            self.assertTrue(reconciliation["duplicateZipPathsUseOccurrenceQualifiedPhysicalIdentities"])
            self.assertEqual(reconciliation["physicalAttachmentEntryCount"], 2)
            self.assertEqual(reconciliation["ambiguousPhysicalMatchCount"], 1)
            with gzip.open(output / "physical-attachment-index.ndjson.gz", "rt", encoding="utf-8") as source:
                physical_ids = [json.loads(line)["physicalAttachmentId"] for line in source]
            self.assertEqual(len(set(physical_ids)), 2)


if __name__ == "__main__":
    unittest.main()
