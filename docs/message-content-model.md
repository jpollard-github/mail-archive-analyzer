# Message content model

Each source has a compact `message-index.ndjson`, a compressed `message-content.ndjson.gz`, and a compressed `attachments.ndjson.gz`. A stable source identity connects the records. Gmail and Outlook remain separate.

Each content record stores one `canonicalText` with a `canonicalTextSource` of `plain`, `html-to-text`, `empty`, or `failed`. A nominal plain Outlook field is classified before selection. Actual readable plain text wins; HTML-like nominal plain and HTML alternatives pass through the safe converter. A nonempty markup representation with no readable result is `failed` with `html-conversion-empty`, not raw markup presented as text. Raw active HTML is not persisted. The record retains representation presence, lengths, digests, external-URL presence, conversion warnings, and line-ending metadata without duplicating a second full body.

Phase 5A.2 additionally records `sourceParseStatus`, `representationStatus`, `representationWarnings`, and a bounded representation audit. Empty shells, suppressed-only templates, image-only markup, nested/encoded HTML, RTF-like text, malformed recoverable markup, and unresolved representations remain distinct. Deterministic recovery preserves the before/after canonical source. A full-stream residue audit fails closed if canonical text retains active HTML-like markup.

Authored text, quoted or forwarded history, signature, and automated-footer candidates are offsets into `canonicalText`. Every span has bounded start/end offsets, a reason code, and a confidence. Signatures detected from contact clusters, mobile markers, or delimiters end before later history or automated footers. Signature-derived identity evidence requires confidence `>= 0.85`. Candidate spans may overlap; authored text ends at the earliest candidate marker. Segmentation is reversible metadata, not a certainty claim.

The HTML converter never executes markup or fetches resources. Script, style, form, object, embed, and SVG content is suppressed. Gmail non-text MIME payloads are counted at the encoded boundary only. OLM attachment binary entries are never opened. Attachment filenames are evidence, not truth.

Fictional shape example:

```json
{"contentRecordId":"fixture-0001","canonicalText":"Hello, fixture.","canonicalTextSource":"plain","textLength":15,"segmentation":{"spans":[{"kind":"authored-text","start":0,"end":15,"reasonCode":"before-first-history-signature-or-footer-marker","confidence":0.7}]}}
```
