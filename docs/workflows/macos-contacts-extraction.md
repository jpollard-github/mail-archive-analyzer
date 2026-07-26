# macOS Contacts extraction

This local-only workflow exports every readable public Contacts.framework field into ignored private outputs and builds the exact-value index used for iMessage matching.

Stage exactly one aggregate VCF, one `.abbu` directory package, and one raw `AddressBook/` preservation copy under `private-data/contacts/macos/`, then run:

```bash
npm run mail -- contacts macos extract
npm run mail -- contacts macos status
```

The first extraction may trigger the macOS Contacts permission prompt. Authorized, denied, restricted, not-determined, and framework-unavailable states are handled explicitly; incomplete authorization is not reported as success.

Contacts.framework is the canonical semantic source. Unified and non-unified contacts, containers, groups and memberships, scalar identity fields, every repeated communication/address/date/relation value, notes, public-field availability, images, and framework vCards are preserved privately. The aggregate VCF is parsed as a lossless property cross-check, including repeated, grouped, parameterized, quoted-printable, base64, charset, unknown, and Apple `X-` properties. Embedded images are written with opaque filenames; URI values are retained privately and never fetched.

The `.abbu` and raw AddressBook directories are immutable, overlapping preservation views. Their sorted file manifests and database/WAL/SHM structure are compared but never added as separate contact populations. Undocumented SQLite schemas are not the semantic contract, and the tool never imports into or modifies the live Contacts store.

Outputs are atomic, mode `0600` inside mode-`0700` private directories:

```text
working/context/macos-contacts.ndjson.gz
working/context/macos-contacts-raw-vcard.ndjson.gz
working/context/macos-contacts-summary.md
working/context/macos-contact-handle-index.json
private-data/contacts/macos/extracted-vcards/
private-data/contacts/macos/extracted-images/
```

Status prints aggregates only. Outlook/Gmail Contact matching, network access, message or attachment reads, identity guesses, and relationship interpretation are outside this workflow.
