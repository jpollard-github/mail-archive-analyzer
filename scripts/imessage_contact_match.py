#!/usr/bin/env python3
"""Match iMessage handles to macOS Contacts by exact normalized values only."""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable

from imessage_handle_review import (
    load_inventory_count,
    load_review,
    normalize_text,
    read_snapshot,
)
from imessage_identity_normalization import (
    normalize_handle,
    phone_comparison_keys,
)
from imessage_inventory import (
    atomic_write_json,
    atomic_write_text,
    repository_display_path,
)

DEFAULT_DATABASE_PATH = Path("private-data/imessage/Messages/chat.db")
DEFAULT_INVENTORY_PATH = Path("working/context/imessage-inventory.json")
DEFAULT_CONTACT_INDEX_PATH = Path(
    "working/context/macos-contact-handle-index.json"
)
DEFAULT_DECISIONS_PATH = Path(
    "private-data/imessage/handle-person-map.json"
)
DEFAULT_OUTPUT_PATH = Path(
    "working/context/imessage-contact-matches.json"
)
DEFAULT_SUMMARY_PATH = Path(
    "working/context/imessage-contact-match-summary.md"
)

CATEGORIES = {
    "exact-unique-macos-contact",
    "exact-ambiguous-macos-contact",
    "no-macos-contact-match",
    "non-contact-service-or-short-code",
    "manual-override",
}


def iso_timestamp(now: datetime | None = None) -> str:
    value = now or datetime.now(timezone.utc)
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def load_contact_index(path: Path) -> dict[str, object]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ValueError(
            "Required canonical macOS Contact handle index is missing or malformed."
        ) from error
    if (
        not isinstance(value, dict)
        or value.get("version") not in {1, 2}
        or not isinstance(value.get("entries"), dict)
        or value.get("normalization", {}).get("suffixMatching") is not False
        or value.get("normalization", {}).get("fuzzyMatching") is not False
    ):
        raise ValueError(
            "Required canonical macOS Contact handle index is malformed."
        )
    return value


def manual_decisions_by_handle(
    review: dict[str, object],
) -> dict[str, dict[str, object]]:
    return {
        normalize_text(row["rawHandle"]): row
        for row in review["decisions"]
    }


def candidate_keys(evidence: dict[str, object]) -> list[str]:
    kind, key = normalize_handle(evidence["rawHandle"])
    if kind not in {"email", "phone"}:
        return []
    values = (
        list(phone_comparison_keys(evidence["rawHandle"]))
        if kind == "phone"
        else [key]
    )
    return [f"{kind}:{value}" for value in values]


def unique_candidates(
    evidence: dict[str, object],
    entries: dict[str, object],
) -> list[dict[str, object]]:
    by_id: dict[str, dict[str, object]] = {}
    for key in candidate_keys(evidence):
        entry = entries.get(key)
        if not isinstance(entry, dict):
            continue
        for candidate in entry.get("unifiedCandidates", []):
            if not isinstance(candidate, dict):
                raise ValueError("Malformed macOS Contact handle candidate.")
            identifier = normalize_text(
                candidate.get("canonicalContactId")
                or candidate.get("unifiedContactId")
            )
            if not identifier:
                raise ValueError("Malformed macOS Contact handle candidate.")
            by_id[identifier] = candidate
    return [by_id[key] for key in sorted(by_id)]


