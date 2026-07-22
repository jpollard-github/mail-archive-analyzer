# OLM parser feasibility spike

Status: folder enumeration and minimal sent-time/Message-ID extraction proven; richer metadata remains deferred.

## Proven locally

`file`, the leading signature, and `unzip -Z -t` identify the real OLM as a valid ZIP container. Listing its central directory requires no extraction. It contains 11,935 entries. All 8,046 message entries match the Outlook path shape `Accounts/<account>/com.microsoft.__Messages/<folder...>/message_NNNNN.xml`; all message parents have explicit folder directory entries. There are 267 explicit mailbox folder paths: 261 under account roots and six empty folders under OLM's `Local` root. In total, 124 folders contain messages and 143 are empty. Thirteen messages are in nested folder paths. This proves a local, counts-only strategy without opening message XML.

The implemented command invokes the system `unzip -Z1`, derives account/folder paths, counts matching message entries, sorts normalized paths, and writes only counts to ignored `working/folder-summary.json`. It makes no network calls and adds no parser dependency.

## Candidates reviewed

- Microsoft documents OLM as Outlook for Mac's local archive/import format but does not publish a parser specification.
- `teverett/OLMReader` is source-available under BSD-2-Clause, actively updated in 2026, uses local ZIP entry streams, and has no telemetry evident in the reviewed source. It parses OLM object XML but does not expose mailbox folder hierarchy/counts directly; adopting Java/Maven is unnecessary for the current milestone.
- `PeterWarrington/olm-convert` is source-available under MIT, updated in 2026, uses Python's local `zipfile`, and demonstrates that message ZIP paths preserve account and folder hierarchy. Its converter reads message XML and writes extracted content, so it was used only as documentation for the central-directory strategy and was not installed or run on the archive.
- `@technical-1/email-archive-parser` is source-available under MIT and current, with JSZip as its only runtime dependency and no package install scripts. Its Node implementation calls `readFileSync` on the entire archive, parses content, and assigns a fixed `inbox` folder ID. It is not suitable for a 1.67 GB counts-only folder inventory and was not installed.

No candidate package, native binary, system-wide software, or production dependency was installed. No archive data was sent over the network.

## Remaining blocker and next experiment

The Python 3.12.5 standard-library adapter streams each selected ZIP member directly through SAX. It retains character data only for `OPFMessageCopySentTime` and `OPFMessageCopyMessageID`; external entities are disabled. It never extracts the ZIP, retains a message tree, or stores subject, participant, attachment, body, HTML, or excerpt fields.

A deterministic 50-entry real-archive probe covered the full sorted list, the sole message-bearing root, and a nested-folder message. The archive has two message roots, but the `Local` root has no message entries, so it cannot contribute a sampled message. All 50 XML documents parsed; both candidate elements were present in all 50. XML sizes ranged from 4,198 to 401,004 uncompressed bytes with a 40,749.68-byte average. All 50 sampled sent times were ISO-like date-times without an explicit timezone.

The single bulk pass discovered and wrote 8,046 unique rows: 8,041 complete, five partial, and zero failed. Sent time was present in 8,042 rows and Message-ID in 8,045. Folder totals reconciled exactly with all 267 folders and 8,046 prior message counts. The observed unambiguous year range is 2007–2026; timestamps without offsets remain marked `unknown` and are not treated as UTC.

The next metadata experiment, if requested, is to decide whether another non-content field is valuable enough to add. Correspondents, subjects, attachments, bodies, HTML, and semantic interpretation remain outside this boundary.
