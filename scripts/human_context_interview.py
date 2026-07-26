#!/usr/bin/env python3
"""Capture private human context without reading or analyzing archive data."""

from __future__ import annotations

import argparse
import json
import os
import re
import secrets
import shutil
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Iterable

DEFAULT_OUTPUT_PATH = Path("working/context/human-context.json")
DEFAULT_SUMMARY_PATH = Path("working/context/human-context-summary.md")
COLLECTIONS = ("people", "timeline", "places", "channels", "hypotheses")
CONFIDENCE_VALUES = ("high", "medium", "low", "unknown")
DATE_RE = re.compile(r"^(?:unknown|\d{4}(?:-\d{2}(?:-\d{2})?)?)$")

InputFunction = Callable[[str], str]
OutputFunction = Callable[[str], None]
Field = tuple[str, str, str, bool]

PEOPLE_FIELDS: tuple[Field, ...] = (
    ("name", "Name", "text", True),
    ("rolesToUser", "Roles to you (comma-separated)", "list", False),
    ("relationshipStart", "Relationship or role start (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("relationshipEnd", "Relationship or role end (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("roleChanges", "Role changes with approximate dates (comma-separated)", "list", False),
    ("knownEmailAddresses", "User-confirmed email addresses (comma-separated)", "list", False),
    ("knownAddresses", "Known physical or geographic addresses (comma-separated)", "list", False),
    ("communicationChannels", "Communication channels and periods (comma-separated)", "list", False),
    ("importance", "Importance to this review", "text", False),
    ("knownFacts", "Known facts (comma-separated)", "list", False),
    ("memoriesInterpretations", "Memories or interpretations (comma-separated)", "list", False),
    ("changesOverTime", "Changes over time (comma-separated)", "list", False),
    ("questionsToTest", "Questions to test (comma-separated)", "list", False),
    ("uncertainty", "Uncertainty or missing context", "text", False),
    ("doNotInferNotes", "Things future analysis must not infer (comma-separated)", "list", False),
    ("confidence", "Confidence: high, medium, low, or unknown", "confidence", False),
)

TIMELINE_FIELDS: tuple[Field, ...] = (
    ("title", "Title", "text", True),
    ("category", "Category", "text", False),
    ("start", "Start (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("end", "End (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("place", "Place", "text", False),
    ("people", "People involved (comma-separated)", "list", False),
    ("description", "Description", "text", False),
    ("whyItMayMatter", "Why it may matter", "text", False),
    ("tags", "Tags (comma-separated)", "list", False),
    ("knownFacts", "Known facts (comma-separated)", "list", False),
    ("memoriesInterpretations", "Memories or interpretations (comma-separated)", "list", False),
    ("questionsToTest", "Questions to test (comma-separated)", "list", False),
    ("uncertainty", "Uncertainty or missing context", "text", False),
    ("doNotInferNotes", "Things future analysis must not infer (comma-separated)", "list", False),
    ("confidence", "Confidence: high, medium, low, or unknown", "confidence", False),
)

PLACE_FIELDS: tuple[Field, ...] = (
    ("name", "Place name", "text", True),
    ("kind", "Type of place or residence", "text", False),
    ("start", "Start (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("end", "End (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("people", "Associated people (comma-separated)", "list", False),
    ("whyMeaningful", "Why this place is meaningful", "text", False),
    ("knownFacts", "Known facts (comma-separated)", "list", False),
    ("memoriesInterpretations", "Memories or interpretations (comma-separated)", "list", False),
    ("changesOverTime", "Changes over time (comma-separated)", "list", False),
    ("questionsToTest", "Questions to test (comma-separated)", "list", False),
    ("uncertainty", "Uncertainty or missing context", "text", False),
    ("doNotInferNotes", "Things future analysis must not infer (comma-separated)", "list", False),
    ("confidence", "Confidence: high, medium, low, or unknown", "confidence", False),
)

CHANNEL_FIELDS: tuple[Field, ...] = (
    ("name", "Channel name", "text", True),
    ("start", "Start (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("end", "End (YYYY, YYYY-MM, date, or unknown)", "date", False),
    ("people", "People primarily reached there (comma-separated)", "list", False),
    ("purposeOrUse", "How you remember using this channel", "text", False),
    ("knownFacts", "Known facts (comma-separated)", "list", False),
    ("memoriesInterpretations", "Memories or interpretations (comma-separated)", "list", False),
    ("changesOverTime", "Changes over time (comma-separated)", "list", False),
    ("questionsToTest", "Questions to test (comma-separated)", "list", False),
    ("uncertainty", "Uncertainty or missing context", "text", False),
    ("doNotInferNotes", "Things future analysis must not infer (comma-separated)", "list", False),
    ("confidence", "Confidence: high, medium, low, or unknown", "confidence", False),
)

HYPOTHESIS_FIELDS: tuple[Field, ...] = (
    ("originalQuestion", "Original question", "text", True),
    ("currentMemoryOrExpectation", "Current memory or expectation", "text", False),
    ("whatWouldBeSurprising", "What would be surprising", "text", False),
    ("evidenceNeeded", "Evidence that would be needed (comma-separated)", "list", False),
    ("importance", "Importance", "text", False),
    ("uncertainty", "Uncertainty or alternative explanations", "text", False),
    ("doNotInferNotes", "Things future analysis must not infer (comma-separated)", "list", False),
    ("confidence", "Confidence: high, medium, low, or unknown", "confidence", False),
)

FIELD_SETS = {
    "people": PEOPLE_FIELDS,
    "timeline": TIMELINE_FIELDS,
    "places": PLACE_FIELDS,
    "channels": CHANNEL_FIELDS,
    "hypotheses": HYPOTHESIS_FIELDS,
}
ID_PREFIXES = {
    "people": "Person",
    "timeline": "Timeline",
    "places": "Place",
    "channels": "Channel",
    "hypotheses": "Hypothesis",
}
DISPLAY_KEYS = {
    "people": "name",
    "timeline": "title",
    "places": "name",
    "channels": "name",
    "hypotheses": "originalQuestion",
}


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def iso_timestamp(now: datetime | None = None) -> str:
    value = now or utc_now()
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def filename_timestamp(now: datetime | None = None) -> str:
    value = now or utc_now()
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def new_context(now: datetime | None = None) -> dict[str, object]:
    timestamp = iso_timestamp(now)
    return {
        "version": 1,
        "privacy": "PRIVATE — ignored local human context",
        "createdAt": timestamp,
        "updatedAt": timestamp,
        "interpretationBoundary": {
            "knownFacts": "User-supplied facts, not independently verified by the archive.",
            "memoriesInterpretations": "User memories or interpretations, kept separate from facts.",
            "questionsToTest": "Questions for possible future analysis, not conclusions.",
            "uncertainty": "Explicit uncertainty or missing context.",
            "archiveDerivedEvidence": "Not created by this interview.",
        },
        "people": [],
        "timeline": [],
        "places": [],
        "channels": [],
        "hypotheses": [],
    }


def stable_opaque_id(collection: str) -> str:
    return f"{ID_PREFIXES[collection]}-{secrets.token_hex(8)}"


def validate_context(context: object) -> dict[str, object]:
    if not isinstance(context, dict) or context.get("version") != 1:
        raise ValueError("Unsupported or malformed human-context file.")
    seen: set[str] = set()
    for collection in COLLECTIONS:
        records = context.get(collection)
        if not isinstance(records, list):
            raise ValueError(f"Human-context collection is missing: {collection}")
        for record in records:
            if not isinstance(record, dict) or not isinstance(record.get("id"), str):
                raise ValueError(f"Malformed record in {collection}.")
            record_id = record["id"]
            if record_id in seen:
                raise ValueError("Human-context record IDs must be unique.")
            seen.add(record_id)
    boundary = context.get("interpretationBoundary")
    if not isinstance(boundary, dict) or boundary.get("archiveDerivedEvidence") != "Not created by this interview.":
        raise ValueError("Human-context interpretation boundary is missing.")
    return context


def load_context(path: Path) -> dict[str, object]:
    with path.open("r", encoding="utf-8") as source:
        return validate_context(json.load(source))


def ensure_private_directory(path: Path) -> None:
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(path, 0o700)


def atomic_write_text(path: Path, value: str) -> None:
    ensure_private_directory(path.parent)
    temporary_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as output:
            temporary_name = output.name
            os.chmod(temporary_name, 0o600)
            output.write(value)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_name, path)
        temporary_name = None
        os.chmod(path, 0o600)
    finally:
        if temporary_name is not None:
            try:
                os.unlink(temporary_name)
            except FileNotFoundError:
                pass


def atomic_write_json(path: Path, value: dict[str, object]) -> None:
    serialized = json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True)
    atomic_write_text(path, f"{serialized}\n")


def create_timestamped_backup(
    path: Path,
    now: datetime | None = None,
) -> Path:
    if not path.is_file():
        raise FileNotFoundError(path)
    stamp = filename_timestamp(now)
    candidate = path.with_name(f"{path.stem}.backup-{stamp}{path.suffix}")
    counter = 2
    while candidate.exists():
        candidate = path.with_name(
            f"{path.stem}.backup-{stamp}-{counter}{path.suffix}"
        )
        counter += 1
    shutil.copy2(path, candidate)
    os.chmod(candidate, 0o600)
    return candidate


def markdown_value(value: object) -> str:
    if isinstance(value, list):
        return "; ".join(str(item) for item in value) if value else "—"
    if value in (None, ""):
        return "—"
    return str(value).replace("\n", " ")


def render_summary(context: dict[str, object]) -> str:
    validate_context(context)
    labels = {
        "people": "People",
        "timeline": "Timeline events and periods",
        "places": "Places",
        "channels": "Communication channels",
        "hypotheses": "Questions and hypotheses",
    }
    lines = [
        "# Human context summary",
        "",
        "> Private local enrichment, not ground truth. User memories and interpretations remain separate from known facts. No archive-derived evidence is created here.",
        "",
        "## Counts",
        "",
    ]
    for collection in COLLECTIONS:
        records = context[collection]
        assert isinstance(records, list)
        lines.append(f"- {labels[collection]}: {len(records)}")
    for collection in COLLECTIONS:
        records = context[collection]
        assert isinstance(records, list)
        lines.extend(["", f"## {labels[collection]}", ""])
        if not records:
            lines.append("_No records yet._")
            continue
        display_key = DISPLAY_KEYS[collection]
        for record in records:
            assert isinstance(record, dict)
            lines.extend(
                [
                    f"### {markdown_value(record.get(display_key))}",
                    "",
                    f"- ID: `{record['id']}`",
                ]
            )
            for key, label, _kind, _required in FIELD_SETS[collection]:
                if key == display_key:
                    continue
                lines.append(f"- {label}: {markdown_value(record.get(key))}")
            lines.append("")
    return "\n".join(lines).rstrip() + "\n"


def save_context(
    context: dict[str, object],
    output_path: Path,
    summary_path: Path,
    now: datetime | None = None,
) -> None:
    context["updatedAt"] = iso_timestamp(now)
    validate_context(context)
    atomic_write_json(output_path, context)
    atomic_write_text(summary_path, render_summary(context))


def split_list(value: str) -> list[str]:
    return [item.strip() for item in value.split(",") if item.strip()]


def prompt_value(
    label: str,
    kind: str,
    required: bool,
    current: object,
    editing: bool,
    input_fn: InputFunction,
    output_fn: OutputFunction,
) -> object:
    while True:
        current_text = markdown_value(current)
        suffix = f" [current: {current_text}]" if editing else ""
        raw = input_fn(f"{label}{suffix}: ").strip()
        if editing and raw == "":
            return current
        if kind == "list":
            value: object = split_list(raw)
        elif kind == "date":
            value = raw or "unknown"
            if not DATE_RE.fullmatch(str(value)):
                output_fn("Use YYYY, YYYY-MM, YYYY-MM-DD, or unknown.")
                continue
        elif kind == "confidence":
            value = (raw or "unknown").lower()
            if value not in CONFIDENCE_VALUES:
                output_fn("Choose high, medium, low, or unknown.")
                continue
        else:
            value = raw
        if required and (value == "" or value == []):
            output_fn("This field is required.")
            continue
        return value


def collect_record(
    collection: str,
    existing: dict[str, object] | None = None,
    input_fn: InputFunction = input,
    output_fn: OutputFunction = print,
    now: datetime | None = None,
) -> dict[str, object]:
    editing = existing is not None
    timestamp = iso_timestamp(now)
    record: dict[str, object] = dict(existing or {})
    if not editing:
        record.update(
            {
                "id": stable_opaque_id(collection),
                "createdAt": timestamp,
            }
        )
    for key, label, kind, required in FIELD_SETS[collection]:
        default: object = [] if kind == "list" else (
            "unknown" if kind in {"date", "confidence"} else ""
        )
        record[key] = prompt_value(
            label,
            kind,
            required,
            record.get(key, default),
            editing,
            input_fn,
            output_fn,
        )
    record["updatedAt"] = timestamp
    return record


def save_completed_record(
    context: dict[str, object],
    collection: str,
    record: dict[str, object],
    output_path: Path,
    summary_path: Path,
    now: datetime | None = None,
) -> None:
    records = context[collection]
    assert isinstance(records, list)
    for index, current in enumerate(records):
        if isinstance(current, dict) and current.get("id") == record["id"]:
            records[index] = record
            break
    else:
        records.append(record)
    save_context(context, output_path, summary_path, now)


def choose_record(
    context: dict[str, object],
    collection: str,
    input_fn: InputFunction,
    output_fn: OutputFunction,
) -> dict[str, object] | None:
    records = context[collection]
    assert isinstance(records, list)
    if not records:
        output_fn("No records are available in this section.")
        return None
    display_key = DISPLAY_KEYS[collection]
    for index, record in enumerate(records, start=1):
        assert isinstance(record, dict)
        output_fn(
            f"{index}. {markdown_value(record.get(display_key))} [{record['id']}]"
        )
    while True:
        raw = input_fn("Record number (blank to cancel): ").strip()
        if raw == "":
            return None
        if raw.isdigit() and 1 <= int(raw) <= len(records):
            selected = records[int(raw) - 1]
            assert isinstance(selected, dict)
            return selected
        output_fn("Choose one of the numbered records.")


MENU_OPTIONS = (
    ("Add a person", "add", "people"),
    ("Edit a person", "edit", "people"),
    ("Add a timeline event or period", "add", "timeline"),
    ("Edit a timeline event or period", "edit", "timeline"),
    ("Add a place", "add", "places"),
    ("Edit a place", "edit", "places"),
    ("Add a communication channel period", "add", "channels"),
    ("Edit a communication channel period", "edit", "channels"),
    ("Add a question or hypothesis", "add", "hypotheses"),
    ("Edit a question or hypothesis", "edit", "hypotheses"),
    ("Show current summary", "summary", ""),
    ("Save and exit", "exit", ""),
)


def run_interview(
    context: dict[str, object],
    output_path: Path,
    summary_path: Path,
    input_fn: InputFunction = input,
    output_fn: OutputFunction = print,
) -> None:
    while True:
        output_fn("\nHuman context interview")
        for index, (label, _action, _collection) in enumerate(
            MENU_OPTIONS, start=1
        ):
            output_fn(f"{index}. {label}")
        raw = input_fn("Choose a number: ").strip()
        if not raw.isdigit() or not 1 <= int(raw) <= len(MENU_OPTIONS):
            output_fn("Choose one of the numbered options.")
            continue
        _label, action, collection = MENU_OPTIONS[int(raw) - 1]
        if action == "exit":
            return
        if action == "summary":
            output_fn(render_summary(context))
            continue
        existing = (
            choose_record(context, collection, input_fn, output_fn)
            if action == "edit"
            else None
        )
        if action == "edit" and existing is None:
            continue
        record = collect_record(
            collection,
            existing=existing,
            input_fn=input_fn,
            output_fn=output_fn,
        )
        save_completed_record(
            context,
            collection,
            record,
            output_path,
            summary_path,
        )
        output_fn(f"Saved {record['id']}.")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT_PATH)
    parser.add_argument("--summary", type=Path, default=DEFAULT_SUMMARY_PATH)
    return parser


def main(argv: Iterable[str] | None = None) -> int:
    arguments = build_parser().parse_args(argv)
    output_path = arguments.output
    summary_path = arguments.summary
    if output_path.exists():
        context = load_context(output_path)
        backup = create_timestamped_backup(output_path)
        atomic_write_text(summary_path, render_summary(context))
        print(f"Resuming existing context. Backup: {backup}")
    else:
        context = new_context()
        save_context(context, output_path, summary_path)
        print("Created a new private human-context pack.")
    try:
        run_interview(context, output_path, summary_path)
    except (EOFError, KeyboardInterrupt):
        print("\nStopped. Every completed record was already saved.")
    print(f"Context: {output_path}")
    print(f"Summary: {summary_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
