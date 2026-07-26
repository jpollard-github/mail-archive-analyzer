# Contacts and Calendar extraction

## macOS Contacts for iMessage

The macOS workflow uses public Contacts.framework as its canonical semantic source and privately exports all readable public fields, unified and non-unified views, containers, groups and memberships, images, and vCards. Public-key availability and omissions are explicit. The staged VCF, `.abbu`, and raw AddressBook directory are immutable preservation and cross-check inputs, not additional contact corpora. See [macOS Contacts extraction](../workflows/macos-contacts-extraction.md).

The compact private handle index contains only phone/email matching evidence and Contact-card communication values. Exact unique equality may identify a unified Mac Contact card automatically for iMessage; collisions stay ambiguous. It does not establish natural-person identity, relationship meaning, current ownership, or historical ownership. Outlook and Gmail Contact matching is deliberately deferred from this workflow.

## Outlook and Google sources

Outlook Contacts XML and Google vCard members produce separate compressed streams. Outlook notes use the same representation classifier and safe HTML-to-text converter as message bodies. Google grouped properties such as `item1.EMAIL` are split into a group and base property; `item1.X-ABLABEL` is associated with the other properties in that group. Records retain nonempty aliases, all address/phone/URL occurrences, group and label evidence, preference parameters, organization fields, dates, categories, notes, and warnings. Photo fields record presence and declared metadata only; embedded or separate photo bytes are never decoded or persisted.

Outlook Calendar XML and Google iCalendar members also remain separate. Outlook descriptions are representation-classified and safely converted. Organizers and attendees retain the raw private value, decoded display name, normalized `mailto:` address when valid, role, response state, and source parameters; none asserts a person. Events retain UID, title, start/end source values, timezone evidence, all-day status, location, description, response state, recurrence rules, recurrence IDs, explicit exception dates, cancellation/status evidence, categories, URLs, and warnings.

No URL is fetched. Recurrence rules are never expanded in Phase 5A, so infinite recurrence cannot create unbounded output. The Google parser first accounts for physical lines, then unfolds legal continuations. Nonstandard UID continuations are attached to the affected event with ordinal/hash evidence; unknown event-affecting lines fail closed. Outlook parse-status, recurrence, and warning counters are independent.

Structural XML/property parsing and readable note/description conversion are separate dimensions: `sourceParseStatus` can be complete while `representationStatus` is readable, recovered, legitimately empty, or unresolved. Outlook Contact source-tag and nonempty-tag coverage is recorded without values. `OPFContactCopyContactImage` is treated as a boolean-like source flag rather than proof of a photo; false flags do not create photo presence. Organization, title, alias, additional phone/address, category, URL, anniversary, and other source-scoped identity fields are extracted only when corresponding source tags exist.

Google `PHOTO` properties are counted as accounted metadata occurrences. Their parameters and presence may be retained, but URI targets are not fetched and embedded photo bytes are not decoded or persisted.

Exact address co-membership in one Contact record and organizer/attendee addresses are identity evidence only. They do not merge addresses or prove person ownership. A display name on a proxy or service address is not ownership evidence.
