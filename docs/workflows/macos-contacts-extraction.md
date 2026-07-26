# macOS Contacts extraction

The staged all-contacts VCF is the canonical semantic source for the current Mac Contacts/iMessage closeout. The default command needs no live Contacts permission:

```bash
npm run mail -- contacts macos extract
npm run mail -- contacts macos status
```

It creates exactly one canonical private contact per vCard block and retains a separate lossless raw-property stream. The projection covers every field actually present, including names, nicknames and phonetic names, organizations, titles and roles, repeated phones/emails/URLs/addresses/dates/relations, social and instant-message fields, categories, notes, identifiers, revisions, grouped Apple labels, photos, and unknown or Apple-specific properties. Missing fields are not invented.

Every record carries the staged source hash, card ordinal and hash, opaque local ID, parser version, extraction time, explicit source identifiers when present, and a raw-property reference. Phone/email occurrences retain labels, property ordinals, exact normalized keys, and normalization rules. Embedded images use opaque private filenames and hashes; image URIs are retained privately and never fetched.

The `.abbu` package and raw AddressBook directory are immutable, overlapping preservation views. Their sorted manifests and database/WAL/SHM structure are compared but never added as separate contact populations. Undocumented SQLite tables are not parsed semantically.

Contacts.framework is optional enrichment:

```bash
npm run mail -- contacts macos extract -- --framework-enrichment
```

Enrichment is written separately and never replaces VCF fields or gates the canonical stream, handle index, or iMessage matching. Denied, unavailable, failed, and not-requested states are informational; a failed attempt preserves any previous successful enrichment output.

Normal private outputs are:

```text
working/context/macos-contacts.ndjson.gz
working/context/macos-contacts-raw-vcard.ndjson.gz
working/context/macos-contacts-summary.md
working/context/macos-contact-handle-index.json
working/context/macos-contacts-extraction.json
private-data/contacts/macos/extracted-vcards/
private-data/contacts/macos/extracted-images/
```

Governance permits only exact unique normalized phone/email auto-matches. Collisions require human review; no exact match stays unresolved; manual decisions take precedence. Contact-card co-membership does not prove historical ownership. Fuzzy, suffix-only, name, frequency, relationship, and automatic cross-source person inference are prohibited. Outlook/Gmail Contacts remain source-separated and deferred.

Status prints aggregates only. The workflow has no network access and reads no message bodies, attachment data, or deleted-message content.
