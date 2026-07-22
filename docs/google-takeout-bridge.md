# Google Takeout bridge

The two original Takeout ZIP parts remain immutable private source artifacts. Their central directories contain 13 safe file entries with no duplicate paths, encryption, symlink-like entries, absolute paths, traversal, or missing CRC metadata. Inventory opened no payloads.

One MBOX member was proven and streamed directly with Python's standard-library `zipfile`; no full MBOX was extracted. All 12,427 generic line-start `From ` candidates matched the strict ctime-shaped MBOX boundary used by the adapter. A deterministic 75-message sample parsed successfully with bounded headers. The full pass emitted one private metadata row per boundary and retained only selected envelope headers, recorded dates, Message-IDs, and private Gmail labels. Subject and MIME body fields were not retained, and bodies were skipped until the next boundary.

The same ignored seven-address identity configuration classifies both Outlook and Gmail. Gmail and Outlook remain separate indexes. Cross-source overlap trims and unfolds Message-ID values, removes one valid angle-bracket pair, preserves local-part case, lowercases only the domain, and accepts only exact normalized matches. No rows are merged or deleted. Combined counts subtract only exact matched pairs and are described as a lower bound, not a canonical total.

Calendar and Contacts are represented only by central-directory member counts and compressed/uncompressed sizes. Their payloads were not opened. Separate future privacy decisions are required before adding either source adapter.