def match_one(
    evidence: dict[str, object],
    entries: dict[str, object],
    manual: dict[str, dict[str, object]],
) -> dict[str, object]:
    raw = normalize_text(evidence["rawHandle"])
    decision = manual.get(raw)
    candidates = unique_candidates(evidence, entries)
    comparison_keys = candidate_keys(evidence)
    matched_keys = [
        key for key in comparison_keys if isinstance(entries.get(key), dict)
    ]
    normalization_rules = set()
    for candidate in candidates:
        for occurrence in candidate.get("matchingOccurrences", []):
            if not isinstance(occurrence, dict):
                continue
            rule = occurrence.get("normalizationRule")
            equivalence = occurrence.get("equivalence")
            if rule:
                normalization_rules.add(str(rule))
            if equivalence:
                normalization_rules.add(str(equivalence))
    if decision is not None:
        category = "manual-override"
        mapped_contact = None
        mapped_person = (
            {
                "personId": decision.get("personId"),
                "displayLabel": decision.get("personDisplayLabel"),
                "personOrigin": decision.get("personOrigin"),
            }
            if decision.get("status") == "mapped"
            else None
        )
        manual_status = decision.get("status")
    elif len(candidates) == 1:
        category = "exact-unique-macos-contact"
        mapped_contact = candidates[0]
        mapped_person = None
        manual_status = None
    elif len(candidates) > 1:
        category = "exact-ambiguous-macos-contact"
        mapped_contact = None
        mapped_person = None
        manual_status = None
    elif evidence["handleKind"] == "short-code-or-service":
        category = "non-contact-service-or-short-code"
        mapped_contact = None
        mapped_person = None
        manual_status = None
    else:
        category = "no-macos-contact-match"
        mapped_contact = None
        mapped_person = None
        manual_status = None
    return {
        **evidence,
        "matchCategory": category,
        "exactComparisonKeys": comparison_keys,
        "macosContactCandidates": candidates,
        "mappedMacosContact": mapped_contact,
        "mappedManualPerson": mapped_person,
        "manualDecisionStatus": manual_status,
        "matchingRule": (
            "manual-decision-precedence"
            if decision is not None
            else "exact-normalized-value-only"
        ),
        "matchProvenance": {
            "sourceKind": "staged-macos-vcard",
            "matchedValueKind": (
                evidence["handleKind"] if matched_keys else None
            ),
            "exactComparisonKeys": matched_keys,
            "normalizationRules": sorted(normalization_rules),
            "candidateContactCount": len(candidates),
            "outcome": (
                "manual-override"
                if decision is not None
                else (
                    "automatic-exact-unique"
                    if len(candidates) == 1
                    else (
                        "human-review-ambiguous"
                        if len(candidates) > 1
                        else "unmatched"
                    )
                )
            ),
            "manualDecisionProvenance": (
                {
                    "decisionId": decision.get("decisionId"),
                    "status": decision.get("status"),
                    "precedenceApplied": True,
                }
                if decision is not None
                else None
            ),
        },
        "matchedValueKind": (
            evidence["handleKind"] if candidates else None
        ),
        "ambiguityReasons": (
            ["exact-value-occurs-in-multiple-unified-macos-contacts"]
            if len(candidates) > 1
            else []
        ),
    }


def row_is_linked(row: dict[str, object]) -> bool:
    if row["matchCategory"] == "exact-unique-macos-contact":
        return True
    return (
        row["matchCategory"] == "manual-override"
        and row["manualDecisionStatus"] == "mapped"
    )


def ratio(numerator: int, denominator: int) -> dict[str, object]:
    return {
        "linked": numerator,
        "total": denominator,
        "percent": (
            round(numerator * 100 / denominator, 2)
            if denominator
            else None
        ),
    }


def aggregate(
    rows: list[dict[str, object]],
    integrity: dict[str, object],
    inventory_count: int | None,
    index: dict[str, object],
) -> dict[str, object]:
    counts = Counter(str(row["matchCategory"]) for row in rows)
    linked = [row for row in rows if row_is_linked(row)]
    direct_total = sum(int(row["directMessageRows"]) for row in rows)
    chat_total = sum(int(row["chatLinkedMessageRows"]) for row in rows)
    return {
        "sourceIntegrityMatches": integrity["matches"],
        "totalHandles": len(rows),
        "inventoryHandleCountMatches": (
            inventory_count is None or inventory_count == len(rows)
        ),
        "categoryCounts": {
            category: counts[category] for category in sorted(CATEGORIES)
        },
        "linkedHandleCoverage": ratio(len(linked), len(rows)),
        "linkedDirectMessageCoverage": ratio(
            sum(int(row["directMessageRows"]) for row in linked),
            direct_total,
        ),
        "linkedChatMessageCoverage": ratio(
            sum(int(row["chatLinkedMessageRows"]) for row in linked),
            chat_total,
        ),
        "macosCanonicalContactCount": index.get("summary", {}).get(
            "canonicalContactCount",
            index.get("summary", {}).get("unifiedContactCount"),
        ),
        "manualOverrideCount": counts["manual-override"],
        "exceptionCount": sum(
            counts[category]
            for category in (
                "exact-ambiguous-macos-contact",
                "no-macos-contact-match",
                "non-contact-service-or-short-code",
            )
        ),
        "outlookGmailContactMatchingUsed": False,
        "normalization": index["normalization"],
    }


