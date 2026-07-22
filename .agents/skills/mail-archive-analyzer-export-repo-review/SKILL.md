---
name: mail-archive-analyzer-export-repo-review
description: Export this mail-archive-analyzer repository for source review while proving that private mail data and generated records are excluded. Use when asked to create, inspect, or reveal a repository-review ZIP for this project.
---

# Export repository review

1. Read `AGENTS.md` and `README.md`.
2. Confirm the current directory is the repository root and `package.json` defines `zip:repo-review`.
3. Run only `npm run zip:repo-review` to create the ZIP. Do not invoke the TypeScript script directly or add ad hoc files.
4. Parse the JSON output and require a relative path under `repo-reviews/` ending in `.zip`.
5. Inspect the exact ZIP with `unzip -Z1 <validated-path>`.
6. Fail if the listing contains anything under `private-data/` except the three fictional committed files `mail-identities.example.json`, `correspondent-aliases.example.json`, and `person-email-map.example.json`. Also fail on `working/`, Takeout archives, `.olm`, `.pst`, `.ost`, `.mbox`, `.ics`, `.vcf`, `.vcard`, NDJSON/JSONL records, Gmail indexes, extracted messages or attachments, generated reports, dependencies, build output, or another review archive.
7. On macOS only, reveal the validated ZIP itself with `open -R <validated-path>`. Never reveal or open a mail archive.
8. Report the ZIP path, byte size, file count, privacy-check result, and Finder status. Do not commit the ZIP.
