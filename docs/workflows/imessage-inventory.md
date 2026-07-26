# iMessage snapshot inventory

This workflow inventories a complete local macOS Messages snapshot without selecting or decoding message-body columns. Before any copy or SQLite open, it streams SHA-256 hashes for `chat.db` and any present WAL/SHM files. It then copies those files into an ephemeral local temporary directory, opens only the temporary database in SQLite read-only and query-only modes, runs aggregate queries, and removes the temporary copy. After all reads, it hashes the source files again. A byte or presence change fails closed before either existing output is replaced.

The inventory is private and ignored. It does not recover deleted messages, inspect attachment contents, resolve handles to people, or merge iMessage identities with email identities.

## Prepare the snapshot

First create a snapshot outside the repository using your normal local backup process. Then copy the complete `Messages` directory into the ignored private-data area:

```bash
mkdir -p private-data/imessage

ditto ~/Documents/imessage-snapshot/Messages \
  private-data/imessage/Messages

git check-ignore -v private-data/imessage/Messages/chat.db
```

If `git check-ignore` prints nothing, stop and fix `.gitignore` before continuing. Do not upload or commit the snapshot.

Keep these files together exactly as captured:

```text
private-data/imessage/Messages/
  chat.db
  chat.db-wal
  chat.db-shm
  Attachments/
```

The WAL and SHM files can contain state needed to view the snapshot consistently. Do not vacuum, checkpoint, migrate, or open the copied database with a tool that may write to it.

## Run the inventory

The default command is:

```bash
npm run mail -- imessage inventory
```

The workflow stops clearly if `chat.db` is missing. Optional arguments select the private top-handle limit or a different local snapshot:

```bash
npm run mail -- imessage inventory --top 30
npm run mail -- imessage inventory --database <path>
```

Default ignored outputs:

```text
working/context/imessage-inventory.json
working/context/imessage-inventory-summary.md
```

The JSON retains private top-handle values for local review. The Markdown summary omits handles and uses these sections:

- Source snapshot integrity
- Messages coverage
- Services and direction
- Participants and chats
- Attachments
- Deleted/orphan indicators
- Warnings
- Next decision

## What it measures

The inventory reports source-snapshot hash reconciliation plus aggregate message, direction, service, handle, chat, join-table, attachment-reference, referenced-file, date-range, possible-orphan, deletion-related schema, and SQLite `quick_check` counts. The JSON records before/after presence and SHA-256 for the three logical SQLite files. Timestamp scale is detected from the stored Apple-epoch date range so both older seconds-based and current high-resolution schemas can be handled without assuming one fixed unit.

Attachment filenames are used transiently only to map references into the copied `Attachments/` directory. The tool calls filesystem metadata operations to determine presence and size; it never opens attachment files and never persists attachment names or paths.

Message-body columns are not selected or decoded. The script inspects table and column names dynamically because Messages schemas vary by macOS version, but persisted schema details are limited to explicitly deletion/recovery-related columns and their aggregate marker counts.

## Interpretation limits

- An orphan row not linked through `chat_message_join` is a recovery candidate only. It is not proof of deletion.
- A deletion or recovery-related schema marker does not guarantee that a body is recoverable.
- iCloud Messages can leave attachment metadata references without local files.
- A handle may be a phone number, email address, service identifier, or group participant. Frequency does not establish a natural-person identity.
- The inventory does not recover deleted messages.
- The inventory does not yet import iMessage bodies into archive analysis.
- The inventory does not establish iCloud completeness, deletion, recoverability, or natural-person identity.

Review snapshot completeness, the date range, join reconciliation, missing attachment references, and `quick_check` before deciding whether any separately authorized future import or recovery experiment is appropriate.

After the inventory is stable, use the [private iMessage handle review](imessage-handle-review.md) to classify participants through explicit human decisions before considering any separately authorized body-level work.