def render_summary(
    summary: dict[str, object],
    rows: list[dict[str, object]],
) -> str:
    lines = [
        "# iMessage-to-macOS-Contacts match summary",
        "",
        "> PRIVATE — ignored local exact-value matching result. A Contact card match identifies a card, not necessarily a natural person or relationship.",
        "",
        "> How much of the surviving iMessage archive can now be attached to named Mac contacts without manual phone-number recognition?",
        "",
        f"- Source snapshot integrity matched: {str(summary['sourceIntegrityMatches']).lower()}",
        f"- Inventory handle count matched: {str(summary['inventoryHandleCountMatches']).lower()}",
        f"- Total handles: {summary['totalHandles']}",
        f"- Canonical macOS vCard contacts: {summary['macosCanonicalContactCount']}",
        f"- Manual overrides preserved: {summary['manualOverrideCount']}",
        f"- Exceptions remaining for review: {summary['exceptionCount']}",
        "- Outlook and Gmail derived Contacts used: false",
        "",
        "## Match categories",
        "",
    ]
    for category, count in summary["categoryCounts"].items():
        lines.append(f"- {category}: {count}")
    lines.extend(["", "## Coverage", ""])
    for label, key in (
        ("Handles", "linkedHandleCoverage"),
        ("Direct message rows", "linkedDirectMessageCoverage"),
        ("Chat-linked message rows", "linkedChatMessageCoverage"),
    ):
        value = summary[key]
        percent = (
            "n/a"
            if value["percent"] is None
            else f"{value['percent']:.2f}%"
        )
        lines.append(
            f"- {label}: {value['linked']} / {value['total']} ({percent})"
        )
    lines.extend(
        [
            "",
            "Only exact normalized email or phone equality is used. Phone matching permits explicit US 10-digit/+1 equivalence. Suffix and fuzzy matching are disabled.",
        ]
    )
    top: dict[str, dict[str, object]] = {}
    for row in rows:
        contact = row.get("mappedMacosContact")
        if not isinstance(contact, dict):
            continue
        identifier = str(
            contact.get("canonicalContactId")
            or contact["unifiedContactId"]
        )
        aggregate = top.setdefault(
            identifier,
            {
                "label": contact.get("displayLabel") or "(no display label)",
                "handles": 0,
                "direct": 0,
                "chat": 0,
            },
        )
        aggregate["handles"] += 1
        aggregate["direct"] += int(row["directMessageRows"])
        aggregate["chat"] += int(row["chatLinkedMessageRows"])
    lines.extend(["", "## Top exact-matched Contact cards", ""])
    ranked = sorted(
        top.values(),
        key=lambda row: (
            -(int(row["direct"]) + int(row["chat"])),
            str(row["label"]).casefold(),
        ),
    )[:10]
    if not ranked:
        lines.append("- None")
    for row in ranked:
        lines.append(
            f"- {row['label']}: {row['handles']} handle(s), "
            f"{row['direct']} direct rows, {row['chat']} chat-linked rows"
        )
    return "\n".join(lines) + "\n"


def run(
    database: Path,
    inventory_path: Path,
    contact_index_path: Path,
    decisions_path: Path,
    output_path: Path,
    summary_path: Path,
    now: datetime | None = None,
) -> dict[str, object]:
    evidence, integrity = read_snapshot(database)
    if not integrity["matches"]:
        raise RuntimeError("Messages source snapshot changed during matching.")
    index = load_contact_index(contact_index_path)
    review, _existed = load_review(decisions_path, integrity)
    manual = manual_decisions_by_handle(review)
    rows = [
        match_one(row, index["entries"], manual) for row in evidence
    ]
    summary = aggregate(
        rows,
        integrity,
        load_inventory_count(inventory_path),
        index,
    )
    if not summary["inventoryHandleCountMatches"]:
        raise RuntimeError(
            "Current all-handle accounting does not match the completed inventory."
        )
    output = {
        "version": 2,
        "privacy": "PRIVATE — ignored local iMessage/macOS Contact matches",
        "generatedAt": iso_timestamp(now),
        "sourceSnapshotIntegrity": integrity,
        "normalization": index["normalization"],
        "governance": index.get("governance", {}),
        "summary": summary,
        "matches": rows,
    }
    atomic_write_json(output_path, output)
    atomic_write_text(summary_path, render_summary(summary, rows))
    return {
        **summary,
        "matchOutput": repository_display_path(output_path),
        "summaryOutput": repository_display_path(summary_path),
        "privacyBoundary": (
            "Aggregate status only; no handles, names, Contact values, "
            "or manual decision values are printed."
        ),
    }


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Match iMessage handles to unified macOS Contacts using exact "
            "normalized email and phone equality."
        )
    )
    parser.add_argument("--database", type=Path, default=DEFAULT_DATABASE_PATH)
    parser.add_argument("--inventory", type=Path, default=DEFAULT_INVENTORY_PATH)
    parser.add_argument(
        "--contact-index",
        type=Path,
        default=DEFAULT_CONTACT_INDEX_PATH,
    )
    parser.add_argument(
        "--decisions",
        type=Path,
        default=DEFAULT_DECISIONS_PATH,
    )
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_PATH)
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY_PATH)
    return parser


def main(arguments: Iterable[str] | None = None) -> int:
    options = build_parser().parse_args(arguments)
    try:
        status = run(
            options.database,
            options.inventory,
            options.contact_index,
            options.decisions,
            options.output,
            options.summary,
        )
        print(json.dumps(status, sort_keys=True))
        return 0
    except (
        FileNotFoundError,
        RuntimeError,
        sqlite3.DatabaseError,
        ValueError,
    ) as error:
        print(f"iMessage Contact matching stopped: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
