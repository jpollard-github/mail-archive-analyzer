# OLM parser feasibility spike

Status: folder enumeration, central-directory composition, minimal time metadata, envelope correspondent extraction, and descriptive private reporting proven; content parsing remains deferred.

## Proven locally

`file`, the leading signature, and `unzip -Z -t` identify the real OLM as a valid ZIP container. Listing its central directory requires no extraction. It contains 11,935 entries. All 8,046 message entries match the Outlook path shape `Accounts/<account>/com.microsoft.__Messages/<folder...>/message_NNNNN.xml`; all message parents have explicit folder directory entries. There are 267 explicit mailbox folder paths: 261 under account roots and six empty folders under OLM's `Local` root. In total, 124 folders contain messages and 143 are empty. Thirteen messages are in nested folder paths. This proves a local, counts-only strategy without opening message XML.

The implemented command invokes the system `unzip -Z1`, derives account/folder paths, counts matching message entries, sorts normalized paths, and writes only counts to ignored `working/folder-summary.json`. It makes no network calls and adds no parser dependency.

The archive-family inventory uses Python `zipfile.ZipInfo` central-directory metadata only. It classifies every directory and file entry from sanitized structural path markers and sums stored compressed/uncompressed member sizes without opening or decompressing any member. The difference between the OLM file size and summed compressed member bytes is reported as structural overhead; that difference combines local headers, central-directory records, descriptors, and other ZIP structure rather than one precise technical category. Unknown structures remain `other` pending manual review instead of being guessed.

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

TypeScript now lexically validates recorded year, month, day, and clock components without constructing a JavaScript `Date`. The private activity summary and self-contained HTML report use only time, folder, extraction-status, and archive-family aggregates. Real folder names remain only in ignored private outputs and are masked by default whenever the report opens. The report makes no network requests and embeds no Message-IDs, source entry paths, raw timestamps, subjects, people, addresses, attachment data, calendar content, bodies, message HTML, or excerpts.

## Proven correspondent envelope mapping

A deterministic 75-message probe established the envelope structure without printing values. It included all five records that were partial in the earlier minimal index. Each sampled document used the `emails/email` root shape and parsed successfully. `OPFMessageCopySenderAddress` and the `OPFMessageCopyToAddresses`, `OPFMessageCopyCCAddresses`, `OPFMessageCopyBCCAddresses`, and `OPFMessageCopyReplyToAddresses` containers hold `emailAddress` elements. Mailbox values are stored in the generic attributes `OPFContactEmailAddressName`, `OPFContactEmailAddressAddress`, and `OPFContactEmailAddressType`. The sample observed sender containers in 73 records, To containers in 74, CC in three, BCC in zero, and Reply-To in 17. It also observed `OPFMessageCopyThreadIndex` in all 75, but thread and reply-to values are not retained in this phase.

The correspondent adapter streams one member at a time, disables external entities, ignores all non-envelope text, and writes a separate private index without altering `message-metadata.ndjson`. The single bulk pass wrote all 8,046 rows: 7,984 complete, 62 partial, and zero failed; 7,998 had a sender, 8,033 had recipients, and 8,045 had at least one correspondent key. No private identity configuration existed, so all 8,046 directions correctly remain `unknown`.

Address comparisons are trimmed and lowercased, while display-name casing is preserved. Name-only keys are explicitly lower confidence. Direction uses only ignored `mail-identities.json`: sent means self sender plus a non-self recipient; received means non-self sender plus a self recipient; self means every usable envelope address is self; mixed captures both self and non-self patterns not fitting those rules; otherwise direction is unknown. Alias candidates are never merged automatically.

## Unicode audit and manual identity checkpoint

The existing 8,046-row correspondent index was audited without rereading the full OLM. Across display names, addresses, and folder paths, the audit found zero instances of U+FFFD, U+00C5, U+00E5, U+00C3, U+00C2, the common `â` prefix, combining marks, non-breaking spaces, zero-width characters, disallowed controls, malformed surrogates, or non-NFC strings. Four display-name strings would change under NFKC, but NFKC is diagnostic only. Eight display-name strings and 22 address strings matched the coarse repeated-character diagnostic.

A capped source comparison opened only eight selected message entries. Seven repeated-character display-name hashes matched the raw XML exactly; one did not match a raw envelope-name hash and remains a manual normalization-path review item. Those eight repeated-character diagnostics are separate from the visible report defect and are not evidence of it. No exact reversible mojibake or NFC repair was available, and no address changed. The normalized private index preserves `rawName`, the normalized display name, and normalization metadata for every name.

The suspicious visible separator artifact was introduced only when the browser decoded UTF-8 Base64 reveal JSON by passing the binary string from `atob()` directly to `JSON.parse`. Audited raw display names, addresses, and folder paths did not contain the artifact. The report now converts those bytes through a fatal UTF-8 `TextDecoder` before parsing, and uses an ASCII label separator. The source XML and normalized NDJSON did not require global character repair, and no raw correspondent value was mutated.

The identity review presented 1,014 candidates without automatic selections. The archive owner explicitly selected seven owned mailbox identities; the ignored configuration validated, and direction was recomputed from the existing normalized index without rereading the OLM. All 8,046 rows reconciled. Person mapping likewise uses only a private validated map; candidate groups never imply or cause a merge. The sanitized-review generator removes names, addresses, domains, folders, identifiers, paths, raw timestamps, notes, and reveal data while retaining counts and stable masks.

Google Takeout is now handled by a separate source bridge documented in [Google Takeout bridge](../reference/google-takeout.md). It does not change the OLM parser or indexes.

Subjects, attachment contents, calendar/contact/task/note payloads, bodies, message HTML, sentiment, automatic person matching, semantic interpretation, Gmail/MBOX merge, cloud/AI processing, and GhostLynks export remain outside this boundary.
