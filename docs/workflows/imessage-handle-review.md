# iMessage Contact matching and exception review

Mac Contacts is the primary identity source for iMessage handles. Run the private pipeline in order:

```bash
npm run mail -- contacts macos extract
npm run mail -- imessage match-contacts
npm run mail -- imessage review-handles
```

The matcher automatically attaches an exact normalized phone or email value to one canonical staged-vCard Contact card when exactly one card contains that value. Match records retain the card source, comparison key, normalization rule, candidate count, and automatic/manual outcome. This is structural card identification, not proof of relationship meaning, current ownership, or ownership throughout the archive’s history. Exact collisions remain ambiguous, and unmatched values remain unresolved. No name, frequency, timing, location, message text, or social-context inference is used.

The review command is exception-only by default. It skips exact unique matches and queues ambiguous matches, unmatched or nonstandard values, deferred cases, and manual edits. `--all` permits inspection of the full set. Existing manual decisions override automatic results and are never silently rewritten.

```bash
npm run mail -- imessage review-handles -- --status
npm run mail -- imessage review-handles -- --all
```

Status is aggregate-only. Interactive review shows candidate card labels and Contact details before aggregate iMessage evidence, then the raw handle as supporting information. A timestamped private backup is made before the first edit of an existing decision file.

The workflow reads the Messages snapshot, its completed inventory, the private macOS Contact handle index, and the existing private decision file. Outlook and Gmail derived Contacts are deliberately not default matching inputs. It writes only ignored private outputs under `working/context/` and `private-data/imessage/`.

The database, WAL, and SHM are hashed before and after a read-only staged query. Mutation fails closed. Message bodies, attachment metadata and files, deleted-message recovery, network services, and relationship interpretation are outside this workflow.
