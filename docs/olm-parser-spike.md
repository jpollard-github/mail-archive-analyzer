# OLM parser feasibility spike

Status: folder enumeration proven; full metadata parsing remains unresolved.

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

Folder enumeration is resolved, but normalized message metadata is not. The best next experiment is a fixture-first, streaming reader for selected XML entries using a reviewed local ZIP library or a narrowly scoped OLMReader spike. It must prove date/message-ID extraction on synthetic data, then on a very small number of real entries without printing content, before any bulk pass.
