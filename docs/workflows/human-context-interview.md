# Human context interview

The human context interview records private background that may make later archive interpretation more meaningful. It does not inspect the archive or produce archive evidence.

Run:

```sh
npm run mail -- context interview
```

The numbered terminal menu adds or edits one record at a time. Every completed record is saved immediately. Rerunning the command resumes the existing context pack and creates a timestamped JSON backup before edits.

## Private outputs

- `working/context/human-context.json`
- `working/context/human-context-summary.md`
- Timestamped backups beside the JSON file when an existing pack is resumed

Everything under `working/` is ignored and private. The tool uses only the Python standard library, makes no network requests, and does not read source archives, messages, Contacts, Calendar, financial records, or attachments.

## A useful starting scope

Begin with:

- 10–20 central people and their roles;
- 15–30 major timeline anchors, periods, or changes;
- primary communication channels and the periods when each mattered;
- the [seven original human questions](../questions.md), recorded as questions or hypotheses.

Add important residences and meaningful places as they become relevant. Approximate dates such as `2007`, `2016-04`, or `unknown` are valid.

Do not try to create an exhaustive autobiography. In particular, do not enter exhaustive medical details, raw financial transactions, or every acquaintance. Prefer context that could change how a later observation should be interpreted.

## Interpretation boundary

The context pack is enrichment, not ground truth. It deliberately separates:

- user-supplied known facts;
- memories or interpretations;
- questions to test;
- uncertainty and alternative explanations;
- do-not-infer notes.

Archive-derived evidence is not created by this interview. Any future analysis must preserve the distinction between user memory and archive evidence, show uncertainty, and avoid turning a remembered interpretation into an archive-supported conclusion.

## Sections

People can record roles, relationship periods or role changes, user-confirmed email addresses, physical or geographic addresses, communication channels, importance, facts, memories, changes over time, questions, do-not-infer notes, and confidence. Email identity mappings remain a distinct field and are never inferred from a physical address or a similar display name.

Timeline records can describe events or periods with a category, approximate start and end, place, people, description, why the item may matter, tags, facts, memories, questions, uncertainty, and confidence.

Places and communication channels keep their own periods, associated people, facts, memories, changes, questions, and uncertainty. Questions and hypotheses keep the original question separate from current expectations, surprising outcomes, needed evidence, and importance.

Record IDs are stable opaque values. Editing a record preserves its ID.
