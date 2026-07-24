#!/usr/bin/env python3
"""Local-only standard-library probes and streaming adapters for Phase 5A."""

from __future__ import annotations

import argparse
import base64
import gzip
import hashlib
import io
import json
import math
import os
import quopri
import re
import tempfile
import unicodedata
import zipfile
from collections import Counter
from datetime import datetime, timezone
from email.header import decode_header, make_header
from email import policy
from email.parser import BytesHeaderParser, BytesParser
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from pathlib import Path, PurePosixPath
from typing import BinaryIO, Iterable
from xml.etree import ElementTree
from xml.sax import SAXException, handler, make_parser

MESSAGE_FILE_RE = re.compile(r"^message_(\d{5})\.xml$")
STRICT_BOUNDARY_RE = re.compile(
    rb"^From \S+ (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) "
    rb"(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) "
    rb"[ 0-3]\d \d{2}:\d{2}:\d{2}(?: [+-]\d{4})? \d{4}\r?\n?$"
)
SAFE_SCHEMA_TOKEN = re.compile(r"^[A-Za-z][A-Za-z0-9_.-]{0,127}$")
PROBE_SAMPLE_SIZE = 75
MBOX_SAMPLE_ORDINALS = frozenset([*range(1, 26), *(1 + index * 173 for index in range(50))])
OLM_BODY_FIELDS = frozenset({
    "OPFMessageCopySubject", "OPFMessageCopyBody", "OPFMessageCopyHTMLBody",
    "OPFMessageCopyMessageID", "OPFMessageCopyInReplyTo", "OPFMessageCopyReferences",
    "OPFMessageCopySentTime", "OPFMessageCopyReceivedTime",
})
HTML_DOCUMENT_RE = re.compile(r"(?is)<!doctype\s+html|<html\b|<body\b|<head\b")
HTML_BLOCK_TAG_RE = re.compile(r"(?is)<(?:div|p|table|tr|td|br|span|style|script|meta|a)\b")
ACTIVE_HTML_TAG_RE = re.compile(
    r"(?is)<\s*/?\s*(?:html|head|body|script|style|form|object|embed|svg|iframe|"
    r"div|p|table|tr|td|th|br|span|a|img|meta|link|ul|ol|li|blockquote|pre|"
    r"section|article|header|footer|h[1-6])(?:\s|/?>)"
)
HTML_COMMENT_RE = re.compile(r"(?is)<!--.*?-->")
SUPPRESSED_HTML_RE = re.compile(
    r"(?is)<(?:script|style|form|object|embed|svg|template)\b[^>]*>.*?</(?:script|style|form|object|embed|svg|template)\s*>"
)
ANY_TAG_RE = re.compile(r"(?is)<[^>]{1,512}>")
RTF_PREFIX_RE = re.compile(r"(?is)^\s*\{\\rtf(?:1)?\b")
EMAIL_ADDRESS_RE = re.compile(r"^[^\s<>@]+@[^\s<>@]+$")
SIGNATURE_IDENTITY_CONFIDENCE = 0.85


def private_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chmod(path.parent, 0o700)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        os.fchmod(descriptor, 0o600)
        with os.fdopen(descriptor, "w", encoding="utf-8") as target:
            json.dump(value, target, ensure_ascii=False, indent=2, sort_keys=True)
            target.write("\n")
            target.flush()
            os.fsync(target.fileno())
        os.replace(temporary, path)
        os.chmod(path, 0o600)
    except Exception:
        try:
            os.close(descriptor)
        except OSError:
            pass
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise


def local_name(value: str) -> str:
    return value.rsplit(":", 1)[-1].rsplit("}", 1)[-1]


class ShapeHandler(handler.ContentHandler):
    def __init__(self) -> None:
        super().__init__()
        self.tags: Counter[str] = Counter()
        self.attributes: Counter[str] = Counter()
        self.depth = 0
        self.maximum_depth = 0
        self.character_count = 0
        self.nonempty_text_elements = 0
        self._active_has_text: list[bool] = []

    def startElement(self, name: str, attrs: object) -> None:  # noqa: N802
        tag = local_name(name)
        if SAFE_SCHEMA_TOKEN.fullmatch(tag):
            self.tags[tag] += 1
        get_names = getattr(attrs, "getNames", None)
        for attribute in get_names() if callable(get_names) else []:
            clean = local_name(str(attribute))
            if SAFE_SCHEMA_TOKEN.fullmatch(clean):
                self.attributes[clean] += 1
        self.depth += 1
        self.maximum_depth = max(self.maximum_depth, self.depth)
        self._active_has_text.append(False)

    def characters(self, content: str) -> None:
        self.character_count += len(content)
        if content.strip() and self._active_has_text:
            self._active_has_text[-1] = True

    def endElement(self, name: str) -> None:  # noqa: N802
        del name
        if self._active_has_text.pop():
            self.nonempty_text_elements += 1
        self.depth -= 1


def parse_xml_shape(stream: BinaryIO) -> tuple[ShapeHandler, bool]:
    shape = ShapeHandler()
    malformed = False
    try:
        parser = make_parser()
        parser.setFeature(handler.feature_external_ges, False)
        try:
            parser.setFeature(handler.feature_external_pes, False)
        except SAXException:
            pass
        parser.setContentHandler(shape)
        parser.parse(stream)
    except (SAXException, UnicodeError, ValueError):
        malformed = True
    return shape, malformed


def evenly_spaced(items: list[zipfile.ZipInfo], count: int) -> list[zipfile.ZipInfo]:
    if len(items) <= count:
        return items
    positions = sorted({round(index * (len(items) - 1) / (count - 1)) for index in range(count)})
    return [items[index] for index in positions]


def safe_tag_coverage(counter: Counter[str]) -> dict[str, int]:
    return dict(sorted((key, value) for key, value in counter.items() if SAFE_SCHEMA_TOKEN.fullmatch(key)))


def probe_olm(path: Path) -> dict[str, object]:
    with zipfile.ZipFile(path) as archive:
        infos = archive.infolist()
        messages = sorted(
            [item for item in infos if not item.is_dir() and MESSAGE_FILE_RE.fullmatch(PurePosixPath(item.filename).name)],
            key=lambda item: item.filename,
        )
        structural = {
            "outlook-contacts": sorted([item for item in infos if PurePosixPath(item.filename).name == "Contacts.xml"], key=lambda item: item.filename),
            "outlook-calendar": sorted([item for item in infos if PurePosixPath(item.filename).name == "Calendar.xml"], key=lambda item: item.filename),
        }
        families: dict[str, object] = {}
        for family, entries in {"outlook-message": evenly_spaced(messages, PROBE_SAMPLE_SIZE), **structural}.items():
            tags: Counter[str] = Counter()
            attributes: Counter[str] = Counter()
            malformed = 0
            sizes: list[int] = []
            maximum_depth = 0
            for entry in entries:
                sizes.append(entry.file_size)
                with archive.open(entry) as source:
                    shape, failed = parse_xml_shape(source)
                tags.update(shape.tags)
                attributes.update(shape.attributes)
                malformed += int(failed)
                maximum_depth = max(maximum_depth, shape.maximum_depth)
            attachment_tags = {key: value for key, value in tags.items() if "attachment" in key.lower()}
            families[family] = {
                "sampleSelectionRule": "all structural XML files" if family != "outlook-message" else "75 evenly spaced message XML entries by sorted source position",
                "entryCount": len(entries),
                "fieldTagCoverage": safe_tag_coverage(tags),
                "attributeCoverage": safe_tag_coverage(attributes),
                "attachmentReferenceTagCoverage": dict(sorted(attachment_tags.items())),
                "encodingForms": ["XML-declared encoding"],
                "multipartPatterns": [],
                "recurrencePatterns": sorted(key for key in tags if "recurrence" in key.lower()),
                "malformedCases": malformed,
                "maximumObservedSampleBytes": max(sizes, default=0),
                "maximumXmlDepth": maximum_depth,
                "parserDecision": "SAX with external general and parameter entities disabled",
                "dependencyDecision": "Python standard library",
                "payloadsRead": True,
                "binaryAttachmentBodiesDecoded": False,
            }
        attachment_entries = [
            item for item in infos
            if not item.is_dir() and "com.microsoft.__Attachments" in PurePosixPath(item.filename).parts
        ]
        message_attachment_tags = families["outlook-message"]["attachmentReferenceTagCoverage"]
        families["olm-attachment-reference"] = {
            "sampleSelectionRule": "OLM central-directory attachment entries plus attachment-shaped tags in the deterministic message XML sample",
            "entryCount": len(attachment_entries),
            "fieldTagCoverage": message_attachment_tags,
            "encodingForms": [],
            "multipartPatterns": [],
            "recurrencePatterns": [],
            "malformedCases": 0,
            "maximumObservedSampleBytes": max((item.file_size for item in attachment_entries), default=0),
            "parserDecision": "ZIP metadata plus XML references; binary entries remain unopened",
            "dependencyDecision": "Python standard library",
            "payloadsRead": True,
            "binaryAttachmentBodiesDecoded": False,
            "binaryAttachmentEntriesOpened": False,
        }
        return families


def takeout_members(inventory_path: Path, family: str) -> list[tuple[Path, str, int]]:
    inventory = json.loads(inventory_path.read_text(encoding="utf-8"))
    result: list[tuple[Path, str, int]] = []
    for archive_index, archive in enumerate(inventory["archives"], 1):
        archive_path = Path(archive["path"])
        for member in archive["members"]:
            if not member["directory"] and member["family"] == family:
                result.append((archive_path, member["path"], archive_index))
    return result


def property_shape(data: bytes) -> tuple[Counter[str], int, int]:
    properties: Counter[str] = Counter()
    folded = malformed = 0
    for line in data.splitlines():
        if line.startswith((b" ", b"\t")):
            folded += 1
            continue
        if b":" not in line:
            malformed += int(bool(line.strip()))
            continue
        token = line.split(b":", 1)[0].split(b";", 1)[0].decode("ascii", "ignore").upper()
        _, base_property = split_grouped_property(token)
        if SAFE_SCHEMA_TOKEN.fullmatch(base_property):
            properties[base_property] += 1
    return properties, folded, malformed


def probe_takeout_structured(inventory_path: Path, family: str, expected_suffix: str) -> dict[str, object]:
    members = takeout_members(inventory_path, family)
    properties: Counter[str] = Counter()
    suffixes: Counter[str] = Counter()
    folded = malformed = maximum = readable = binary_skipped = 0
    for archive_path, member_name, _ in members:
        suffix = PurePosixPath(member_name).suffix.lower() or "[none]"
        suffixes[suffix] += 1
        if suffix != expected_suffix:
            binary_skipped += 1
            continue
        with zipfile.ZipFile(archive_path) as archive:
            data = archive.read(member_name)
        maximum = max(maximum, len(data))
        readable += 1
        found, folded_count, malformed_count = property_shape(data)
        properties.update(found)
        folded += folded_count
        malformed += malformed_count
    return {
        "sampleSelectionRule": f"all inventoried {expected_suffix} members; non-{expected_suffix} members remain unopened",
        "entryCount": len(members),
        "readableStructuredEntries": readable,
        "nonStructuredEntriesSkipped": binary_skipped,
        "fieldTagCoverage": safe_tag_coverage(properties),
        "encodingForms": ["UTF-8 or declared text encoding", "folded content lines"],
        "multipartPatterns": [],
        "recurrencePatterns": sorted(key for key in properties if key in {"RRULE", "RDATE", "EXDATE", "RECURRENCE-ID"}),
        "foldedLineCount": folded,
        "malformedCases": malformed,
        "maximumObservedSampleBytes": maximum,
        "parserDecision": f"streaming unfolded {expected_suffix} property parser",
        "dependencyDecision": "Python standard library",
        "payloadsRead": True,
        "binaryAttachmentBodiesDecoded": False,
    }


def mbox_members(inventory_path: Path) -> list[tuple[Path, str]]:
    return [(path, member) for path, member, _ in takeout_members(inventory_path, "mail-mbox")]


def mime_shape(data: bytes) -> dict[str, object]:
    try:
        message = BytesParser(policy=policy.default).parsebytes(data)
    except Exception:
        return {"malformed": True, "contentTypes": {}, "multipartPatterns": {}, "transferEncodings": {}, "attachmentParts": 0, "rfc2231FilenameParameters": 0, "foldedHeaders": 0}
    content_types: Counter[str] = Counter()
    multipart: Counter[str] = Counter()
    transfer: Counter[str] = Counter()
    attachments = rfc2231 = 0
    for part in message.walk():
        content_type = part.get_content_type().lower()
        if SAFE_SCHEMA_TOKEN.fullmatch(content_type.replace("/", ".")):
            content_types[content_type] += 1
        if part.is_multipart():
            multipart[content_type] += 1
        encoding = (part.get("Content-Transfer-Encoding") or "identity").lower()
        if SAFE_SCHEMA_TOKEN.fullmatch(encoding):
            transfer[encoding] += 1
        disposition = (part.get_content_disposition() or "").lower()
        if disposition == "attachment" or part.get_filename() is not None:
            attachments += 1
        raw_disposition = str(part.get("Content-Disposition") or "")
        raw_type = str(part.get("Content-Type") or "")
        rfc2231 += int("filename*=" in raw_disposition.lower() or "name*=" in raw_type.lower())
    folded = sum(1 for line in data.splitlines() if line.startswith((b" ", b"\t")))
    return {
        "malformed": bool(message.defects),
        "contentTypes": dict(sorted(content_types.items())),
        "multipartPatterns": dict(sorted(multipart.items())),
        "transferEncodings": dict(sorted(transfer.items())),
        "attachmentParts": attachments,
        "rfc2231FilenameParameters": rfc2231,
        "foldedHeaders": folded,
    }


def probe_gmail(inventory_path: Path, temporary_root: Path) -> dict[str, object]:
    members = mbox_members(inventory_path)
    temporary_root.mkdir(parents=True, exist_ok=True, mode=0o700)
    counts: list[int] = []
    sampled: dict[int, bytes] = {}
    largest_path = temporary_root / ".largest-message.tmp"
    largest_size = largest_ordinal = boundaries = generic_from = 0
    current: BinaryIO | None = None
    current_size = current_ordinal = 0

    def finish() -> None:
        nonlocal largest_size, largest_ordinal, current
        if current_ordinal == 0:
            return
        counts.append(current_size)
        if current is None:
            raise RuntimeError("Missing per-message probe spool.")
        current.seek(0)
        if current_ordinal in MBOX_SAMPLE_ORDINALS:
            sampled[current_ordinal] = current.read()
            current.seek(0)
        if current_size > largest_size:
            largest_size = current_size
            largest_ordinal = current_ordinal
            descriptor, temporary = tempfile.mkstemp(prefix=".largest.", dir=temporary_root)
            try:
                os.fchmod(descriptor, 0o600)
                with os.fdopen(descriptor, "wb") as target:
                    while True:
                        chunk = current.read(1024 * 1024)
                        if not chunk:
                            break
                        target.write(chunk)
                os.replace(temporary, largest_path)
            except Exception:
                try:
                    os.close(descriptor)
                except OSError:
                    pass
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
        current.close()
        current = None

    for archive_path, member_name in members:
        with zipfile.ZipFile(archive_path) as archive, archive.open(member_name) as source:
            for line in source:
                if line.startswith(b"From "):
                    generic_from += 1
                if STRICT_BOUNDARY_RE.fullmatch(line):
                    finish()
                    boundaries += 1
                    current_ordinal = boundaries
                    current_size = 0
                    current = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b", dir=temporary_root)
                    continue
                if current_ordinal:
                    current_size += len(line)
                    if current is not None:
                        current.write(line)
    finish()
    if largest_path.exists() and largest_ordinal not in sampled:
        sampled[largest_ordinal] = largest_path.read_bytes()
    try:
        largest_path.unlink()
    except FileNotFoundError:
        pass
    shapes = [mime_shape(data) for _, data in sorted(sampled.items())]
    content_types: Counter[str] = Counter()
    multipart_patterns: Counter[str] = Counter()
    transfers: Counter[str] = Counter()
    for shape in shapes:
        content_types.update(shape["contentTypes"])
        multipart_patterns.update(shape["multipartPatterns"])
        transfers.update(shape["transferEncodings"])
    sorted_sizes = sorted(counts)
    percentile = lambda fraction: sorted_sizes[min(len(sorted_sizes) - 1, round((len(sorted_sizes) - 1) * fraction))] if sorted_sizes else 0
    base = {
        "sampleSelectionRule": "fixed deterministic ordinals plus the largest counted encoded message; entire MBOX scanned only for strict boundary byte counts",
        "entryCount": len(members),
        "messageBoundaryCount": boundaries,
        "genericFromLineCount": generic_from,
        "sampledMessageCount": len(shapes),
        "fieldTagCoverage": {"MIME-Version": sum("mime-version" in data[:65536].lower().decode("latin1", "ignore") for data in sampled.values())},
        "encodingForms": sorted(transfers),
        "multipartPatterns": dict(sorted(multipart_patterns.items())),
        "contentTypeCoverage": dict(sorted(content_types.items())),
        "recurrencePatterns": [],
        "malformedCases": sum(bool(shape["malformed"]) for shape in shapes),
        "maximumObservedSampleBytes": largest_size,
        "messageByteDistribution": {"p50": percentile(0.5), "p90": percentile(0.9), "p99": percentile(0.99), "maximum": largest_size},
        "parserDecision": "strict streaming MBOX boundary iterator; per-message mode-0600 spool above the selected threshold; MIME entity streaming without decoding non-text parts",
        "dependencyDecision": "Python standard library",
        "payloadsRead": True,
        "binaryAttachmentBodiesDecoded": False,
    }
    attachment_parts = sum(int(shape["attachmentParts"]) for shape in shapes)
    gmail_attachment = {
        **base,
        "fieldTagCoverage": {
            "attachmentParts": attachment_parts,
            "rfc2231FilenameParameters": sum(int(shape["rfc2231FilenameParameters"]) for shape in shapes),
            "foldedHeaderLines": sum(int(shape["foldedHeaders"]) for shape in shapes),
        },
        "parserDecision": "MIME headers and boundaries only for non-text parts; encoded byte counts retained, payload bytes never decoded or persisted",
    }
    return {"gmail-message": base, "gmail-attachment-mime": gmail_attachment}


def run_probe(olm_path: Path, inventory_path: Path, output_dir: Path) -> dict[str, object]:
    families = probe_olm(olm_path)
    families.update(probe_gmail(inventory_path, output_dir))
    families["google-contacts"] = probe_takeout_structured(inventory_path, "contacts", ".vcf")
    families["google-calendar"] = probe_takeout_structured(inventory_path, "calendar", ".ics")
    required = [
        "outlook-message", "outlook-contacts", "outlook-calendar", "gmail-message",
        "google-contacts", "google-calendar", "olm-attachment-reference", "gmail-attachment-mime",
    ]
    decisions: dict[str, object] = {}
    for family in required:
        probe = families[family]
        safe = int(probe["entryCount"]) > 0 and not (
            family in {"outlook-message", "outlook-contacts", "outlook-calendar"}
            and int(probe["malformedCases"]) > 0
        )
        decisions[family] = {
            "supported": safe,
            "parserStrategy": probe["parserDecision"],
            "dependencyDecision": probe["dependencyDecision"],
            "streamingBoundary": "one XML/member record" if family.startswith("outlook") or family.startswith("olm") else "one ZIP member/property record" if family.startswith("google") else "one MBOX message/MIME entity",
            "largestObservedOrCountedRecordBytes": probe["maximumObservedSampleBytes"],
            "knownMalformedCases": probe["malformedCases"],
            "binaryPayloadDecoded": False,
            "safeToProceed": safe,
        }
        private_json(output_dir / f"{family}.json", probe)
    result = {
        "version": 2,
        "payloadsRead": True,
        "binaryAttachmentBodiesDecoded": False,
        "requiredFamilyCount": len(required),
        "safeFamilyCount": sum(bool(decision["safeToProceed"]) for decision in decisions.values()),
        "allRequiredFamiliesSafeToProceed": all(bool(decision["safeToProceed"]) for decision in decisions.values()),
        "families": decisions,
    }
    private_json(output_dir / "probe-decision.json", result)
    return result


def clean_text(value: str | None) -> str:
    return unicodedata.normalize("NFC", value or "").strip()


def decode_header_text(value: object | None) -> str:
    if value is None:
        return ""
    try:
        return unicodedata.normalize("NFC", str(make_header(decode_header(str(value))))).strip()
    except (LookupError, UnicodeError, ValueError):
        return unicodedata.normalize("NFC", str(value)).strip()


class SafeHtmlText(HTMLParser):
    BLOCKS = frozenset({"address", "article", "aside", "blockquote", "br", "div", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "p", "pre", "section", "table", "td", "th", "tr"})

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.parts: list[str] = []
        self.suppressed_depth = 0
        self.external_url_present = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        lowered = tag.lower()
        if lowered in {"script", "style", "form", "object", "embed", "svg", "template"}:
            self.suppressed_depth += 1
        if lowered in self.BLOCKS:
            self.parts.append("\n")
        for name, value in attrs:
            if name.lower() in {"href", "src", "action"} and value and re.match(r"(?i)^(?:https?:)?//", value.strip()):
                self.external_url_present = True

    def handle_endtag(self, tag: str) -> None:
        lowered = tag.lower()
        if lowered in {"script", "style", "form", "object", "embed", "svg", "template"} and self.suppressed_depth:
            self.suppressed_depth -= 1
        if lowered in self.BLOCKS:
            self.parts.append("\n")

    def handle_data(self, data: str) -> None:
        if not self.suppressed_depth:
            self.parts.append(data)

    def text(self) -> str:
        value = "".join(self.parts).replace("\r\n", "\n").replace("\r", "\n")
        value = re.sub(r"[ \t]+\n", "\n", value)
        value = re.sub(r"\n{3,}", "\n\n", value)
        return unicodedata.normalize("NFC", value).strip()


def html_to_text(value: str) -> tuple[str, bool, list[str]]:
    parser = SafeHtmlText()
    warnings: list[str] = []
    try:
        parser.feed(value)
        parser.close()
    except (UnicodeError, ValueError):
        warnings.append("html-parse-recovery")
    return parser.text(), parser.external_url_present, warnings


def html_to_readable_text(value: str) -> tuple[str, bool, list[str]]:
    current = value
    external = False
    warnings: list[str] = []
    for depth in range(8):
        converted, found_external, row_warnings = html_to_text(current)
        external = external or found_external
        warnings.extend(row_warnings)
        current = converted
        if not is_html_like(current) and not contains_active_markup(current):
            if depth:
                warnings.append("nested-html-conversion")
            return current, external, warnings
    conservative = conservative_visible_text(current)
    if conservative and not contains_active_markup(conservative):
        return conservative, external, [*warnings, "bounded-markup-residue-recovery"]
    return current, external, [*warnings, "html-conversion-depth-exceeded"]


def is_html_like(value: str) -> bool:
    if not value.strip():
        return False
    return bool(HTML_DOCUMENT_RE.search(value) or len(HTML_BLOCK_TAG_RE.findall(value)) >= 2)


def is_rtf_like(value: str) -> bool:
    return bool(RTF_PREFIX_RE.search(value))


def rtf_to_text(value: str) -> str:
    """Conservative local RTF text recovery; unsupported destinations are discarded."""
    if not is_rtf_like(value):
        return ""
    text = re.sub(r"(?is)\{\\\*(?:[^{}]|\{[^{}]*\})*\}", "", value)
    text = re.sub(r"(?is)\{\\(?:fonttbl|colortbl|stylesheet|info|pict)(?:[^{}]|\{[^{}]*\})*\}", "", text)
    text = re.sub(
        r"\\'([0-9a-fA-F]{2})",
        lambda match: bytes([int(match.group(1), 16)]).decode("cp1252", "replace"),
        text,
    )
    text = re.sub(r"\\u(-?\d+)\??", lambda match: chr(int(match.group(1)) % 65536), text)
    text = re.sub(r"\\(?:par|line)\b ?", "\n", text)
    text = re.sub(r"\\tab\b ?", "\t", text)
    text = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", text)
    text = text.replace(r"\{", "{").replace(r"\}", "}").replace(r"\\", "\\")
    text = text.replace("{", "").replace("}", "")
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return unicodedata.normalize("NFC", text).strip()


def conservative_visible_text(value: str) -> str:
    candidate = HTML_COMMENT_RE.sub("", value)
    candidate = SUPPRESSED_HTML_RE.sub("", candidate)
    candidate = re.sub(r"(?is)<(?:script|style|template|form|object|embed|svg)\b[^>]*>.*$", "", candidate)
    candidate = ANY_TAG_RE.sub(" ", candidate)
    candidate = unescape(candidate)
    candidate = re.sub(r"\s+", " ", candidate)
    return unicodedata.normalize("NFC", candidate).strip()


def representation_diagnostic(
    plain: str,
    html: str,
    *,
    classify_nominal_plain: bool,
    canonical_source_before: str,
    canonical_source_after: str,
    recovered_text: str,
) -> dict[str, object]:
    plain_clean = unicodedata.normalize("NFC", plain or "").strip()
    html_clean = unicodedata.normalize("NFC", html or "").strip()
    representations = [value for value in (plain_clean, html_clean) if value]
    raw_length = sum(len(value) for value in representations)
    diagnostic_visible_values = []
    for value in representations:
        if is_rtf_like(value):
            diagnostic_visible_values.append(rtf_to_text(value))
        elif is_html_like(value) or contains_active_markup(value):
            diagnostic_visible_values.append(html_to_readable_text(value)[0])
        else:
            diagnostic_visible_values.append(conservative_visible_text(value))
    diagnostic_visible = max((len(value) for value in diagnostic_visible_values), default=0)
    combined = "\n".join(representations)
    has_markup = any(is_html_like(value) or bool(ANY_TAG_RE.search(value)) for value in representations)
    has_image = bool(re.search(r"(?is)<(?:img|svg|object|embed)\b", combined))
    has_suppressed = bool(re.search(r"(?is)<(?:script|style|template|form)\b|<!--", combined))
    has_rtf = any(is_rtf_like(value) for value in representations)
    outcome = "not-applicable"
    category = "readable-canonical-representation"
    if not representations:
        category = "no-source-representation"
        outcome = "legitimate-empty"
    elif canonical_source_before == "failed":
        if recovered_text:
            category = "rtf-or-non-html-textual-representation" if has_rtf else "meaningful-text-current-converter-lost"
            outcome = "recovered"
        elif has_image and diagnostic_visible == 0:
            category = "image-only-or-non-text-representation"
            outcome = "legitimate-empty"
        elif has_suppressed and diagnostic_visible == 0:
            category = "style-script-comment-template-only"
            outcome = "legitimate-empty"
        elif has_markup and diagnostic_visible == 0:
            category = "genuinely-empty-html-shell"
            outcome = "legitimate-empty"
        elif diagnostic_visible > 0:
            category = "meaningful-text-current-converter-lost"
            outcome = "unresolved"
        else:
            category = "unknown"
            outcome = "unresolved"
    elif has_rtf:
        category = "rtf-or-non-html-textual-representation"
        outcome = "recovered" if canonical_source_after != "failed" else "unresolved"
    elif canonical_source_before != canonical_source_after:
        category = "deterministically-recovered-representation"
        outcome = "recovered"
    return {
        "sourceRepresentationsPresent": len(representations),
        "plainRepresentationPresent": bool(plain_clean),
        "htmlRepresentationPresent": bool(html_clean),
        "rawCharacterLength": raw_length,
        "rawCharacterLengthBucket": length_bucket(raw_length),
        "diagnosticVisibleTextCharacterCount": diagnostic_visible,
        "tagOnlyOrShellOnly": has_markup and diagnostic_visible == 0,
        "category": category,
        "outcome": outcome,
        "canonicalSourceBeforeRecovery": canonical_source_before,
        "canonicalSourceAfterRecovery": canonical_source_after,
        "classifyNominalPlain": classify_nominal_plain,
    }


def contains_active_markup(value: str) -> bool:
    return bool(ACTIVE_HTML_TAG_RE.search(value) or re.search(r"(?is)<\s*(?:script|style)\b", value))


def representation_status(record: dict[str, object]) -> str:
    audit = record.get("representationAudit")
    outcome = audit.get("outcome") if isinstance(audit, dict) else None
    if record.get("canonicalTextSource") == "failed" or outcome == "unresolved":
        return "unresolved"
    if outcome == "recovered":
        return "recovered"
    if outcome == "legitimate-empty":
        return "legitimate-empty"
    return "readable"


def normalize_readable_representation(value: str) -> tuple[str, dict[str, object], list[str]]:
    raw = unicodedata.normalize("NFC", value or "").strip()
    markup = is_html_like(raw)
    canonical, external, warnings = html_to_readable_text(raw) if markup else (raw, False, [])
    if raw and markup and not canonical:
        raise ValueError("A nonempty HTML-like representation converted to empty text.")
    return canonical, {
        "rawPresent": bool(raw),
        "rawCharacterLength": len(raw),
        "rawSha256": hashlib.sha256(raw.encode("utf-8")).hexdigest() if raw else None,
        "htmlLike": markup,
        "canonicalCharacterLength": len(canonical),
        "externalUrlPresent": external,
    }, warnings


def line_endings(value: str) -> dict[str, int | str]:
    crlf = value.count("\r\n")
    without_crlf = value.replace("\r\n", "")
    lf = without_crlf.count("\n")
    cr = without_crlf.count("\r")
    style = "mixed" if sum(int(count > 0) for count in (crlf, lf, cr)) > 1 else "crlf" if crlf else "lf" if lf else "cr" if cr else "none"
    return {"style": style, "crlfCount": crlf, "lfCount": lf, "crCount": cr}


def segment_text(value: str) -> dict[str, object]:
    spans: list[dict[str, object]] = []
    offset = 0
    quote_start: int | None = None
    signature_start: int | None = None
    footer_start: int | None = None
    forward_start: int | None = None
    lines = value.splitlines(keepends=True)
    line_offsets: list[int] = []
    signature_reason = "signature-delimiter"
    signature_confidence = 0.86
    for index, line in enumerate(lines):
        line_offsets.append(offset)
        stripped = line.strip()
        lowered = stripped.lower()
        if quote_start is None and (line.lstrip().startswith(">") or re.match(r"(?i)^on .{0,240}wrote:$", stripped) or "gmail_quote" in lowered):
            quote_start = offset
        if forward_start is None and (
            lowered in {"-----original message-----", "---------- forwarded message ---------", "begin forwarded message:"}
            or re.fullmatch(r"[-_ ]{3,}(?:original|forwarded) message[-_ ]{3,}", lowered)
        ):
            forward_start = offset
        if signature_start is None and stripped in {"--", "-- "}:
            signature_start = offset
        if signature_start is None and re.match(r"(?i)^(?:sent from my|sent from mail for|get outlook for)", stripped):
            signature_start = offset
            signature_reason = "mobile-signature"
            signature_confidence = 0.92
        if footer_start is None and any(marker in lowered for marker in ("unsubscribe", "confidentiality notice", "do not reply to this message")):
            footer_start = offset
        offset += len(line)
        if forward_start is None and index + 3 < len(lines):
            header_names = {
                match.group(1).lower()
                for position in range(index, min(len(lines), index + 6))
                if (match := re.match(r"(?i)^\s*(from|sent|date|to|subject)\s*:", lines[position].strip()))
            }
            if {"from", "to", "subject"}.issubset(header_names) and ("sent" in header_names or "date" in header_names):
                forward_start = line_offsets[index]
    history_start = min(
        (position for position in (quote_start, forward_start) if position is not None),
        default=len(value),
    )
    if signature_start is not None and signature_start >= history_start:
        signature_start = None
    if signature_start is None and lines:
        authored_candidate_end = min(
            (position for position in (quote_start, forward_start, footer_start) if position is not None),
            default=len(value),
        )
        authored_candidate = value[:authored_candidate_end]
        candidate_lines = authored_candidate.splitlines(keepends=True)
        tail_start = max(0, len(candidate_lines) - 15)
        absolute_tail_start = sum(len(line) for line in candidate_lines[:tail_start])
        tail = "".join(candidate_lines[tail_start:])
        email_matches = list(EMAIL_EVIDENCE_RE.finditer(tail))
        phone_matches = [
            match for match in PHONE_EVIDENCE_RE.finditer(tail)
            if len(re.sub(r"\D", "", match.group(0))) >= 10 or match.group(0).strip().startswith("+")
        ]
        bulk_markers = ("unsubscribe", "view in browser", "privacy policy", "manage preferences")
        if email_matches and phone_matches and len(tail) <= 1200 and not any(marker in tail.lower() for marker in bulk_markers):
            local_start = min(email_matches[0].start(), phone_matches[0].start())
            contact_line = tail[:local_start].count("\n")
            signature_line = max(0, contact_line - 4)
            signature_start = absolute_tail_start + sum(len(line) for line in candidate_lines[tail_start:tail_start + signature_line])
            signature_reason = "end-contact-cluster"
            signature_confidence = 0.9
    signature_end = len(value)
    if signature_start is not None:
        signature_end = min(
            (
                position for position in (quote_start, forward_start, footer_start)
                if position is not None and position > signature_start
            ),
            default=len(value),
        )
    candidates = [
        ("quoted-history", quote_start, len(value), "quote-marker", 0.86),
        ("forwarded-history", forward_start, len(value), "forward-marker", 0.9),
        ("signature", signature_start, signature_end, signature_reason, signature_confidence),
        ("automated-footer", footer_start, len(value), "footer-marker", 0.72),
    ]
    for kind, start, end, reason, confidence in candidates:
        if start is not None and 0 <= start < len(value):
            spans.append({"kind": kind, "start": start, "end": end, "reasonCode": reason, "confidence": confidence})
    authored_end = min((int(span["start"]) for span in spans), default=len(value))
    spans.insert(0, {"kind": "authored-text", "start": 0, "end": authored_end, "reasonCode": "before-first-history-signature-or-footer-marker", "confidence": 0.7})
    for span in spans:
        if not (0 <= int(span["start"]) <= int(span["end"]) <= len(value)):
            raise ValueError("Invalid canonical-text span.")
    return {"spans": spans, "overlapPolicy": "candidate history, signature, and footer spans may overlap; authored text ends at the earliest candidate marker"}


class GzipNdjsonSink:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.path.parent, 0o700)
        descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
        os.fchmod(descriptor, 0o600)
        self.temporary = Path(temporary)
        self.raw = os.fdopen(descriptor, "wb")
        self.output = gzip.GzipFile(fileobj=self.raw, mode="wb", mtime=0)
        self.rows = 0
        self.uncompressed_bytes = 0
        self.closed = False

    def write(self, value: object) -> None:
        encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        self.output.write(encoded)
        self.rows += 1
        self.uncompressed_bytes += len(encoded)

    def close(self) -> None:
        if not self.closed:
            self.output.close()
            self.raw.flush()
            os.fsync(self.raw.fileno())
            self.raw.close()
            self.closed = True

    def commit(self) -> dict[str, int]:
        self.close()
        os.replace(self.temporary, self.path)
        os.chmod(self.path, 0o600)
        return {"rows": self.rows, "uncompressedBytes": self.uncompressed_bytes, "compressedBytes": self.path.stat().st_size}

    def abort(self) -> None:
        try:
            self.close()
        finally:
            try:
                self.temporary.unlink()
            except FileNotFoundError:
                pass


class PlainNdjsonSink:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        os.chmod(self.path.parent, 0o700)
        descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
        os.fchmod(descriptor, 0o600)
        self.temporary = Path(temporary)
        self.output = os.fdopen(descriptor, "wb")
        self.rows = 0
        self.bytes = 0

    def write(self, value: object) -> None:
        encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n"
        self.output.write(encoded)
        self.rows += 1
        self.bytes += len(encoded)

    def commit(self) -> dict[str, int]:
        self.output.flush()
        os.fsync(self.output.fileno())
        self.output.close()
        os.replace(self.temporary, self.path)
        os.chmod(self.path, 0o600)
        return {"rows": self.rows, "bytes": self.bytes}

    def abort(self) -> None:
        try:
            self.output.close()
        finally:
            try:
                self.temporary.unlink()
            except FileNotFoundError:
                pass


def write_private_summary(path: Path, value: object) -> None:
    private_json(path, value)


class OlmMessageHandler(handler.ContentHandler):
    def __init__(self) -> None:
        super().__init__()
        self.values: dict[str, str] = {}
        self.attachments: list[dict[str, str]] = []
        self._active: str | None = None
        self._parts: list[str] = []

    def startElement(self, name: str, attrs: object) -> None:  # noqa: N802
        tag = local_name(name)
        if tag == "messageAttachment":
            get_names = getattr(attrs, "getNames", None)
            get_value = getattr(attrs, "getValue", None)
            self.attachments.append({
                local_name(str(key)): str(get_value(key))
                for key in (get_names() if callable(get_names) else [])
                if callable(get_value)
            })
        if self._active is None and tag in OLM_BODY_FIELDS:
            self._active = tag
            self._parts = []

    def characters(self, content: str) -> None:
        if self._active is not None:
            self._parts.append(content)

    def endElement(self, name: str) -> None:  # noqa: N802
        if self._active == local_name(name):
            self.values[self._active] = "".join(self._parts)
            self._active = None
            self._parts = []


def parse_olm_message(stream: BinaryIO) -> tuple[OlmMessageHandler, list[str]]:
    output = OlmMessageHandler()
    warnings: list[str] = []
    try:
        parser = make_parser()
        parser.setFeature(handler.feature_external_ges, False)
        try:
            parser.setFeature(handler.feature_external_pes, False)
        except SAXException:
            pass
        parser.setContentHandler(output)
        parser.parse(stream)
    except (SAXException, UnicodeError, ValueError):
        warnings.append("malformed-xml")
    return output, warnings


def length_bucket(length: int) -> str:
    if length == 0:
        return "empty"
    for upper in (100, 500, 2_000, 10_000, 50_000):
        if length <= upper:
            return f"1-{upper}" if upper == 100 else f"up-to-{upper}"
    return "over-50000"


def comparable_text(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def canonical_record(
    plain: str,
    html: str,
    *,
    classify_nominal_plain: bool = False,
) -> tuple[dict[str, object], Counter[str]]:
    warnings: list[str] = []
    plain_clean = unicodedata.normalize("NFC", plain).strip()
    html_clean = unicodedata.normalize("NFC", html).strip()
    nominal_plain_is_html = classify_nominal_plain and (
        is_html_like(plain_clean) or contains_active_markup(plain_clean)
    )
    plain_converted, plain_external_urls, plain_warnings = (
        html_to_readable_text(plain_clean) if nominal_plain_is_html else ("", False, [])
    )
    html_converted, html_external_urls, html_warnings = (
        html_to_readable_text(html_clean) if html_clean else ("", False, [])
    )
    warnings.extend([*plain_warnings, *html_warnings])
    if nominal_plain_is_html:
        warnings.append("nominal-plain-contained-html")
    if plain_clean and not nominal_plain_is_html:
        canonical = plain_clean
        source = "plain"
        if html_converted and comparable_text(plain_clean) != comparable_text(html_converted):
            warnings.append("plain-and-html-disagree")
            if min(len(plain_clean), len(html_converted)) * 4 < max(len(plain_clean), len(html_converted)):
                warnings.append("body-representation-ambiguous")
    elif plain_converted or html_converted:
        candidates = [value for value in (plain_converted, html_converted) if value]
        canonical = max(candidates, key=len)
        source = "html-to-text"
        if plain_converted and html_converted and comparable_text(plain_converted) != comparable_text(html_converted):
            warnings.append("plain-and-html-disagree")
            if min(len(plain_converted), len(html_converted)) * 4 < max(len(plain_converted), len(html_converted)):
                warnings.append("body-representation-ambiguous")
    else:
        canonical = ""
        source = "failed" if plain_clean or html_clean else "empty"
        if source == "failed":
            warnings.append("html-conversion-empty")
    source_before_recovery = source
    recovered_text = ""
    if is_rtf_like(plain_clean) or is_rtf_like(html_clean):
        recovered_text = max(
            (rtf_to_text(value) for value in (plain_clean, html_clean) if is_rtf_like(value)),
            key=len,
            default="",
        )
        if recovered_text:
            canonical = recovered_text
            source = "html-to-text"
            warnings.extend(["rtf-like-representation-recovered", "non-html-textual-representation"])
    if source == "failed" and not recovered_text:
        diagnostic_candidates = []
        for value in (plain_clean, html_clean):
            if not value or not (is_html_like(value) or bool(ANY_TAG_RE.search(value))):
                continue
            candidate = conservative_visible_text(value)
            if contains_active_markup(candidate):
                candidate = html_to_readable_text(candidate)[0]
            if not contains_active_markup(candidate):
                diagnostic_candidates.append(candidate)
        recovered_text = max(diagnostic_candidates, key=len, default="")
    if source == "failed" and recovered_text:
        canonical = recovered_text
        source = "html-to-text"
        warnings.extend(["failed-representation-recovered", "conservative-diagnostic-recovery"])
    diagnostic = representation_diagnostic(
        plain_clean,
        html_clean,
        classify_nominal_plain=classify_nominal_plain,
        canonical_source_before=source_before_recovery,
        canonical_source_after=source,
        recovered_text=recovered_text,
    )
    if source == "failed" and diagnostic["outcome"] == "legitimate-empty":
        source = "empty"
        diagnostic["canonicalSourceAfterRecovery"] = source
        warnings.append("legitimate-empty-source-representation")
    if source != "empty" and contains_active_markup(canonical):
        raise ValueError("Canonical text still contains active HTML-like markup after conversion.")
    alternate: dict[str, object] = {
        "plainPresent": bool(plain_clean),
        "plainLength": len(plain_clean),
        "nominalPlainHtmlLike": nominal_plain_is_html,
        "nominalPlainTextLength": len(plain_converted) if nominal_plain_is_html else len(plain_clean),
        "htmlPresent": bool(html_clean),
        "rawHtmlCharacterLength": len(html_clean),
        "htmlTextLength": len(html_converted),
        "externalUrlPresent": plain_external_urls or html_external_urls,
    }
    if plain_clean:
        alternate["rawPlainSha256"] = hashlib.sha256(plain_clean.encode("utf-8")).hexdigest()
    if html_clean:
        alternate["rawHtmlSha256"] = hashlib.sha256(html_clean.encode("utf-8")).hexdigest()
    if html_converted:
        alternate["htmlTextSha256"] = hashlib.sha256(html_converted.encode("utf-8")).hexdigest()
    result = {
        "canonicalText": canonical,
        "canonicalTextSource": source,
        "textLength": len(canonical),
        "segmentation": segment_text(canonical),
        "lineEndings": line_endings(canonical),
        "alternateRepresentations": alternate,
        "conversionWarnings": sorted(set(warnings)),
        "representationAudit": diagnostic,
    }
    return result, Counter([source])


def normalized_extension(value: str) -> str | None:
    extension = clean_text(value).lower()
    if not extension:
        return None
    return extension if extension.startswith(".") else f".{extension}"


def load_ndjson_by_key(path: Path, key: str) -> dict[object, dict[str, object]]:
    output: dict[object, dict[str, object]] = {}
    with path.open(encoding="utf-8") as source:
        for line in source:
            if line.strip():
                row = json.loads(line)
                output[row[key]] = row
    return output


def extract_outlook_messages(olm_path: Path, base_index_path: Path, output_dir: Path) -> dict[str, object]:
    base = load_ndjson_by_key(base_index_path, "sourceEntryPath")
    index = PlainNdjsonSink(output_dir / "message-index.ndjson")
    content = GzipNdjsonSink(output_dir / "message-content.ndjson.gz")
    attachments = GzipNdjsonSink(output_dir / "attachments.ndjson.gz")
    physical_attachments = GzipNdjsonSink(output_dir / "physical-attachment-index.ndjson.gz")
    statuses: Counter[str] = Counter()
    body_sources: Counter[str] = Counter()
    representation_statuses: Counter[str] = Counter()
    warnings: Counter[str] = Counter()
    representation_warnings: Counter[str] = Counter()
    before_sources: Counter[str] = Counter()
    before_lengths: Counter[str] = Counter()
    after_lengths: Counter[str] = Counter()
    nominal_plain_present = nominal_plain_html = ambiguous = 0
    subjects = bodies = attachment_declared_bytes = 0
    attachment_classes: Counter[str] = Counter()
    match_evidence_counts: Counter[str] = Counter()
    logical_reference_counts: Counter[str] = Counter()
    matched_physical_ids: set[str] = set()
    matched_unique_physical_bytes = 0
    first_matched_declared_bytes = duplicate_declared_bytes = unmatched_declared_bytes = ambiguous_declared_bytes = 0
    logical_references_without_usable_size = 0
    review_samples: dict[str, list[dict[str, object]]] = {
        key: [] for key in (
            "matchedPhysicalEntry", "duplicateLogicalReference", "unmatchedLogicalReference",
            "unreferencedPhysicalEntry", "ambiguousPhysicalMatch",
        )
    }
    try:
        with zipfile.ZipFile(olm_path) as archive:
            physical_entries = [
                (item, archive_ordinal)
                for archive_ordinal, item in enumerate(archive.infolist(), 1)
                if not item.is_dir() and "com.microsoft.__Attachments" in PurePosixPath(item.filename).parts
            ]
            physical_entries.sort(key=lambda pair: (pair[0].filename, pair[1]))
            path_occurrences: Counter[str] = Counter()
            physical_records: list[tuple[zipfile.ZipInfo, str, int]] = []
            for ordinal, (item, _) in enumerate(physical_entries, 1):
                path_occurrences[item.filename] += 1
                physical_records.append((
                    item,
                    f"outlook-physical-attachment-{ordinal:08d}",
                    path_occurrences[item.filename],
                ))
            duplicate_zip_path_count = sum(max(0, count - 1) for count in path_occurrences.values())
            physical_by_path: dict[str, list[tuple[zipfile.ZipInfo, str, int]]] = {}
            for record in physical_records:
                physical_by_path.setdefault(record[0].filename, []).append(record)
            physical_by_name_and_size: dict[tuple[str, int], list[zipfile.ZipInfo]] = {}
            physical_record_by_object_id: dict[int, tuple[zipfile.ZipInfo, str, int]] = {}
            for physical_entry, physical_id, occurrence in physical_records:
                physical_record_by_object_id[id(physical_entry)] = (physical_entry, physical_id, occurrence)
                key = (unicodedata.normalize("NFC", PurePosixPath(physical_entry.filename).name).casefold(), physical_entry.file_size)
                physical_by_name_and_size.setdefault(key, []).append(physical_entry)
            entries = sorted(
                [item for item in archive.infolist() if not item.is_dir() and MESSAGE_FILE_RE.fullmatch(PurePosixPath(item.filename).name)],
                key=lambda item: item.filename,
            )
            for ordinal, entry in enumerate(entries, 1):
                base_row = base.get(entry.filename)
                if base_row is None:
                    raise ValueError("Outlook source message is absent from the existing source index.")
                with archive.open(entry) as source:
                    parsed, row_warnings = parse_olm_message(source)
                source_number_match = MESSAGE_FILE_RE.fullmatch(PurePosixPath(entry.filename).name)
                source_number = int(source_number_match.group(1)) if source_number_match else ordinal
                identity = f"outlook-message-{ordinal:08d}"
                subject = clean_text(parsed.values.get("OPFMessageCopySubject"))
                nominal_plain = parsed.values.get("OPFMessageCopyBody", "")
                nominal_html = parsed.values.get("OPFMessageCopyHTMLBody", "")
                old_plain = unicodedata.normalize("NFC", nominal_plain).strip()
                old_html_text = html_to_text(unicodedata.normalize("NFC", nominal_html).strip())[0] if nominal_html.strip() else ""
                before_source = "plain" if old_plain else "html-to-text" if old_html_text else "empty"
                before_sources[before_source] += 1
                before_lengths[length_bucket(len(old_plain if old_plain else old_html_text))] += 1
                nominal_plain_present += int(bool(old_plain))
                nominal_plain_html += int(bool(old_plain) and is_html_like(old_plain))
                body, distribution = canonical_record(nominal_plain, nominal_html, classify_nominal_plain=True)
                body_sources.update(distribution)
                body_representation_status = representation_status(body)
                representation_statuses[body_representation_status] += 1
                representation_warnings.update(body["conversionWarnings"])
                ambiguous += int("body-representation-ambiguous" in body["conversionWarnings"])
                after_lengths[length_bucket(int(body["textLength"]))] += 1
                subjects += int(bool(subject))
                bodies += int(bool(body["canonicalText"]))
                status = "failed" if "malformed-xml" in row_warnings else "partial" if row_warnings else "complete"
                statuses[status] += 1
                warnings.update(row_warnings)
                attachment_count = 0
                for attachment_ordinal, item in enumerate(parsed.attachments, 1):
                    filename = clean_text(item.get("OPFAttachmentName"))
                    declared = item.get("OPFAttachmentContentFileSize", "")
                    try:
                        numeric_size = float(declared)
                        declared_size = int(numeric_size) if math.isfinite(numeric_size) and numeric_size >= 0 else None
                    except ValueError:
                        declared_size = None
                    if declared_size is not None:
                        attachment_declared_bytes += declared_size
                    else:
                        logical_references_without_usable_size += 1
                    source_reference = clean_text(item.get("OPFAttachmentURL"))
                    exact_candidates = physical_by_path.get(source_reference, []) if source_reference else []
                    matched_entry: zipfile.ZipInfo | None = exact_candidates[0][0] if len(exact_candidates) == 1 else None
                    match_evidence = "exact-source-reference" if matched_entry is not None else None
                    ambiguous_candidates: list[zipfile.ZipInfo] = []
                    if len(exact_candidates) > 1:
                        ambiguous_candidates = [candidate[0] for candidate in exact_candidates]
                    elif matched_entry is None and filename and declared_size is not None:
                        ambiguous_candidates = physical_by_name_and_size.get(
                            (unicodedata.normalize("NFC", filename).casefold(), declared_size),
                            [],
                        )
                        if len(ambiguous_candidates) == 1:
                            matched_entry = ambiguous_candidates[0]
                            match_evidence = "unique-normalized-filename-and-size"
                    if matched_entry is not None:
                        physical_id = physical_record_by_object_id[id(matched_entry)][1]
                        logical_reference_counts[physical_id] += 1
                        duplicate = logical_reference_counts[physical_id] > 1
                        reference_class = "duplicateLogicalReference" if duplicate else "matchedPhysicalEntry"
                        matched_physical_ids.add(physical_id)
                        if duplicate and declared_size is not None:
                            duplicate_declared_bytes += declared_size
                        elif declared_size is not None:
                            first_matched_declared_bytes += declared_size
                    elif len(ambiguous_candidates) > 1:
                        physical_id = None
                        duplicate = False
                        reference_class = "ambiguousPhysicalMatch"
                        match_evidence = "ambiguous-candidate-set"
                        if declared_size is not None:
                            ambiguous_declared_bytes += declared_size
                    else:
                        physical_id = None
                        duplicate = False
                        reference_class = "unmatchedLogicalReference"
                        match_evidence = "unmatched"
                        if declared_size is not None:
                            unmatched_declared_bytes += declared_size
                    attachment_classes[reference_class] += 1
                    match_evidence_counts[str(match_evidence)] += 1
                    if len(review_samples[reference_class]) < 10:
                        review_samples[reference_class].append({
                            "logicalAttachmentId": f"{identity}-attachment-{attachment_ordinal:04d}",
                            "matchedPhysicalEntryId": physical_id,
                            "matchEvidence": match_evidence,
                            "declaredSizePresent": declared_size is not None,
                            "selectionReason": reference_class,
                        })
                    content_id = clean_text(item.get("OPFAttachmentContentID")) or None
                    disposition = clean_text(item.get("OPFAttachmentContentDisposition")).lower() or "attachment"
                    inline_evidence: bool | None = True if content_id else None
                    inline_conflict = disposition == "attachment" and inline_evidence is True
                    attachment = {
                        "sourceMessageIdentity": identity,
                        "attachmentOrdinal": attachment_ordinal,
                        "decodedFilename": filename or None,
                        "normalizedFilename": unicodedata.normalize("NFC", filename).strip() if filename else None,
                        "extension": normalized_extension(item.get("OPFAttachmentContentExtension") or PurePosixPath(filename).suffix),
                        "mimeType": clean_text(item.get("OPFAttachmentContentType")) or None,
                        "declaredOrMetadataSize": declared_size,
                        "encodedSize": None,
                        "contentDisposition": disposition,
                        "contentId": content_id,
                        "inlineEvidence": inline_evidence,
                        "inlineConflict": inline_conflict,
                        "embeddedMessageIndicator": (item.get("OPFAttachmentContentType") or "").lower() == "message/rfc822",
                        "sourceReference": source_reference or None,
                        "attachmentReferenceClass": reference_class,
                        "matchedPhysicalEntryId": physical_id,
                        "physicalMatchEvidence": match_evidence,
                        "parseStatus": "complete",
                        "warnings": ["inline-disposition-conflict"] if inline_conflict else [],
                        "binaryEntryOpened": False,
                    }
                    attachments.write(attachment)
                    attachment_count += 1
                index_row = {
                    **base_row,
                    "stableSourceIdentity": identity,
                    "sourceMessageNumber": source_number,
                    "inReplyTo": clean_text(parsed.values.get("OPFMessageCopyInReplyTo")) or None,
                    "references": clean_text(parsed.values.get("OPFMessageCopyReferences")).split() if parsed.values.get("OPFMessageCopyReferences") else [],
                    "contentRecordId": identity,
                    "attachmentCount": attachment_count,
                    "parseStatus": status,
                    "sourceParseStatus": status,
                    "representationStatus": body_representation_status,
                    "representationWarnings": body["conversionWarnings"],
                    "warnings": sorted(set([*base_row.get("warnings", []), *row_warnings])),
                }
                index.write(index_row)
                content.write({
                    "contentRecordId": identity,
                    "rawDecodedSubject": subject,
                    "normalizedSubject": re.sub(r"\s+", " ", subject).strip(),
                    **body,
                    "parseStatus": status,
                    "sourceParseStatus": status,
                    "representationStatus": body_representation_status,
                    "representationWarnings": body["conversionWarnings"],
                    "warnings": row_warnings,
                })
            for physical_entry, physical_id, path_occurrence in physical_records:
                referenced = physical_id in matched_physical_ids
                if not referenced:
                    attachment_classes["unreferencedPhysicalEntry"] += 1
                    if len(review_samples["unreferencedPhysicalEntry"]) < 10:
                        review_samples["unreferencedPhysicalEntry"].append({
                            "physicalAttachmentId": physical_id,
                            "selectionReason": "unreferencedPhysicalEntry",
                        })
                physical_attachments.write({
                    "physicalAttachmentId": physical_id,
                    "sourceEntryPath": physical_entry.filename,
                    "sourceEntryPathOccurrence": path_occurrence,
                    "normalizedFilename": unicodedata.normalize("NFC", PurePosixPath(physical_entry.filename).name),
                    "extension": normalized_extension(PurePosixPath(physical_entry.filename).suffix),
                    "uncompressedZipEntryBytes": physical_entry.file_size,
                    "compressedZipEntryBytes": physical_entry.compress_size,
                    "logicalReferenceCount": logical_reference_counts[physical_id],
                    "referenceStatus": "referenced" if referenced else "unreferencedPhysicalEntry",
                    "binaryEntryOpened": False,
                    "binaryEntryHashed": False,
                })
            matched_unique_physical_bytes = sum(
                entry.file_size
                for entry, physical_id, _ in physical_records
                if physical_id in matched_physical_ids
            )
        if index.rows != len(base):
            raise ValueError("Outlook message extraction does not reconcile to the existing source index.")
        index_metrics = index.commit()
        content_metrics = content.commit()
        attachment_metrics = attachments.commit()
        physical_metrics = physical_attachments.commit()
    except Exception:
        index.abort()
        content.abort()
        attachments.abort()
        physical_attachments.abort()
        raise
    physical_uncompressed = sum(entry.file_size for entry, _ in physical_entries)
    physical_compressed = sum(entry.compress_size for entry, _ in physical_entries)
    unreferenced_physical_uncompressed = sum(
        entry.file_size
        for entry, physical_id, _ in physical_records
        if physical_id not in matched_physical_ids
    )
    duplicate_references = sum(max(0, count - 1) for count in logical_reference_counts.values())
    if duplicate_references != attachment_classes["duplicateLogicalReference"]:
        raise ValueError("Duplicate logical attachment reference accounting failed.")
    attachment_reconciliation = {
        "version": 3,
        "logicalAttachmentReferenceCount": attachments.rows,
        "firstMatchedLogicalReferenceCount": attachment_classes["matchedPhysicalEntry"],
        "duplicateLogicalReferenceCount": duplicate_references,
        "allMatchedLogicalReferenceCount": attachment_classes["matchedPhysicalEntry"] + duplicate_references,
        "unmatchedLogicalReferenceCount": attachment_classes["unmatchedLogicalReference"],
        "ambiguousPhysicalMatchCount": attachment_classes["ambiguousPhysicalMatch"],
        "physicalAttachmentEntryCount": len(physical_entries),
        "matchedUniquePhysicalEntryCount": len(matched_physical_ids),
        "unreferencedPhysicalEntryCount": attachment_classes["unreferencedPhysicalEntry"],
        "byteMetrics": {
            "allLogicalDeclaredBytes": attachment_declared_bytes,
            "firstMatchedLogicalDeclaredBytes": first_matched_declared_bytes,
            "duplicateLogicalDeclaredBytes": duplicate_declared_bytes,
            "unmatchedLogicalDeclaredBytes": unmatched_declared_bytes,
            "ambiguousLogicalDeclaredBytes": ambiguous_declared_bytes,
            "logicalReferencesWithoutUsableDeclaredSize": logical_references_without_usable_size,
            "allPhysicalUncompressedZipEntryBytes": physical_uncompressed,
            "allPhysicalCompressedZipEntryBytes": physical_compressed,
            "matchedUniquePhysicalUncompressedBytes": matched_unique_physical_bytes,
            "unreferencedPhysicalUncompressedBytes": unreferenced_physical_uncompressed,
        },
        "matchEvidenceCounts": {
            "exactSourceReference": match_evidence_counts["exact-source-reference"],
            "uniqueNormalizedFilenamePlusSize": match_evidence_counts["unique-normalized-filename-and-size"],
            "ambiguousCandidateSet": match_evidence_counts["ambiguous-candidate-set"],
            "unmatched": match_evidence_counts["unmatched"],
        },
        "duplicateZipCentralDirectoryPathCount": duplicate_zip_path_count,
        "duplicateZipPathsUseOccurrenceQualifiedPhysicalIdentities": True,
        "reviewSamples": review_samples,
        "filenameOnlyMatchTreatedAsExact": False,
        "physicalAttachmentEntriesOpened": False,
        "physicalAttachmentContentsHashed": False,
        "passed": (
            attachments.rows == sum(
                attachment_classes[key]
                for key in ("matchedPhysicalEntry", "duplicateLogicalReference", "unmatchedLogicalReference", "ambiguousPhysicalMatch")
            )
            and attachment_declared_bytes == (
                first_matched_declared_bytes + duplicate_declared_bytes
                + unmatched_declared_bytes + ambiguous_declared_bytes
            )
            and attachments.rows == sum(match_evidence_counts.values())
        ),
    }
    if not attachment_reconciliation["passed"]:
        raise ValueError("Logical Outlook attachment reference reconciliation failed.")
    write_private_summary(output_dir / "attachment-reference-reconciliation.json", attachment_reconciliation)
    body_audit = {
        "version": 2,
        "sourceRows": index.rows,
        "sourceRowsReconciled": index.rows == len(base),
        "nominalPlainFieldsPresent": nominal_plain_present,
        "nominalPlainFieldsClassifiedHtmlLike": nominal_plain_html,
        "canonicalSourceCountsBefore": dict(sorted(before_sources.items())),
        "canonicalSourceCountsAfter": dict(sorted(body_sources.items())),
        "canonicalPlain": body_sources["plain"],
        "canonicalHtmlToText": body_sources["html-to-text"],
        "empty": body_sources["empty"],
        "ambiguous": ambiguous,
        "conversionWarningCounts": dict(sorted(representation_warnings.items())),
        "textLengthDistributionBefore": dict(sorted(before_lengths.items())),
        "textLengthDistributionAfter": dict(sorted(after_lengths.items())),
    }
    write_private_summary(output_dir / "body-representation-audit.json", body_audit)
    summary = {
        "version": 2,
        "source": "outlook",
        "messageRows": index.rows,
        "subjectPresent": subjects,
        "canonicalTextPresent": bodies,
        "canonicalTextSourceCounts": dict(sorted(body_sources.items())),
        "parseStatusCounts": dict(sorted(statuses.items())),
        "sourceParseStatusCounts": dict(sorted(statuses.items())),
        "representationStatusCounts": dict(sorted(representation_statuses.items())),
        "warningCounts": dict(sorted(warnings.items())),
        "bodyRepresentationWarningCounts": dict(sorted(representation_warnings.items())),
        "attachmentMetadataRows": attachments.rows,
        "summedLogicalAttachmentDeclaredOrMetadataBytes": attachment_declared_bytes,
        "physicalAttachmentEntryRows": physical_attachments.rows,
        "attachmentBinaryEntriesOpened": False,
        "attachmentBinaryBodiesDecoded": False,
        "attachmentBinaryContentsHashed": False,
        "streams": {
            "index": index_metrics,
            "content": content_metrics,
            "attachments": attachment_metrics,
            "physicalAttachmentIndex": physical_metrics,
        },
    }
    write_private_summary(output_dir / "extraction-summary.json", summary)
    return summary


def header_block(source: BinaryIO) -> tuple[bytes, list[bytes]]:
    lines: list[bytes] = []
    while True:
        line = source.readline()
        if not line:
            return b"".join(lines), lines
        lines.append(line)
        if line in {b"\n", b"\r\n"}:
            return b"".join(lines), lines


def boundary_kind(line: bytes, boundary: bytes) -> str | None:
    stripped = line.rstrip(b"\r\n")
    if stripped == b"--" + boundary:
        return "next"
    if stripped == b"--" + boundary + b"--":
        return "close"
    return None


def attachment_from_headers(message: object, identity: str, ordinal: int) -> dict[str, object]:
    get = getattr(message, "get")
    get_content_type = getattr(message, "get_content_type")
    get_disposition = getattr(message, "get_content_disposition")
    get_filename = getattr(message, "get_filename")
    filename = decode_header_text(get_filename())
    mime_type = str(get_content_type()).lower()
    disposition = str(get_disposition() or "inline").lower()
    content_id = clean_text(str(get("Content-ID") or "")).strip("<>") or None
    inline_evidence: bool | None = True if disposition == "inline" or content_id else False if disposition == "attachment" else None
    inline_conflict = disposition == "attachment" and content_id is not None
    return {
        "sourceMessageIdentity": identity,
        "attachmentOrdinal": ordinal,
        "decodedFilename": filename or None,
        "normalizedFilename": unicodedata.normalize("NFC", filename).strip() if filename else None,
        "extension": normalized_extension(PurePosixPath(filename).suffix),
        "mimeType": mime_type,
        "declaredOrMetadataSize": None,
        "encodedSize": 0,
        "contentDisposition": disposition,
        "contentId": content_id,
        "inlineEvidence": inline_evidence,
        "inlineConflict": inline_conflict,
        "embeddedMessageIndicator": mime_type == "message/rfc822",
        "parseStatus": "complete",
        "warnings": ["inline-disposition-conflict"] if inline_conflict else [],
        "binaryPayloadDecoded": False,
    }


def sanitize_mime_entity(
    source: BinaryIO,
    target: BinaryIO,
    parent_boundary: bytes | None,
    identity: str,
    attachment_rows: list[dict[str, object]],
) -> bytes | None:
    raw_headers, header_lines = header_block(source)
    target.write(raw_headers)
    try:
        headers = BytesHeaderParser(policy=policy.default).parsebytes(raw_headers)
    except Exception:
        headers = BytesHeaderParser(policy=policy.compat32).parsebytes(raw_headers)
    content_type = headers.get_content_type().lower()
    disposition = headers.get_content_disposition()
    filename = headers.get_filename()
    is_attachment = disposition == "attachment" or filename is not None or (not content_type.startswith("text/") and not content_type.startswith("multipart/"))
    if is_attachment:
        attachment_rows.append(attachment_from_headers(headers, identity, len(attachment_rows) + 1))
    if content_type.startswith("multipart/") and not is_attachment:
        boundary_value = headers.get_boundary()
        if not boundary_value:
            return consume_entity_body(source, target, parent_boundary, False, None)
        boundary = boundary_value.encode("utf-8", "surrogateescape")
        while True:
            line = source.readline()
            if not line:
                return None
            kind = boundary_kind(line, boundary)
            if kind == "next":
                target.write(line)
                break
            if kind == "close":
                target.write(line)
                return consume_entity_body(source, target, parent_boundary, False, None)
        while True:
            delimiter = sanitize_mime_entity(source, target, boundary, identity, attachment_rows)
            if delimiter is None:
                return None
            kind = boundary_kind(delimiter, boundary)
            target.write(delimiter)
            if kind == "close":
                return consume_entity_body(source, target, parent_boundary, False, None)
    attachment = attachment_rows[-1] if is_attachment else None
    return consume_entity_body(source, target, parent_boundary, content_type.startswith("text/") and not is_attachment, attachment)


def consume_entity_body(
    source: BinaryIO,
    target: BinaryIO,
    parent_boundary: bytes | None,
    preserve: bool,
    attachment: dict[str, object] | None,
) -> bytes | None:
    encoded = 0
    while True:
        line = source.readline()
        if not line:
            if attachment is not None:
                attachment["encodedSize"] = encoded
            return None
        if parent_boundary is not None and boundary_kind(line, parent_boundary) is not None:
            if attachment is not None:
                attachment["encodedSize"] = encoded
            return line
        encoded += len(line)
        if preserve:
            target.write(line)


def iter_mbox_spools(inventory_path: Path, temporary_root: Path) -> Iterable[tuple[int, BinaryIO, int, bool]]:
    ordinal = 0
    current: BinaryIO | None = None
    current_size = 0
    spilled = False
    for archive_path, member_name in mbox_members(inventory_path):
        with zipfile.ZipFile(archive_path) as archive, archive.open(member_name) as source:
            for line in source:
                if STRICT_BOUNDARY_RE.fullmatch(line):
                    if current is not None:
                        current.seek(0)
                        yield ordinal, current, current_size, spilled
                        current.close()
                    ordinal += 1
                    current = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b", dir=temporary_root)
                    current_size = 0
                    spilled = False
                    continue
                if current is not None:
                    current.write(line)
                    current_size += len(line)
                    spilled = spilled or current_size > 8 * 1024 * 1024
    if current is not None:
        current.seek(0)
        yield ordinal, current, current_size, spilled
        current.close()


def extract_text_part(part: object) -> tuple[str, list[str]]:
    warnings: list[str] = []
    try:
        get_content = getattr(part, "get_content")
        value = get_content()
        if isinstance(value, str):
            return unicodedata.normalize("NFC", value), warnings
    except (LookupError, UnicodeError, ValueError):
        warnings.append("text-decode-recovery")
    try:
        get_payload = getattr(part, "get_payload")
        decoded = get_payload(decode=True)
        if isinstance(decoded, bytes):
            charset = getattr(part, "get_content_charset")() or "utf-8"
            return unicodedata.normalize("NFC", decoded.decode(charset, "replace")), warnings
    except (LookupError, UnicodeError, ValueError):
        warnings.append("text-decode-failed")
    return "", warnings


def message_readable_parts(message: object) -> tuple[str, str, list[str]]:
    plain_parts: list[str] = []
    html_parts: list[str] = []
    warnings: list[str] = []
    walk = getattr(message, "walk")
    for part in walk():
        if getattr(part, "is_multipart")():
            continue
        if getattr(part, "get_content_disposition")() == "attachment" or getattr(part, "get_filename")() is not None:
            continue
        content_type = getattr(part, "get_content_type")().lower()
        if content_type not in {"text/plain", "text/html"}:
            continue
        text, row_warnings = extract_text_part(part)
        warnings.extend(row_warnings)
        if content_type == "text/plain":
            plain_parts.append(text)
        else:
            html_parts.append(text)
    return "\n".join(plain_parts), "\n".join(html_parts), warnings


def extract_gmail_messages(inventory_path: Path, base_index_path: Path, output_dir: Path) -> dict[str, object]:
    base = load_ndjson_by_key(base_index_path, "sourceOrdinal")
    output_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    index = PlainNdjsonSink(output_dir / "message-index.ndjson")
    content = GzipNdjsonSink(output_dir / "message-content.ndjson.gz")
    attachments = GzipNdjsonSink(output_dir / "attachments.ndjson.gz")
    statuses: Counter[str] = Counter()
    warning_counts: Counter[str] = Counter()
    body_sources: Counter[str] = Counter()
    representation_statuses: Counter[str] = Counter()
    subjects = bodies = attachment_encoded_bytes = spooled = largest = 0
    try:
        for ordinal, raw, raw_size, spilled in iter_mbox_spools(inventory_path, output_dir):
            base_row = base.get(ordinal)
            if base_row is None:
                raise ValueError("Gmail source message is absent from the existing source index.")
            largest = max(largest, raw_size)
            spooled += int(spilled)
            sanitized = tempfile.SpooledTemporaryFile(max_size=8 * 1024 * 1024, mode="w+b", dir=output_dir)
            attachment_rows: list[dict[str, object]] = []
            sanitize_mime_entity(raw, sanitized, None, f"gmail-message-{ordinal:08d}", attachment_rows)
            sanitized.seek(0)
            row_warnings: list[str] = []
            try:
                message = BytesParser(policy=policy.default).parse(sanitized)
                row_warnings.extend("mime-defect" for _ in message.defects)
            except Exception:
                message = BytesParser(policy=policy.compat32).parse(sanitized)
                row_warnings.append("mime-parse-recovery")
            plain, html, text_warnings = message_readable_parts(message)
            row_warnings.extend(text_warnings)
            body, distribution = canonical_record(plain, html, classify_nominal_plain=True)
            body_sources.update(distribution)
            body_representation_status = representation_status(body)
            representation_statuses[body_representation_status] += 1
            subject = decode_header_text(message.get("Subject"))
            subjects += int(bool(subject))
            bodies += int(bool(body["canonicalText"]))
            status = "partial" if row_warnings else "complete"
            statuses[status] += 1
            warning_counts.update(row_warnings)
            identity = f"gmail-message-{ordinal:08d}"
            for attachment in attachment_rows:
                attachments.write(attachment)
                attachment_encoded_bytes += int(attachment["encodedSize"])
            in_reply_to = clean_text(str(message.get("In-Reply-To") or ""))
            references = clean_text(str(message.get("References") or "")).split()
            index.write({
                **base_row,
                "stableSourceIdentity": identity,
                "inReplyTo": in_reply_to or None,
                "references": references,
                "contentRecordId": identity,
                "attachmentCount": len(attachment_rows),
                "encodedMessageBytes": raw_size,
                "parseStatus": status,
                "sourceParseStatus": status,
                "representationStatus": body_representation_status,
                "representationWarnings": body["conversionWarnings"],
                "warnings": sorted(set([*base_row.get("warnings", []), *row_warnings])),
            })
            content.write({
                "contentRecordId": identity,
                "rawDecodedSubject": subject,
                "normalizedSubject": re.sub(r"\s+", " ", subject).strip(),
                **body,
                "parseStatus": status,
                "sourceParseStatus": status,
                "representationStatus": body_representation_status,
                "representationWarnings": body["conversionWarnings"],
                "warnings": sorted(set(row_warnings)),
            })
            sanitized.close()
        if index.rows != len(base):
            raise ValueError("Gmail message extraction does not reconcile to the existing source index.")
        index_metrics = index.commit()
        content_metrics = content.commit()
        attachment_metrics = attachments.commit()
    except Exception:
        index.abort()
        content.abort()
        attachments.abort()
        raise
    summary = {
        "version": 2,
        "source": "gmail",
        "messageRows": index.rows,
        "subjectPresent": subjects,
        "canonicalTextPresent": bodies,
        "canonicalTextSourceCounts": dict(sorted(body_sources.items())),
        "parseStatusCounts": dict(sorted(statuses.items())),
        "sourceParseStatusCounts": dict(sorted(statuses.items())),
        "representationStatusCounts": dict(sorted(representation_statuses.items())),
        "warningCounts": dict(sorted(warning_counts.items())),
        "attachmentMetadataRows": attachments.rows,
        "summedAttachmentEncodedPayloadBytes": attachment_encoded_bytes,
        "attachmentBinaryBodiesDecoded": False,
        "memoryStrategy": {"spoolThresholdBytes": 8 * 1024 * 1024, "spooledMessageCount": spooled, "largestEncodedMessageBytes": largest, "wholeMboxBuffered": False},
        "streams": {"index": index_metrics, "content": content_metrics, "attachments": attachment_metrics},
    }
    write_private_summary(output_dir / "extraction-summary.json", summary)
    return summary


def xml_text(element: ElementTree.Element, tag: str) -> str:
    found = element.find(f".//{tag}")
    return clean_text("".join(found.itertext()) if found is not None else "")


def extract_outlook_contacts(olm_path: Path, output_dir: Path) -> dict[str, object]:
    sink = GzipNdjsonSink(output_dir / "contacts.ndjson.gz")
    statuses: Counter[str] = Counter()
    representation_statuses: Counter[str] = Counter()
    note_warnings: Counter[str] = Counter()
    note_sources: Counter[str] = Counter()
    source_tags: Counter[str] = Counter()
    nonempty_source_tags: Counter[str] = Counter()
    photo_shapes: Counter[str] = Counter()
    photo_true = photo_false = photo_present = 0
    organization_tags = ("OPFContactCopyCompany", "OPFContactCopyCompanyName", "OPFContactCopyOrganization")
    title_tags = ("OPFContactCopyJobTitle", "OPFContactCopyTitle")
    alias_tags = ("OPFContactCopyNickname", "OPFContactCopyAlias", "OPFContactCopyOtherName")
    category_tags = ("OPFContactCopyCategories", "OPFContactCopyCategory")
    url_tags = ("OPFContactCopyWebPage", "OPFContactCopyBusinessWebPage", "OPFContactCopyHomeWebPage")
    anniversary_tags = ("OPFContactCopyAnniversary", "OPFContactCopyWeddingAnniversary")
    phone_tags = (
        "OPFContactCopyBusinessPhone", "OPFContactCopyBusinessPhone2", "OPFContactCopyCellPhone",
        "OPFContactCopyHomePhone", "OPFContactCopyHomePhone2", "OPFContactCopyOtherPhone",
        "OPFContactCopyPager", "OPFContactCopyBusinessFax", "OPFContactCopyHomeFax",
    )
    address_tags = (
        "OPFContactCopyHomeStreetAddress", "OPFContactCopyHomeCity", "OPFContactCopyHomeState",
        "OPFContactCopyHomePostalCode", "OPFContactCopyHomeZip", "OPFContactCopyHomeCountry",
        "OPFContactCopyBusinessStreetAddress", "OPFContactCopyBusinessCity", "OPFContactCopyBusinessState",
        "OPFContactCopyBusinessPostalCode", "OPFContactCopyBusinessCountry",
        "OPFContactCopyOtherStreetAddress", "OPFContactCopyOtherCity", "OPFContactCopyOtherState",
        "OPFContactCopyOtherPostalCode", "OPFContactCopyOtherCountry",
    )
    try:
        with zipfile.ZipFile(olm_path) as archive:
            entries = sorted([item for item in archive.infolist() if PurePosixPath(item.filename).name == "Contacts.xml"], key=lambda item: item.filename)
            for source_ordinal, entry in enumerate(entries, 1):
                with archive.open(entry) as source:
                    data = source.read()
                if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
                    raise ValueError("Outlook Contacts XML contains a prohibited external-entity declaration.")
                root = ElementTree.fromstring(data)
                for record_ordinal, contact in enumerate(root.findall(".//contact"), 1):
                    for element in contact.iter():
                        tag = local_name(element.tag)
                        if SAFE_SCHEMA_TOKEN.fullmatch(tag):
                            source_tags[tag] += 1
                            if clean_text("".join(element.itertext())):
                                nonempty_source_tags[tag] += 1
                    emails = []
                    for email in contact.findall(".//contactEmailAddress"):
                        address = clean_text(email.attrib.get("OPFContactEmailAddressAddress") or "".join(email.itertext()))
                        if address:
                            emails.append({"address": address, "type": clean_text(email.attrib.get("OPFContactEmailAddressType")), "default": email.attrib.get("OPFContactEmailAddressIsDefault") == "1"})
                    image = xml_text(contact, "OPFContactCopyContactImage")
                    normalized_image = image.casefold()
                    if not image:
                        photo_shapes["empty"] += 1
                        photo_flag: bool | None = None
                    elif normalized_image in {"1", "true", "yes"}:
                        photo_shapes["boolean-like-truthy"] += 1
                        photo_flag = True
                        photo_true += 1
                    elif normalized_image in {"0", "false", "no"}:
                        photo_shapes["boolean-like-falsey"] += 1
                        photo_flag = False
                        photo_false += 1
                    else:
                        photo_shapes["unsupported-nonboolean"] += 1
                        photo_flag = None
                    photo_present += int(photo_flag is True)
                    notes_record, notes_distribution = canonical_record(
                        xml_text(contact, "OPFContactCopyNotesPlain"),
                        xml_text(contact, "OPFContactCopyNotes"),
                        classify_nominal_plain=True,
                    )
                    note_sources.update(notes_distribution)
                    note_warnings.update(notes_record["conversionWarnings"])
                    note_representation_status = representation_status(notes_record)
                    representation_statuses[note_representation_status] += 1
                    organization = next((xml_text(contact, tag) for tag in organization_tags if xml_text(contact, tag)), "")
                    title = next((xml_text(contact, tag) for tag in title_tags if xml_text(contact, tag)), "")
                    aliases = [value for tag in alias_tags if (value := xml_text(contact, tag))]
                    phones = [
                        {"value": value, "sourceField": tag}
                        for tag in phone_tags if (value := xml_text(contact, tag))
                    ]
                    postal_fields = [
                        {"value": value, "sourceField": tag}
                        for tag in address_tags if (value := xml_text(contact, tag))
                    ]
                    categories = [value for tag in category_tags if (value := xml_text(contact, tag))]
                    urls = [value for tag in url_tags if (value := xml_text(contact, tag))]
                    anniversary = next((xml_text(contact, tag) for tag in anniversary_tags if xml_text(contact, tag)), "")
                    record = {
                        "stableSourceIdentity": f"outlook-contact-{source_ordinal:03d}-{record_ordinal:08d}",
                        "displayName": xml_text(contact, "OPFContactCopyDisplayName"),
                        "structuredName": {"first": xml_text(contact, "OPFContactCopyFirstName"), "middle": xml_text(contact, "OPFContactCopyMiddleName"), "last": xml_text(contact, "OPFContactCopyLastName")},
                        "nicknamesAndAliases": aliases,
                        "emailAddresses": emails,
                        "phoneNumbers": phones,
                        "organization": organization,
                        "title": title,
                        "locality": xml_text(contact, "OPFContactCopyHomeCity"),
                        "region": xml_text(contact, "OPFContactCopyHomeState"),
                        "postalAddress": xml_text(contact, "OPFContactCopyHomeStreetAddress"),
                        "postalAddressFields": postal_fields,
                        "country": xml_text(contact, "OPFContactCopyHomeCountry"),
                        "birthday": xml_text(contact, "OPFContactCopyBirthday"),
                        "anniversary": anniversary,
                        "groupsOrCategories": categories,
                        "notes": notes_record["canonicalText"],
                        "notesRepresentation": notes_record["alternateRepresentations"],
                        "notesCanonicalSource": notes_record["canonicalTextSource"],
                        "notesConversionWarnings": notes_record["conversionWarnings"],
                        "notesRepresentationAudit": notes_record["representationAudit"],
                        "urls": urls,
                        "photo": {
                            "present": photo_flag is True,
                            "sourceFieldPresent": bool(image),
                            "sourceSemantics": "boolean-like-source-flag" if photo_flag is not None else "unsupported-or-absent-source-value",
                            "declaredMetadataOnly": True,
                            "binaryDecoded": False,
                            "binaryPersisted": False,
                        },
                        "parseStatus": "complete",
                        "sourceParseStatus": "complete",
                        "representationStatus": note_representation_status,
                        "representationWarnings": notes_record["conversionWarnings"],
                        "warnings": [],
                    }
                    sink.write(record)
                    statuses["complete"] += 1
        metrics = sink.commit()
    except Exception:
        sink.abort()
        raise
    summary = {
        "version": 3,
        "source": "outlook",
        "contactRows": sink.rows,
        "parseStatusCounts": dict(statuses),
        "sourceParseStatusCounts": dict(statuses),
        "representationStatusCounts": dict(sorted(representation_statuses.items())),
        "notesCanonicalSourceCounts": dict(sorted(note_sources.items())),
        "notesConversionWarningCounts": dict(sorted(note_warnings.items())),
        "notesConvertedFromHtmlCount": note_warnings["nominal-plain-contained-html"],
        "photoPresentCount": photo_present,
        "photoSourceFlagTruthyCount": photo_true,
        "photoSourceFlagFalseyCount": photo_false,
        "photoSemantic": "boolean-like-source-flag",
        "photoBinaryDecoded": False,
        "stream": metrics,
    }
    write_private_summary(output_dir / "contacts-summary.json", summary)
    field_audit = {
        "version": 1,
        "contactRows": sink.rows,
        "sourceTagOccurrences": dict(sorted(source_tags.items())),
        "nonemptySourceTagOccurrences": dict(sorted(nonempty_source_tags.items())),
        "photoSourceTag": "OPFContactCopyContactImage",
        "photoValueShapeCounts": dict(sorted(photo_shapes.items())),
        "photoSemanticConclusion": "boolean-like-source-flag",
        "photoPresentCount": photo_present,
        "photoSourceFlagTruthyCount": photo_true,
        "photoSourceFlagFalseyCount": photo_false,
        "organizationCandidateTagCoverage": {tag: nonempty_source_tags[tag] for tag in organization_tags},
        "titleCandidateTagCoverage": {tag: nonempty_source_tags[tag] for tag in title_tags},
        "additionalIdentityFieldCoverage": {
            "alias": sum(nonempty_source_tags[tag] for tag in alias_tags),
            "phone": sum(nonempty_source_tags[tag] for tag in phone_tags),
            "postalAddress": sum(nonempty_source_tags[tag] for tag in address_tags),
            "category": sum(nonempty_source_tags[tag] for tag in category_tags),
            "url": sum(nonempty_source_tags[tag] for tag in url_tags),
            "anniversary": sum(nonempty_source_tags[tag] for tag in anniversary_tags),
        },
        "photoBinaryDecoded": False,
        "photoBinaryPersisted": False,
    }
    write_private_summary(output_dir / "contact-field-coverage-audit.json", field_audit)
    return summary


def unfold_content_lines(data: bytes) -> list[bytes]:
    output: list[bytes] = []
    for line in data.replace(b"\r\n", b"\n").replace(b"\r", b"\n").split(b"\n"):
        if line.startswith((b" ", b"\t")) and output:
            output[-1] += line[1:]
        else:
            output.append(line)
    return output


def parse_property(line: bytes) -> tuple[str, dict[str, str], bytes] | None:
    if b":" not in line:
        return None
    left, value = line.split(b":", 1)
    components = left.split(b";")
    name = components[0].decode("ascii", "ignore").upper()
    parameters: dict[str, str] = {}
    for component in components[1:]:
        if b"=" in component:
            key, parameter_value = component.split(b"=", 1)
            parameters[key.decode("ascii", "ignore").upper()] = parameter_value.decode("utf-8", "replace").strip('"')
    return name, parameters, value


def split_grouped_property(name: str) -> tuple[str | None, str]:
    if "." not in name:
        return None, name.upper()
    group, base = name.split(".", 1)
    return group.lower(), base.upper()


def normalize_calendar_identity(
    raw_value: str,
    *,
    display_name: str = "",
    role: str = "",
    response_state: str = "",
    parameters: dict[str, str] | None = None,
) -> tuple[dict[str, object], list[str]]:
    raw = clean_text(raw_value)
    warnings: list[str] = []
    candidate = re.sub(r"(?i)^mailto:", "", raw).strip().strip("<>")
    bracketed = re.search(r"<([^<>]+@[^<>]+)>", raw)
    if bracketed:
        candidate = bracketed.group(1).strip()
    normalized_address = candidate.lower() if EMAIL_ADDRESS_RE.fullmatch(candidate) else None
    if raw and normalized_address is None:
        warnings.append("unparseable-calendar-identity")
    return {
        "rawValue": raw,
        "decodedDisplayName": clean_text(display_name),
        "normalizedEmailAddress": normalized_address,
        "role": clean_text(role),
        "responseState": clean_text(response_state),
        "sourceParameterEvidence": dict(sorted((parameters or {}).items())),
    }, warnings


def decode_property_value(value: bytes, parameters: dict[str, str]) -> str:
    if parameters.get("ENCODING", "").upper() == "QUOTED-PRINTABLE":
        value = quopri.decodestring(value)
    charset = parameters.get("CHARSET", "utf-8")
    try:
        decoded = value.decode(charset, "strict")
    except (LookupError, UnicodeError):
        decoded = value.decode("utf-8", "replace")
    return unicodedata.normalize("NFC", decoded.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";")).strip()


def extract_google_contacts(inventory_path: Path, output_dir: Path) -> dict[str, object]:
    sink = GzipNdjsonSink(output_dir / "contacts.ndjson.gz")
    statuses: Counter[str] = Counter()
    photo_present = malformed = skipped_binary = 0
    property_occurrences: Counter[str] = Counter()
    grouped_occurrences: Counter[str] = Counter()
    ungrouped_occurrences: Counter[str] = Counter()
    extracted_occurrences: Counter[str] = Counter()
    metadata_occurrences: Counter[str] = Counter()
    invalid_or_empty: Counter[str] = Counter()
    empty_values: Counter[str] = Counter()
    normalized_values: dict[str, Counter[str]] = {}
    relevant = {"EMAIL", "TEL", "ADR", "URL", "X-ABLABEL", "NICKNAME", "ORG", "TITLE", "BDAY", "ANNIVERSARY", "CATEGORIES", "NOTE", "PHOTO"}
    try:
        for archive_path, member_name, archive_ordinal in takeout_members(inventory_path, "contacts"):
            if PurePosixPath(member_name).suffix.lower() != ".vcf":
                skipped_binary += 1
                continue
            with zipfile.ZipFile(archive_path) as archive:
                lines = unfold_content_lines(archive.read(member_name))
            current: list[tuple[str | None, str, dict[str, str], bytes]] | None = None
            record_ordinal = 0
            for line in lines:
                parsed = parse_property(line)
                if parsed is None:
                    malformed += int(bool(line.strip()))
                    continue
                name, parameters, value = parsed
                group, base_name = split_grouped_property(name)
                if base_name == "BEGIN" and value.upper() == b"VCARD":
                    current = []
                    continue
                if base_name == "END" and value.upper() == b"VCARD" and current is not None:
                    record_ordinal += 1
                    by_name: dict[str, list[tuple[str | None, dict[str, str], bytes]]] = {}
                    labels: dict[str, str] = {}
                    for property_group, property_name, property_parameters, property_value in current:
                        by_name.setdefault(property_name, []).append((property_group, property_parameters, property_value))
                        if property_group and property_name == "X-ABLABEL":
                            labels[property_group] = decode_property_value(property_value, property_parameters)
                    def rows(key: str) -> list[tuple[str | None, dict[str, str], bytes]]:
                        return by_name.get(key, [])
                    def text_values(key: str) -> list[str]:
                        return [
                            value for _, params, raw in rows(key)
                            if (value := decode_property_value(raw, params))
                        ]
                    def record_extracted(key: str, value: str) -> None:
                        if value:
                            extracted_occurrences[key] += 1
                            normalized_values.setdefault(key, Counter())[value.casefold()] += 1
                        else:
                            invalid_or_empty[key] += 1
                            empty_values[key] += 1
                    emails = []
                    for property_group, params, raw in rows("EMAIL"):
                        address = re.sub(r"(?i)^mailto:", "", decode_property_value(raw, params)).strip()
                        record_extracted("EMAIL", address)
                        if address:
                            valid = EMAIL_ADDRESS_RE.fullmatch(address) is not None
                            invalid_or_empty["EMAIL"] += int(not valid)
                            emails.append({
                                "address": address,
                                "type": params.get("TYPE", ""),
                                "default": "PREF" in params.get("TYPE", "").upper() or params.get("PREF") == "1",
                                "group": property_group,
                                "label": labels.get(property_group or "", ""),
                                "validAddressShape": valid,
                                "sourceParameterEvidence": dict(sorted(params.items())),
                            })
                    phones = []
                    for property_group, params, raw in rows("TEL"):
                        value = decode_property_value(raw, params)
                        record_extracted("TEL", value)
                        if value:
                            phones.append({"value": value, "type": params.get("TYPE", ""), "group": property_group, "label": labels.get(property_group or "", ""), "sourceParameterEvidence": dict(sorted(params.items()))})
                    addresses = []
                    for property_group, params, raw in rows("ADR"):
                        value = decode_property_value(raw, params)
                        record_extracted("ADR", value)
                        if value:
                            addresses.append({"components": value.split(";"), "group": property_group, "label": labels.get(property_group or "", ""), "sourceParameterEvidence": dict(sorted(params.items()))})
                    urls = []
                    for property_group, params, raw in rows("URL"):
                        value = decode_property_value(raw, params)
                        record_extracted("URL", value)
                        if value:
                            urls.append({"value": value, "group": property_group, "label": labels.get(property_group or "", ""), "sourceParameterEvidence": dict(sorted(params.items()))})
                    for key in relevant - {"EMAIL", "TEL", "ADR", "URL", "PHOTO"}:
                        for _, params, raw in rows(key):
                            record_extracted(key, decode_property_value(raw, params))
                    structured = text_values("N")
                    photo = bool(rows("PHOTO"))
                    metadata_occurrences["PHOTO"] += len(rows("PHOTO"))
                    photo_present += int(photo)
                    notes = "\n".join(text_values("NOTE"))
                    sink.write({
                        "stableSourceIdentity": f"google-contact-{archive_ordinal:03d}-{record_ordinal:08d}",
                        "displayName": (text_values("FN") or [""])[0],
                        "structuredName": structured[0].split(";") if structured else [],
                        "nicknamesAndAliases": [value for value in text_values("NICKNAME") if value],
                        "emailAddresses": emails,
                        "phoneNumbers": phones,
                        "organization": (text_values("ORG") or [""])[0],
                        "title": (text_values("TITLE") or [""])[0],
                        "postalAddresses": addresses,
                        "birthdaysAndAnniversaries": [*text_values("BDAY"), *text_values("ANNIVERSARY")],
                        "groupsOrCategories": text_values("CATEGORIES"),
                        "notes": notes,
                        "urls": urls,
                        "groupLabels": [{"group": key, "label": value} for key, value in sorted(labels.items())],
                        "photo": {"present": photo, "declaredMetadata": [params for _, params, _ in rows("PHOTO")], "binaryDecoded": False, "binaryPersisted": False},
                        "parseStatus": "complete",
                        "sourceParseStatus": "complete",
                        "representationStatus": "readable" if notes else "legitimate-empty",
                        "representationWarnings": [],
                        "warnings": [],
                    })
                    statuses["complete"] += 1
                    current = None
                    continue
                if current is not None:
                    property_occurrences[base_name] += 1
                    (grouped_occurrences if group else ungrouped_occurrences)[base_name] += 1
                if current is not None and base_name != "PHOTO":
                    current.append((group, base_name, parameters, value))
                elif current is not None:
                    current.append((group, base_name, parameters, b""))
        metrics = sink.commit()
    except Exception:
        sink.abort()
        raise
    tracked = sorted(relevant)
    duplicate_counts = {
        key: sum(max(0, count - 1) for count in normalized_values.get(key, {}).values())
        for key in tracked
    }
    unresolved = {
        key: property_occurrences[key] - extracted_occurrences[key] - empty_values[key] - metadata_occurrences[key]
        for key in tracked
    }
    passed = all(value == 0 for value in unresolved.values())
    reconciliation_value = {
        "version": 2,
        "probeOccurrencesByBaseProperty": {key: property_occurrences[key] for key in tracked},
        "extractedNonemptyOccurrences": {key: extracted_occurrences[key] for key in tracked},
        "accountedMetadataOccurrences": {key: metadata_occurrences[key] for key in tracked},
        "duplicateOccurrences": duplicate_counts,
        "invalidOrEmptyValues": {key: invalid_or_empty[key] for key in tracked},
        "groupedOccurrences": {key: grouped_occurrences[key] for key in tracked},
        "ungroupedOccurrences": {key: ungrouped_occurrences[key] for key in tracked},
        "unresolvedFields": unresolved,
        "pass": passed,
    }
    if not passed:
        raise ValueError("Google Contacts property occurrences did not reconcile.")
    write_private_summary(output_dir / "google-contacts-property-reconciliation.json", reconciliation_value)
    summary = {
        "version": 3,
        "source": "google",
        "contactRows": sink.rows,
        "parseStatusCounts": dict(statuses),
        "sourceParseStatusCounts": dict(statuses),
        "representationStatusCounts": {
            "readable": sum(1 for row in iter_json(output_dir / "contacts.ndjson.gz") if row.get("notes")),
            "legitimate-empty": sum(1 for row in iter_json(output_dir / "contacts.ndjson.gz") if not row.get("notes")),
        },
        "malformedPhysicalLineCount": malformed,
        "photoPresentCount": photo_present,
        "photoMetadataOccurrenceCount": metadata_occurrences["PHOTO"],
        "nonVcardEntriesSkipped": skipped_binary,
        "photoBinaryDecoded": False,
        "propertyReconciliationPassed": passed,
        "stream": metrics,
    }
    write_private_summary(output_dir / "contacts-summary.json", summary)
    return summary


def extract_outlook_calendar(olm_path: Path, output_dir: Path) -> dict[str, object]:
    sink = GzipNdjsonSink(output_dir / "calendar-events.ndjson.gz")
    recurrence: Counter[str] = Counter()
    statuses: Counter[str] = Counter()
    warning_counts: Counter[str] = Counter()
    description_sources: Counter[str] = Counter()
    representation_statuses: Counter[str] = Counter()
    description_warnings: Counter[str] = Counter()
    try:
        with zipfile.ZipFile(olm_path) as archive:
            entries = sorted([item for item in archive.infolist() if PurePosixPath(item.filename).name == "Calendar.xml"], key=lambda item: item.filename)
            for source_ordinal, entry in enumerate(entries, 1):
                with archive.open(entry) as source:
                    data = source.read()
                if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
                    raise ValueError("Outlook Calendar XML contains a prohibited external-entity declaration.")
                root = ElementTree.fromstring(data)
                for record_ordinal, event in enumerate(root.findall(".//appointment"), 1):
                    attendees = []
                    for attendee in event.findall(".//appointmentAttendee"):
                        normalized, identity_warnings = normalize_calendar_identity(
                            clean_text(attendee.attrib.get("OPFCalendarAttendeeAddress")),
                            display_name=clean_text(attendee.attrib.get("OPFCalendarAttendeeName")),
                            response_state=clean_text(attendee.attrib.get("OPFCalendarAttendeeStatus")),
                            role=clean_text(attendee.attrib.get("OPFCalendarAttendeeType")),
                            parameters={key: clean_text(value) for key, value in attendee.attrib.items()},
                        )
                        attendees.append(normalized)
                        warning_counts.update(identity_warnings)
                    recurrence_fields = {tag: xml_text(event, tag) for tag in [
                        "OPFRecurrencePattern", "OPFRecurrencePatternType", "OPFRecurrencePatternInterval",
                        "OPFRecurrenceCopyStartDate", "OPFRecurrenceCopyEndDate", "OPFRecurrenceGetOccurenceCount",
                    ]}
                    has_recurrence = any(recurrence_fields.values())
                    recurrence["recurring" if has_recurrence else "non-recurring"] += 1
                    description_record, description_distribution = canonical_record(
                        xml_text(event, "OPFCalendarEventCopyDescriptionPlain"),
                        xml_text(event, "OPFCalendarEventCopyDescription"),
                        classify_nominal_plain=True,
                    )
                    description_sources.update(description_distribution)
                    description_warnings.update(description_record["conversionWarnings"])
                    description_representation_status = representation_status(description_record)
                    representation_statuses[description_representation_status] += 1
                    organizer, organizer_warnings = normalize_calendar_identity(
                        xml_text(event, "OPFCalendarEventCopyOrganizer"),
                    )
                    warning_counts.update(organizer_warnings)
                    sink.write({
                        "stableSourceIdentity": f"outlook-event-{source_ordinal:03d}-{record_ordinal:08d}",
                        "eventUid": xml_text(event, "OPFCalendarEventCopyUUID"),
                        "title": xml_text(event, "OPFCalendarEventCopySummary"),
                        "start": xml_text(event, "OPFCalendarEventCopyStartTime"),
                        "end": xml_text(event, "OPFCalendarEventCopyEndTime"),
                        "timezoneEvidence": {"start": xml_text(event, "OPFCalendarEventCopyStartTimeZone"), "end": xml_text(event, "OPFCalendarEventCopyEndTimeZone")},
                        "allDay": xml_text(event, "OPFCalendarEventGetIsAllDayEvent") in {"1", "true", "TRUE"},
                        "location": xml_text(event, "OPFCalendarEventCopyLocation"),
                        "description": description_record["canonicalText"],
                        "descriptionRepresentation": description_record["alternateRepresentations"],
                        "descriptionCanonicalSource": description_record["canonicalTextSource"],
                        "descriptionConversionWarnings": description_record["conversionWarnings"],
                        "descriptionRepresentationAudit": description_record["representationAudit"],
                        "organizer": organizer,
                        "attendees": attendees,
                        "responseState": xml_text(event, "OPFCalendarEventGetAcceptStatus"),
                        "recurrenceRule": recurrence_fields,
                        "recurrenceId": "",
                        "exceptionOrCancellationStatus": "",
                        "categories": [],
                        "urls": [],
                        "parseStatus": "complete",
                        "sourceParseStatus": "complete",
                        "representationStatus": description_representation_status,
                        "representationWarnings": description_record["conversionWarnings"],
                        "warnings": [],
                        "recurrenceExpanded": False,
                    })
                    statuses["complete"] += 1
        metrics = sink.commit()
    except Exception:
        sink.abort()
        raise
    summary = {
        "version": 3,
        "source": "outlook",
        "calendarEventRows": sink.rows,
        "parseStatusCounts": dict(sorted(statuses.items())),
        "sourceParseStatusCounts": dict(sorted(statuses.items())),
        "representationStatusCounts": dict(sorted(representation_statuses.items())),
        "recurrenceCounts": dict(sorted(recurrence.items())),
        "warningCounts": dict(sorted(warning_counts.items())),
        "descriptionCanonicalSourceCounts": dict(sorted(description_sources.items())),
        "descriptionConversionWarningCounts": dict(sorted(description_warnings.items())),
        "descriptionsConvertedFromHtmlCount": description_warnings["nominal-plain-contained-html"],
        "recurrenceExpanded": False,
        "stream": metrics,
    }
    write_private_summary(output_dir / "calendar-summary.json", summary)
    return summary


def prepare_ical_lines(
    data: bytes,
    *,
    archive_ordinal: int,
) -> tuple[list[bytes], list[dict[str, object]], dict[int, list[int]]]:
    physical_lines = data.replace(b"\r\n", b"\n").replace(b"\r", b"\n").split(b"\n")
    logical: list[bytes] = []
    anomalies: list[dict[str, object]] = []
    affected: dict[int, list[int]] = {}
    component_stack: list[str] = []
    event_ordinal = 0
    active_event: int | None = None
    for physical_ordinal, line in enumerate(physical_lines, 1):
        if line.startswith((b" ", b"\t")) and logical:
            logical[-1] += line[1:]
            continue
        parsed = parse_property(line)
        if parsed is None and line.strip():
            previous = parse_property(logical[-1]) if logical else None
            previous_base = split_grouped_property(previous[0])[1] if previous else ""
            if active_event is not None and previous_base == "UID":
                category = "nonstandard-uid-continuation"
                logical[-1] += line
            elif active_event is None:
                category = (
                    "vtimezone-content" if "VTIMEZONE" in component_stack
                    else "valarm-content" if "VALARM" in component_stack
                    else "content-outside-vevent"
                )
                logical.append(line)
            else:
                raise ValueError("An event-affecting Google Calendar physical line could not be safely classified.")
            anomaly_ordinal = len(anomalies) + 1
            anomalies.append({
                "archiveOrdinal": archive_ordinal,
                "physicalLineOrdinal": physical_ordinal,
                "anomalyOrdinal": anomaly_ordinal,
                "category": category,
                "eventOrdinal": active_event,
                "rawLineSha256": hashlib.sha256(line).hexdigest(),
            })
            if active_event is not None:
                affected.setdefault(active_event, []).append(anomaly_ordinal)
            continue
        logical.append(line)
        if parsed is None:
            continue
        name, _, value = parsed
        base_name = split_grouped_property(name)[1]
        component = value.decode("ascii", "ignore").upper()
        if base_name == "BEGIN":
            component_stack.append(component)
            if component == "VEVENT":
                event_ordinal += 1
                active_event = event_ordinal
        elif base_name == "END":
            if component == "VEVENT":
                active_event = None
            if component_stack and component_stack[-1] == component:
                component_stack.pop()
    return logical, anomalies, affected


def extract_google_calendar(inventory_path: Path, output_dir: Path) -> dict[str, object]:
    sink = GzipNdjsonSink(output_dir / "calendar-events.ndjson.gz")
    statuses: Counter[str] = Counter()
    recurrence: Counter[str] = Counter()
    representation_statuses: Counter[str] = Counter()
    description_sources: Counter[str] = Counter()
    description_warnings: Counter[str] = Counter()
    anomalies_all: list[dict[str, object]] = []
    affected_events = 0
    try:
        for archive_path, member_name, archive_ordinal in takeout_members(inventory_path, "calendar"):
            if PurePosixPath(member_name).suffix.lower() != ".ics":
                continue
            with zipfile.ZipFile(archive_path) as archive:
                lines, anomalies, affected = prepare_ical_lines(
                    archive.read(member_name),
                    archive_ordinal=archive_ordinal,
                )
            anomalies_all.extend(anomalies)
            affected_events += len(affected)
            current: list[tuple[str, dict[str, str], bytes]] | None = None
            record_ordinal = 0
            for line in lines:
                parsed = parse_property(line)
                if parsed is None:
                    continue
                name, parameters, value = parsed
                if name == "BEGIN" and value.upper() == b"VEVENT":
                    current = []
                    continue
                if name == "END" and value.upper() == b"VEVENT" and current is not None:
                    record_ordinal += 1
                    by_name: dict[str, list[tuple[dict[str, str], bytes]]] = {}
                    for property_name, property_parameters, property_value in current:
                        by_name.setdefault(property_name, []).append((property_parameters, property_value))
                    values = lambda key: [decode_property_value(raw, params) for params, raw in by_name.get(key, [])]
                    first = lambda key: (values(key) or [""])[0]
                    attendees = []
                    identity_warnings: list[str] = []
                    for params, raw in by_name.get("ATTENDEE", []):
                        normalized, row_identity_warnings = normalize_calendar_identity(
                            decode_property_value(raw, params),
                            display_name=params.get("CN", ""),
                            response_state=params.get("PARTSTAT", ""),
                            role=params.get("ROLE", ""),
                            parameters=params,
                        )
                        attendees.append(normalized)
                        identity_warnings.extend(row_identity_warnings)
                    organizer_params, organizer_raw = (by_name.get("ORGANIZER") or [({}, b"")])[0]
                    organizer, organizer_warnings = normalize_calendar_identity(
                        decode_property_value(organizer_raw, organizer_params),
                        display_name=organizer_params.get("CN", ""),
                        parameters=organizer_params,
                    )
                    identity_warnings.extend(organizer_warnings)
                    rules = values("RRULE")
                    recurrence["recurring" if rules else "non-recurring"] += 1
                    anomaly_ordinals = affected.get(record_ordinal, [])
                    warnings = [
                        *(["classified-nonstandard-uid-continuation"] if anomaly_ordinals else []),
                        *identity_warnings,
                    ]
                    status = "partial" if warnings else "complete"
                    statuses[status] += 1
                    description_record, description_distribution = canonical_record(
                        first("DESCRIPTION"),
                        "",
                        classify_nominal_plain=True,
                    )
                    description_sources.update(description_distribution)
                    description_warnings.update(description_record["conversionWarnings"])
                    description = str(description_record["canonicalText"])
                    description_representation_status = representation_status(description_record)
                    representation_statuses[description_representation_status] += 1
                    sink.write({
                        "stableSourceIdentity": f"google-event-{archive_ordinal:03d}-{record_ordinal:08d}",
                        "eventUid": first("UID"),
                        "title": first("SUMMARY"),
                        "start": first("DTSTART"),
                        "end": first("DTEND"),
                        "timezoneEvidence": {"start": (by_name.get("DTSTART") or [({}, b"")])[0][0].get("TZID", ""), "end": (by_name.get("DTEND") or [({}, b"")])[0][0].get("TZID", "")},
                        "allDay": (by_name.get("DTSTART") or [({}, b"")])[0][0].get("VALUE", "").upper() == "DATE",
                        "location": first("LOCATION"),
                        "description": description,
                        "descriptionRepresentation": description_record["alternateRepresentations"],
                        "descriptionCanonicalSource": description_record["canonicalTextSource"],
                        "descriptionConversionWarnings": description_record["conversionWarnings"],
                        "descriptionRepresentationAudit": description_record["representationAudit"],
                        "organizer": organizer,
                        "attendees": attendees,
                        "responseState": first("STATUS"),
                        "recurrenceRule": rules,
                        "recurrenceDates": values("RDATE"),
                        "exceptionDates": values("EXDATE"),
                        "recurrenceId": first("RECURRENCE-ID"),
                        "exceptionOrCancellationStatus": first("STATUS"),
                        "categories": values("CATEGORIES"),
                        "urls": values("URL"),
                        "parseStatus": status,
                        "sourceParseStatus": status,
                        "representationStatus": description_representation_status,
                        "representationWarnings": description_record["conversionWarnings"],
                        "warnings": warnings,
                        "sourceAnomalyOrdinals": anomaly_ordinals,
                        "recurrenceExpanded": False,
                    })
                    current = None
                    continue
                if current is not None:
                    current.append((name, parameters, value))
        metrics = sink.commit()
    except Exception:
        sink.abort()
        raise
    categories = Counter(str(row["category"]) for row in anomalies_all)
    event_affecting = sum(int(row["eventOrdinal"] is not None) for row in anomalies_all)
    audit = {
        "version": 3,
        "originalProbeAnomalyCount": len(anomalies_all),
        "classifiedAnomalyCount": sum(categories.values()),
        "categoryCounts": dict(sorted(categories.items())),
        "eventAffectingLineCount": event_affecting,
        "affectedEventCount": affected_events,
        "unknownEventAffectingLineCount": 0,
        "anomalies": anomalies_all,
        "passed": len(anomalies_all) == sum(categories.values()),
    }
    if not audit["passed"]:
        raise ValueError("Google Calendar physical-line anomaly accounting failed.")
    write_private_summary(output_dir / "google-calendar-line-audit.json", audit)
    summary = {
        "version": 2,
        "source": "google",
        "calendarEventRows": sink.rows,
        "parseStatusCounts": dict(sorted(statuses.items())),
        "sourceParseStatusCounts": dict(sorted(statuses.items())),
        "representationStatusCounts": dict(sorted(representation_statuses.items())),
        "descriptionCanonicalSourceCounts": dict(sorted(description_sources.items())),
        "descriptionConversionWarningCounts": dict(sorted(description_warnings.items())),
        "recurrenceCounts": dict(sorted(recurrence.items())),
        "malformedPhysicalLineCount": len(anomalies_all),
        "classifiedPhysicalLineAnomalyCount": sum(categories.values()),
        "eventAffectingPhysicalLineCount": event_affecting,
        "affectedEventCount": affected_events,
        "recurrenceExpanded": False,
        "stream": metrics,
    }
    write_private_summary(output_dir / "calendar-summary.json", summary)
    return summary


def iter_json(path: Path) -> Iterable[dict[str, object]]:
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as source:
        for line in source:
            if line.strip():
                yield json.loads(line)


def validate_segmentation(root: Path, output_path: Path) -> dict[str, object]:
    before: dict[str, object] = {}
    if output_path.exists():
        prior = json.loads(output_path.read_text(encoding="utf-8"))
        if prior.get("version") == 1:
            before = {
                "messageRowsValidated": prior.get("messageRowsValidated", 0),
                "spanCount": prior.get("spanCount", 0),
                "documentedOverlapCount": prior.get("documentedOverlapCount", 0),
                "invalidSpanCount": prior.get("invalidSpanCount", 0),
            }
        elif prior.get("version") == 2 and isinstance(prior.get("before"), dict):
            before = prior["before"]
    rows = spans = overlaps = failures = 0
    source_counts: Counter[str] = Counter()
    kind_counts: Counter[str] = Counter()
    for source_name in ("outlook", "gmail"):
        for row in iter_json(root / source_name / "message-content.ndjson.gz"):
            rows += 1
            source_counts[source_name] += 1
            text = str(row.get("canonicalText", ""))
            segmentation = row.get("segmentation", {})
            row_spans = segmentation.get("spans", []) if isinstance(segmentation, dict) else []
            for span in row_spans:
                spans += 1
                kind_counts[str(span.get("kind", "unknown"))] += 1
                start = span.get("start")
                end = span.get("end")
                if not isinstance(start, int) or not isinstance(end, int) or not 0 <= start <= end <= len(text) or not span.get("reasonCode") or not isinstance(span.get("confidence"), (int, float)):
                    failures += 1
            ordered = sorted(row_spans, key=lambda item: (item.get("start", 0), item.get("end", 0)))
            overlaps += sum(int(left.get("end", 0) > right.get("start", 0)) for left, right in zip(ordered, ordered[1:]))
    result = {
        "version": 2,
        "messageRowsValidated": rows,
        "sourceRowCounts": dict(source_counts),
        "spanCount": spans,
        "documentedOverlapCount": overlaps,
        "invalidSpanCount": failures,
        "spanKindCounts": dict(sorted(kind_counts.items())),
        "before": before,
        "allSpansValid": failures == 0,
        "overlapPolicyRequired": True,
    }
    if failures:
        raise ValueError("Canonical-text segmentation validation failed.")
    private_json(output_path, result)
    return result


def normalized_message_id(value: object) -> str:
    return str(value or "").strip().strip("<>").lower()


def normalized_subject(value: object) -> str:
    text = re.sub(r"(?i)^\s*(?:(?:re|fw|fwd)\s*:\s*)+", "", str(value or ""))
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", text)).strip().lower()


def participant_key(row: dict[str, object]) -> str:
    values: set[str] = set()
    sender = row.get("sender")
    if isinstance(sender, dict) and sender.get("normalizedAddress"):
        values.add(str(sender["normalizedAddress"]))
    for field in ("to", "cc"):
        for mailbox in row.get(field, []) if isinstance(row.get(field), list) else []:
            if isinstance(mailbox, dict) and mailbox.get("normalizedAddress"):
                values.add(str(mailbox["normalizedAddress"]))
    return "|".join(sorted(values))


def participant_set(row: dict[str, object]) -> set[str]:
    return set(filter(None, participant_key(row).split("|")))


def recorded_timestamp(row: dict[str, object]) -> float | None:
    recorded = row.get("recordedAt")
    if not isinstance(recorded, dict):
        return None
    raw = recorded.get("raw")
    if isinstance(raw, str) and raw:
        try:
            parsed = parsedate_to_datetime(raw)
            if parsed.tzinfo is None:
                parsed = parsed.replace(tzinfo=timezone.utc)
            return parsed.timestamp()
        except (TypeError, ValueError, OverflowError):
            pass
    value = recorded.get("value")
    if isinstance(value, str) and value:
        try:
            return datetime.fromisoformat(value).replace(tzinfo=timezone.utc).timestamp()
        except (TypeError, ValueError, OverflowError):
            pass
    try:
        parsed = datetime(
            int(recorded["year"]), int(recorded["month"]), int(recorded["day"]),
            int(recorded.get("hour", 0)), int(recorded.get("minute", 0)), int(recorded.get("second", 0)),
            tzinfo=timezone.utc,
        )
        return parsed.timestamp()
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def build_thread_evidence(root: Path, output_path: Path) -> dict[str, object]:
    prior_summary_path = root / "thread-header-evidence-summary.json"
    prior_counts: dict[str, int] = {}
    if prior_summary_path.exists():
        prior = json.loads(prior_summary_path.read_text(encoding="utf-8"))
        if prior.get("version") == 1:
            prior_counts = {
                str(key): int(value)
                for key, value in prior.get("evidenceTypeCounts", {}).items()
            }
        elif (root / "thread-evidence-before-after.json").exists():
            historical = json.loads((root / "thread-evidence-before-after.json").read_text(encoding="utf-8"))
            prior_counts = {
                str(key): int(value)
                for key, value in historical.get("beforeEvidenceTypeCounts", {}).items()
            }
    sink = GzipNdjsonSink(output_path)
    indices: dict[str, list[dict[str, object]]] = {}
    subjects: dict[str, str] = {}
    for source_name in ("outlook", "gmail"):
        indices[source_name] = list(iter_json(root / source_name / "message-index.ndjson"))
        for content in iter_json(root / source_name / "message-content.ndjson.gz"):
            subjects[str(content["contentRecordId"])] = normalized_subject(content.get("normalizedSubject"))
    counts: Counter[str] = Counter()
    message_ids: dict[str, dict[str, list[str]]] = {}
    for source_name, rows in indices.items():
        lookup: dict[str, list[str]] = {}
        for row in rows:
            message_id = normalized_message_id(row.get("messageId"))
            if message_id:
                lookup.setdefault(message_id, []).append(str(row["stableSourceIdentity"]))
        message_ids[source_name] = lookup
        previous_subject: dict[str, tuple[str, set[str], float | None]] = {}
        previous_participants: dict[str, tuple[str, float]] = {}
        for row in rows:
            identity = str(row["stableSourceIdentity"])
            exact_targets: set[str] = set()
            for header_value in [row.get("inReplyTo"), *(row.get("references") or [])]:
                normalized = normalized_message_id(header_value)
                exact_targets.update(lookup.get(normalized, []))
            for target in sorted(exact_targets):
                if target != identity:
                    sink.write({"source": source_name, "from": identity, "to": target, "evidenceType": "exact-thread-header", "strength": "exact", "canonicalConversationAsserted": False})
                    counts["exact-thread-header"] += 1
            subject = subjects.get(identity, "")
            participants = participant_set(row)
            timestamp = recorded_timestamp(row)
            nontrivial_subject = len(re.sub(r"[^a-z0-9]+", "", subject)) >= 4
            if nontrivial_subject and not exact_targets and subject in previous_subject:
                prior_identity, prior_participants, prior_timestamp = previous_subject[subject]
                overlap = participants & prior_participants
                within_threshold = timestamp is not None and prior_timestamp is not None and abs(timestamp - prior_timestamp) <= 30 * 86400
                if overlap and within_threshold:
                    sink.write({"source": source_name, "from": identity, "to": prior_identity, "evidenceType": "normalized-subject-participant-time", "strength": "secondary", "maximumTimeDistanceDays": 30, "canonicalConversationAsserted": False})
                    counts["normalized-subject-participant-time"] += 1
            if nontrivial_subject:
                previous_subject[subject] = (identity, participants, timestamp)
            weak_key = "|".join(sorted(participants))
            if weak_key and timestamp is not None and not exact_targets and weak_key in previous_participants:
                prior_identity, prior_timestamp = previous_participants[weak_key]
                if abs(timestamp - prior_timestamp) <= 7 * 86400:
                    sink.write({"source": source_name, "from": identity, "to": prior_identity, "evidenceType": "participants-actual-time-proximity", "strength": "weak-candidate", "maximumTimeDistanceDays": 7, "canonicalConversationAsserted": False})
                    counts["participants-actual-time-proximity"] += 1
            if weak_key and timestamp is not None:
                previous_participants[weak_key] = (identity, timestamp)
    for message_id in sorted(set(message_ids["outlook"]) & set(message_ids["gmail"])):
        for outlook_id in message_ids["outlook"][message_id]:
            for gmail_id in message_ids["gmail"][message_id]:
                sink.write({"source": "cross-source", "from": outlook_id, "to": gmail_id, "evidenceType": "exact-normalized-message-id", "strength": "exact", "canonicalConversationAsserted": False})
                counts["exact-normalized-message-id"] += 1
    metrics = sink.commit()
    summary = {
        "version": 2,
        "edgeRows": sink.rows,
        "evidenceTypeCounts": dict(sorted(counts.items())),
        "crossSourceRule": "exact normalized Message-ID only",
        "secondarySubjectRule": "nontrivial normalized subject plus participant overlap within 30 actual days and no exact-header target",
        "participantTimeRule": "same normalized participant set within 7 actual days and no exact-header target",
        "bodySimilarityUsed": False,
        "canonicalConversationsConstructed": False,
        "stream": metrics,
    }
    private_json(root / "thread-header-evidence-summary.json", summary)
    private_json(root / "thread-evidence-before-after.json", {
        "version": 2,
        "beforeEvidenceTypeCounts": dict(sorted(prior_counts.items())),
        "beforeEdgeRows": sum(prior_counts.values()),
        "afterEvidenceTypeCounts": dict(sorted(counts.items())),
        "afterEdgeRows": sink.rows,
    })
    return summary


EMAIL_EVIDENCE_RE = re.compile(r"(?i)(?<![A-Z0-9._%+-])([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})(?![A-Z0-9._%+-])")
PHONE_EVIDENCE_RE = re.compile(r"(?<!\d)(?:\+?\d[\d .()/-]{6,}\d)(?!\d)")


def build_identity_evidence(
    root: Path,
    evidence_path: Path,
    self_review_path: Path,
    preflight_path: Path,
    authoritative_identity_path: Path,
) -> dict[str, object]:
    before_evidence: dict[str, object] = {}
    before_after_path = root / "identity-evidence-before-after.json"
    if before_after_path.exists():
        historical = json.loads(before_after_path.read_text(encoding="utf-8"))
        before_evidence = {
            "evidenceRows": historical.get("beforeEvidenceRows", 0),
            "evidenceTypeCounts": historical.get("beforeEvidenceTypeCounts", {}),
            "selfIdentityCandidateCount": historical.get("beforeSelfIdentityCandidateCount", 0),
        }
    else:
        packet_pointer = root / "deep-extraction-quality-packet.json"
        if packet_pointer.exists():
            pointer = json.loads(packet_pointer.read_text(encoding="utf-8"))
            packet_path = Path(str(pointer.get("packetPath", "")))
            if packet_path.is_file():
                with zipfile.ZipFile(packet_path) as packet:
                    archived = json.loads(packet.read("person-resolution-preflight.json").decode("utf-8"))
                if archived.get("version") == 1:
                    before_evidence = {
                        "evidenceRows": archived.get("evidenceRows", 0),
                        "evidenceTypeCounts": archived.get("evidenceTypeCounts", {}),
                        "selfIdentityCandidateCount": archived.get("selfIdentityCandidateCount", 0),
                    }
    sink = GzipNdjsonSink(evidence_path)
    types: Counter[str] = Counter()
    address_observations: dict[str, Counter[str]] = {}
    self_scores: Counter[str] = Counter()
    authoritative_config = json.loads(authoritative_identity_path.read_text(encoding="utf-8"))
    authoritative_addresses = {
        clean_text(str(address)).lower()
        for identity in authoritative_config.get("identities", [])
        if isinstance(identity, dict)
        for address in [*identity.get("addresses", []), *identity.get("aliases", [])]
        if clean_text(str(address))
    }
    index_by_identity: dict[tuple[str, str], dict[str, object]] = {}
    signature_rows: list[dict[str, object]] = []
    signature_distributions: dict[str, Counter[str]] = {
        "detectorReason": Counter(),
        "confidenceBucket": Counter(),
        "characterLengthBucket": Counter(),
        "addressesPerSignature": Counter(),
        "phonesPerSignature": Counter(),
    }
    repeated_address_senders: dict[str, set[str]] = {}
    repeated_phone_senders: dict[str, set[str]] = {}
    for source_name in ("outlook", "gmail"):
        for row in iter_json(root / source_name / "message-index.ndjson"):
            index_by_identity[(source_name, str(row["stableSourceIdentity"]))] = row
            recorded = row.get("recordedAt") if isinstance(row.get("recordedAt"), dict) else {}
            for role, mailboxes in [
                ("sender", [row.get("sender")] if isinstance(row.get("sender"), dict) else []),
                ("recipient", [*row.get("to", []), *row.get("cc", []), *row.get("bcc", [])]),
            ]:
                for mailbox in mailboxes:
                    if not isinstance(mailbox, dict):
                        continue
                    address = clean_text(str(mailbox.get("normalizedAddress") or mailbox.get("address") or "")).lower()
                    if not address:
                        continue
                    counter = address_observations.setdefault(address, Counter())
                    counter[f"{source_name}-{role}"] += 1
                    if role == "sender" and row.get("direction") in {"sent", "self"}:
                        self_scores[address] += 1
                    sink.write({"evidenceType": "exact-envelope-address", "source": source_name, "sourceMessageIdentity": row["stableSourceIdentity"], "role": role, "address": address, "displayName": clean_text(str(mailbox.get("name") or "")), "observedYear": recorded.get("year"), "personMergeAsserted": False, "ownershipAsserted": False})
                    types["exact-envelope-address"] += 1
        for content in iter_json(root / source_name / "message-content.ndjson.gz"):
            text = str(content.get("canonicalText", ""))
            spans = content.get("segmentation", {}).get("spans", [])
            for span in spans:
                if span.get("kind") != "signature" or float(span.get("confidence", 0)) < SIGNATURE_IDENTITY_CONFIDENCE:
                    continue
                signature_start = int(span["start"])
                footer_starts = [
                    int(candidate["start"]) for candidate in spans
                    if candidate.get("kind") == "automated-footer" and int(candidate["start"]) > signature_start
                ]
                signature_end = min(footer_starts, default=int(span["end"]))
                signature = text[signature_start:signature_end]
                signature_addresses = sorted(set(match.group(1).lower() for match in EMAIL_EVIDENCE_RE.finditer(signature)))
                signature_phones = sorted(set(
                    match.group(0).strip() for match in PHONE_EVIDENCE_RE.finditer(signature)
                    if len(re.sub(r"\D", "", match.group(0))) >= 10 or match.group(0).strip().startswith("+")
                ))
                message_index = index_by_identity.get((source_name, str(content["contentRecordId"])), {})
                sender = message_index.get("sender")
                sender_address = clean_text(str(
                    sender.get("normalizedAddress") or sender.get("address") or ""
                )).lower() if isinstance(sender, dict) else ""
                markers = sorted(
                    marker for marker in ("service", "legal", "unsubscribe", "fax", "relay", "generic-contact")
                    if (
                        marker == "generic-contact"
                        and any(address.split("@", 1)[0] in {"info", "contact", "support", "help", "office"} for address in signature_addresses)
                    ) or marker in signature.casefold()
                )
                confidence = float(span["confidence"])
                confidence_bucket = "0.95-1.00" if confidence >= 0.95 else "0.90-0.949" if confidence >= 0.9 else "0.85-0.899"
                signature_distributions["detectorReason"][str(span["reasonCode"])] += 1
                signature_distributions["confidenceBucket"][confidence_bucket] += 1
                signature_distributions["characterLengthBucket"][length_bucket(len(signature))] += 1
                signature_distributions["addressesPerSignature"][str(len(signature_addresses))] += 1
                signature_distributions["phonesPerSignature"][str(len(signature_phones))] += 1
                for address in signature_addresses:
                    repeated_address_senders.setdefault(address, set()).add(sender_address or "[missing-envelope-sender]")
                for phone in signature_phones:
                    repeated_phone_senders.setdefault(phone, set()).add(sender_address or "[missing-envelope-sender]")
                signature_rows.append({
                    "opaqueSourceIdentity": str(content["contentRecordId"]),
                    "source": source_name,
                    "detectorReason": span["reasonCode"],
                    "confidence": confidence,
                    "characterLength": len(signature),
                    "addresses": signature_addresses,
                    "phones": signature_phones,
                    "senderEnvelopeAddress": sender_address or None,
                    "senderEnvelopeMatchesSignatureAddress": bool(sender_address and sender_address in signature_addresses),
                    "signatureAddressDiffersFromSenderAddress": bool(sender_address and signature_addresses and sender_address not in signature_addresses),
                    "multipleDistinctAddresses": len(signature_addresses) > 1,
                    "multipleDistinctPhones": len(signature_phones) > 1,
                    "footerAdjacent": bool(footer_starts and min(footer_starts) == signature_end),
                    "reviewMarkers": markers,
                    "signatureExcerpt": signature[:500],
                    "excerptTruncated": len(signature) > 500,
                })
                for address in signature_addresses:
                    sink.write({"evidenceType": "signature-address", "source": source_name, "sourceMessageIdentity": content["contentRecordId"], "address": address, "evidenceConfidence": span["confidence"], "segmentationReason": span["reasonCode"], "personMergeAsserted": False, "ownershipAsserted": False})
                    types["signature-address"] += 1
                for phone in signature_phones:
                    sink.write({"evidenceType": "signature-phone", "source": source_name, "sourceMessageIdentity": content["contentRecordId"], "phone": phone, "evidenceConfidence": span["confidence"], "segmentationReason": span["reasonCode"], "personMergeAsserted": False, "ownershipAsserted": False})
                    types["signature-phone"] += 1
    for source_name in ("outlook", "gmail"):
        for contact in iter_json(root / source_name / "contacts.ndjson.gz"):
            addresses = sorted({clean_text(str(row.get("address") or "")).lower() for row in contact.get("emailAddresses", []) if isinstance(row, dict) and row.get("address")})
            if addresses:
                sink.write({"evidenceType": "contact-address-co-membership", "source": source_name, "sourceContactIdentity": contact["stableSourceIdentity"], "addresses": addresses, "displayName": contact.get("displayName", ""), "personMergeAsserted": False})
                types["contact-address-co-membership"] += 1
        for event in iter_json(root / source_name / "calendar-events.ndjson.gz"):
            organizer = event.get("organizer")
            organizer_address = clean_text(str(organizer.get("normalizedEmailAddress") or "")) if isinstance(organizer, dict) else ""
            if organizer_address:
                sink.write({"evidenceType": "calendar-organizer", "source": source_name, "sourceEventIdentity": event["stableSourceIdentity"], "address": organizer_address, "rawValuePreservedPrivately": True, "personMergeAsserted": False, "ownershipAsserted": False})
                types["calendar-organizer"] += 1
            for attendee in event.get("attendees", []):
                if isinstance(attendee, dict):
                    value = clean_text(str(attendee.get("normalizedEmailAddress") or ""))
                    if value:
                        sink.write({"evidenceType": "calendar-attendee", "source": source_name, "sourceEventIdentity": event["stableSourceIdentity"], "address": value, "rawValuePreservedPrivately": True, "personMergeAsserted": False, "ownershipAsserted": False})
                        types["calendar-attendee"] += 1
    metrics = sink.commit()
    repeated_addresses = {
        value for value, senders in repeated_address_senders.items() if len(senders) >= 3
    }
    repeated_phones = {
        value for value, senders in repeated_phone_senders.items() if len(senders) >= 3
    }
    for row in signature_rows:
        row["addressRepeatedAcrossDistinctSenderEnvelopes"] = any(
            address in repeated_addresses for address in row["addresses"]
        )
        row["phoneRepeatedAcrossDistinctSenderEnvelopes"] = any(
            phone in repeated_phones for phone in row["phones"]
        )
    signature_samples: list[dict[str, object]] = []
    signature_coverage: list[dict[str, object]] = []
    signature_predicates: list[tuple[str, object]] = [
        *[
            (f"detector-reason:{reason}", lambda row, expected=reason: row.get("detectorReason") == expected)
            for reason in sorted(signature_distributions["detectorReason"])
        ],
        *[
            (f"confidence-bucket:{bucket}", lambda row, expected=bucket: (
                ("0.95-1.00" if float(row.get("confidence", 0)) >= 0.95 else "0.90-0.949" if float(row.get("confidence", 0)) >= 0.9 else "0.85-0.899")
                == expected
            ))
            for bucket in sorted(signature_distributions["confidenceBucket"])
        ],
        ("sender-envelope-matches-signature-address", lambda row: row.get("senderEnvelopeMatchesSignatureAddress")),
        ("signature-address-differs-from-sender", lambda row: row.get("signatureAddressDiffersFromSenderAddress")),
        ("multiple-distinct-addresses", lambda row: row.get("multipleDistinctAddresses")),
        ("multiple-distinct-phones", lambda row: row.get("multipleDistinctPhones")),
        ("footer-adjacency", lambda row: row.get("footerAdjacent")),
        ("service-legal-unsubscribe-fax-relay-or-generic-marker", lambda row: bool(row.get("reviewMarkers"))),
        ("address-repeated-across-distinct-sender-envelopes", lambda row: row.get("addressRepeatedAcrossDistinctSenderEnvelopes")),
        ("phone-repeated-across-distinct-sender-envelopes", lambda row: row.get("phoneRepeatedAcrossDistinctSenderEnvelopes")),
    ]
    for reason, predicate in signature_predicates:
        select_review_class(
            source="cross-source", section="signature-evidence", class_name=reason,
            rows=signature_rows, predicate=predicate, selected=signature_samples,
            identity_key="opaqueSourceIdentity", section_cap=80, coverage=signature_coverage,
            per_class_cap=5,
        )
    longest_lengths = sorted(
        {int(row["characterLength"]) for row in signature_rows},
        reverse=True,
    )[:10]
    select_review_class(
        source="cross-source", section="signature-evidence", class_name="longest-candidate-signatures",
        rows=signature_rows, predicate=lambda row: int(row.get("characterLength", 0)) in longest_lengths,
        selected=signature_samples, identity_key="opaqueSourceIdentity", section_cap=80,
        coverage=signature_coverage, per_class_cap=10,
    )
    signature_review = {
        "version": 1,
        "signatureCandidateCount": len(signature_rows),
        "signatureIdentityConfidenceThreshold": SIGNATURE_IDENTITY_CONFIDENCE,
        "distributions": {
            key: dict(sorted(value.items()))
            for key, value in signature_distributions.items()
        },
        "reviewSignalCounts": {
            "senderEnvelopeMatchesSignatureAddress": sum(int(bool(row["senderEnvelopeMatchesSignatureAddress"])) for row in signature_rows),
            "signatureAddressDiffersFromSenderAddress": sum(int(bool(row["signatureAddressDiffersFromSenderAddress"])) for row in signature_rows),
            "multipleDistinctAddresses": sum(int(bool(row["multipleDistinctAddresses"])) for row in signature_rows),
            "multipleDistinctPhones": sum(int(bool(row["multipleDistinctPhones"])) for row in signature_rows),
            "footerAdjacency": sum(int(bool(row["footerAdjacent"])) for row in signature_rows),
            "serviceLegalUnsubscribeFaxRelayOrGenericMarkers": sum(int(bool(row["reviewMarkers"])) for row in signature_rows),
            "unusuallyRepeatedAddressValues": len(repeated_addresses),
            "unusuallyRepeatedPhoneValues": len(repeated_phones),
        },
        "boundedSampleCount": len(signature_samples),
        "sampleCap": 80,
        "excerptCapCharacters": 500,
        "coverage": signature_coverage,
        "samples": signature_samples,
        "mismatchIsReviewSignalNotErrorConclusion": True,
        "personMergeOrOwnershipDecisionAccepted": False,
    }
    private_json(root / "identity-evidence-review.json", signature_review)
    candidates = [
        {
            "candidateId": f"SelfCandidate-{index:04d}",
            "address": address,
            "outgoingSenderEvidenceCount": count,
            "presentInAuthoritativeIdentityConfig": address in authoritative_addresses,
            "authoritativeOwnershipConfirmed": address in authoritative_addresses,
            "newReviewSelection": False,
            "selected": address in authoritative_addresses,
            "ownershipAsserted": address in authoritative_addresses,
            "displayNameAloneIsOwnershipEvidence": False,
        }
        for index, (address, count) in enumerate(sorted(self_scores.items(), key=lambda item: (-item[1], item[0])), 1)
    ]
    authoritative_candidate_count = sum(int(row["authoritativeOwnershipConfirmed"]) for row in candidates)
    private_json(self_review_path, {
        "version": 3,
        "instructions": "Authoritative prior ownership is preserved separately. No new review selection is made; display names and frequency are not proof.",
        "candidateCount": len(candidates),
        "authoritativeConfiguredAddressCount": len(authoritative_addresses),
        "authoritativeOwnershipConfirmedCandidateCount": authoritative_candidate_count,
        "newReviewSelectionCount": 0,
        "candidates": candidates,
    })
    preflight = {
        "version": 3,
        "evidenceRows": sink.rows,
        "evidenceTypeCounts": dict(sorted(types.items())),
        "distinctExactAddressesObserved": len(address_observations),
        "selfIdentityCandidateCount": len(candidates),
        "authoritativeConfiguredAddressCount": len(authoritative_addresses),
        "authoritativeOwnershipConfirmedCandidateCount": authoritative_candidate_count,
        "newReviewSelectionCount": 0,
        "acceptedPersonMapCreated": False,
        "addressesMerged": False,
        "readyForManualReview": True,
        "signatureEvidenceReviewPath": "working/deep-context/identity-evidence-review.json",
        "signatureEvidenceBoundedSampleCount": len(signature_samples),
        "stream": metrics,
    }
    private_json(preflight_path, preflight)
    private_json(root / "identity-evidence-summary.json", preflight)
    private_json(before_after_path, {
        "version": 2,
        "beforeEvidenceRows": before_evidence.get("evidenceRows", 0),
        "beforeEvidenceTypeCounts": before_evidence.get("evidenceTypeCounts", {}),
        "beforeSelfIdentityCandidateCount": before_evidence.get("selfIdentityCandidateCount", 0),
        "afterEvidenceRows": sink.rows,
        "afterEvidenceTypeCounts": dict(sorted(types.items())),
        "afterSelfIdentityCandidateCount": len(candidates),
    })
    report_path = root / "person-resolution-evidence-quality-report.html"
    write_masked_json_report(
        report_path,
        "Person-resolution evidence quality",
        "Private, local, bounded evidence review. No person map, address merge, ownership decision, or person-resolution decision can be accepted from this report.",
        {
            "evidenceRows": sink.rows,
            "evidenceTypeCounts": dict(sorted(types.items())),
            "selfIdentityCandidateCount": len(candidates),
            "authoritativeOwnershipConfirmedCandidateCount": authoritative_candidate_count,
            "signatureEvidence": signature_review,
            "acceptedPersonMapCreated": False,
            "addressesMerged": False,
        },
    )
    return preflight


def build_message_coverage_exceptions(root: Path) -> dict[str, object]:
    result: dict[str, object] = {"version": 2, "sources": {}, "sampleCapPerClass": 100}
    for source_name in ("outlook", "gmail"):
        contents = {
            str(row["contentRecordId"]): row
            for row in iter_json(root / source_name / "message-content.ndjson.gz")
        }
        classes: dict[str, list[dict[str, object]]] = {
            "missingSubject": [],
            "emptyCanonicalBody": [],
            "missingRecordedDate": [],
            "partialOrFailedParse": [],
            "missingMessageId": [],
        }
        for index_row in iter_json(root / source_name / "message-index.ndjson"):
            identity = str(index_row["stableSourceIdentity"])
            content_row = contents[identity]
            alternate = content_row.get("alternateRepresentations")
            alternate = alternate if isinstance(alternate, dict) else {}
            common = {
                "opaqueSourceIdentity": identity,
                "parseStatus": index_row.get("parseStatus", content_row.get("parseStatus", "unknown")),
                "folderOrLabelPresent": bool(index_row.get("folderPath") or index_row.get("gmailLabels")),
                "plainRepresentationPresent": bool(alternate.get("plainPresent")),
                "htmlRepresentationPresent": bool(alternate.get("htmlPresent")),
            }
            if not content_row.get("rawDecodedSubject"):
                classes["missingSubject"].append({**common, "assessment": "legitimate-source-absence"})
            if not content_row.get("canonicalText"):
                recoverable = bool(alternate.get("plainPresent") or alternate.get("htmlPresent"))
                classes["emptyCanonicalBody"].append({**common, "assessment": "recoverable" if recoverable else "legitimate-source-absence"})
            if not index_row.get("recordedAt"):
                classes["missingRecordedDate"].append({**common, "assessment": "unresolved"})
            if index_row.get("parseStatus") in {"partial", "failed"} or content_row.get("parseStatus") in {"partial", "failed"}:
                classes["partialOrFailedParse"].append({**common, "assessment": "unresolved"})
            if not index_row.get("messageId"):
                classes["missingMessageId"].append({**common, "assessment": "legitimate-source-absence"})
        result["sources"][source_name] = {
            "counts": {key: len(value) for key, value in classes.items()},
            "boundedSamples": {
                key: [{**row, "selectionReason": key} for row in value[:100]]
                for key, value in classes.items()
            },
        }
    private_json(root / "message-coverage-exceptions.json", result)
    encoded = base64.b64encode(json.dumps(result, separators=(",", ":")).encode("utf-8")).decode("ascii")
    report = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'"><title>Private message coverage exceptions</title><style>body{{font:16px system-ui;max-width:1000px;margin:3rem auto}}pre{{white-space:pre-wrap}}[data-private-revealed=false] #details{{display:none}}</style></head><body><main id="report" data-private-revealed="false"><h1>Message coverage exceptions</h1><p>Private, local, bounded, and masked by default.</p><label><input id="reveal" type="checkbox"> Reveal bounded exception records</label><pre id="details"></pre></main><script>const b=Uint8Array.from(atob('{encoded}'),c=>c.charCodeAt(0));const d=new TextDecoder('utf-8',{{fatal:true}}).decode(b);const r=document.getElementById('report'),x=document.getElementById('reveal'),p=document.getElementById('details');x.addEventListener('change',()=>{{r.dataset.privateRevealed=String(x.checked);p.textContent=x.checked?JSON.stringify(JSON.parse(d),null,2):''}});</script></body></html>\n"""
    report_path = root / "message-coverage-exceptions-report.html"
    descriptor, temporary = tempfile.mkstemp(prefix=f".{report_path.name}.", dir=report_path.parent)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(report)
        target.flush()
        os.fsync(target.fileno())
    os.replace(temporary, report_path)
    os.chmod(report_path, 0o600)
    return result


def required_probe_family_coverage(probe_decision: dict[str, object]) -> dict[str, object]:
    families = probe_decision.get("families")
    if not isinstance(families, dict):
        raise ValueError("Probe decision lacks required family metadata.")
    required_count = len(families)
    safe_count = sum(
        int(isinstance(value, dict) and value.get("safeToProceed") is True)
        for value in families.values()
    )
    declared_required_count = int(probe_decision.get("requiredFamilyCount", -1))
    declared_safe_count = int(probe_decision.get("safeFamilyCount", -1))
    declared_all_safe = probe_decision.get("allRequiredFamiliesSafeToProceed") is True
    count_invariant_passed = (
        required_count == declared_required_count
        and safe_count == declared_safe_count
        and safe_count == required_count
    )
    return {
        "requiredProbeFamilyCount": required_count,
        "safeProbeFamilyCount": safe_count,
        "declaredRequiredProbeFamilyCount": declared_required_count,
        "declaredSafeProbeFamilyCount": declared_safe_count,
        "declaredAllRequiredProbeFamiliesSafeToProceed": declared_all_safe,
        "countInvariantPassed": count_invariant_passed,
        "passed": count_invariant_passed and declared_all_safe,
    }


def reconciliation(
    root: Path,
    output_path: Path,
    probe_decision_path: Path | None = None,
    message_expected: dict[str, int] | None = None,
) -> dict[str, object]:
    message_expected = message_expected or {"outlook": 8046, "gmail": 12427}
    probe_path = probe_decision_path or root / "probes/probe-decision.json"
    probe_coverage = required_probe_family_coverage(
        json.loads(probe_path.read_text(encoding="utf-8"))
    )
    sources: dict[str, object] = {}
    passed = bool(probe_coverage["passed"])
    totals = Counter()
    for source_name in ("outlook", "gmail"):
        extraction = json.loads((root / source_name / "extraction-summary.json").read_text())
        contacts = json.loads((root / source_name / "contacts-summary.json").read_text())
        calendar = json.loads((root / source_name / "calendar-summary.json").read_text())
        index_rows = dates = directions = message_ids = 0
        direction_counts: Counter[str] = Counter()
        for row in iter_json(root / source_name / "message-index.ndjson"):
            index_rows += 1
            dates += int(bool(row.get("recordedAt")))
            message_ids += int(bool(row.get("messageId")))
            direction_counts[str(row.get("direction", "unknown"))] += 1
        directions = sum(direction_counts.values())
        source_passed = index_rows == message_expected[source_name] == extraction["messageRows"]
        passed = passed and source_passed
        for stream in extraction["streams"].values():
            totals["compressedBytes"] += int(stream.get("compressedBytes", stream.get("bytes", 0)))
            totals["uncompressedBytes"] += int(stream.get("uncompressedBytes", stream.get("bytes", 0)))
        totals["compressedBytes"] += int(contacts["stream"].get("compressedBytes", 0)) + int(calendar["stream"].get("compressedBytes", 0))
        totals["uncompressedBytes"] += int(contacts["stream"].get("uncompressedBytes", 0)) + int(calendar["stream"].get("uncompressedBytes", 0))
        sources[source_name] = {
            "expectedMessageRows": message_expected[source_name],
            "messageIndexRows": index_rows,
            "contentRows": extraction["streams"]["content"]["rows"],
            "messageRowsReconciled": source_passed,
            "dateCoverage": dates,
            "directionCoverage": directions,
            "directionCounts": dict(direction_counts),
            "messageIdCoverage": message_ids,
            "subjectCoverage": extraction["subjectPresent"],
            "canonicalTextCoverage": extraction["canonicalTextPresent"],
            "canonicalTextSourceCounts": extraction["canonicalTextSourceCounts"],
            "parseStatusCounts": extraction["parseStatusCounts"],
            "sourceParseStatusCounts": extraction.get("sourceParseStatusCounts", extraction["parseStatusCounts"]),
            "messageRepresentationStatusCounts": extraction.get("representationStatusCounts", {}),
            "warningCounts": extraction["warningCounts"],
            "attachmentMetadataRows": extraction["attachmentMetadataRows"],
            "summedAttachmentMetadataBytes": extraction.get(
                "summedLogicalAttachmentDeclaredOrMetadataBytes",
                extraction.get("summedAttachmentEncodedPayloadBytes", 0),
            ),
            "contactRows": contacts["contactRows"],
            "contactSourceParseStatusCounts": contacts.get("sourceParseStatusCounts", contacts.get("parseStatusCounts", {})),
            "contactRepresentationStatusCounts": contacts.get("representationStatusCounts", {}),
            "calendarEventRows": calendar["calendarEventRows"],
            "calendarSourceParseStatusCounts": calendar.get("sourceParseStatusCounts", calendar.get("parseStatusCounts", {})),
            "calendarRepresentationStatusCounts": calendar.get("representationStatusCounts", {}),
        }
    result = {
        "version": 3,
        "sources": sources,
        "requiredProbeFamilyCoverage": probe_coverage,
        "streamBytes": dict(totals),
        "sourceMessageRowsReconciled": all(
            bool(value["messageRowsReconciled"]) for value in sources.values()
        ),
        "exactOverlapDoesNotCreateCanonicalDistinctCount": True,
        "passed": passed,
    }
    if not passed:
        raise ValueError("Source message row or required probe-family reconciliation failed.")
    private_json(output_path, result)
    build_message_coverage_exceptions(root)
    return result


def write_masked_json_report(path: Path, title: str, warning: str, value: object) -> None:
    encoded = base64.b64encode(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ).decode("ascii")
    report = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';img-src 'none';connect-src 'none'"><title>{title}</title><style>body{{font:16px system-ui;max-width:1100px;margin:3rem auto;padding:1rem}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;max-height:70vh;overflow:auto}}[data-private-revealed=false] #details{{display:none}}.warning{{border-left:4px solid #a65;padding-left:1rem}}</style></head><body><main id="report" data-private-revealed="false"><h1>{title}</h1><p class="warning">{warning}</p><label><input id="reveal" type="checkbox"> Reveal bounded private evidence</label><pre id="details"></pre></main><script>(()=>{{const bytes=Uint8Array.from(atob('{encoded}'),c=>c.charCodeAt(0));const decoded=new TextDecoder('utf-8',{{fatal:true}}).decode(bytes);const root=document.getElementById('report'),toggle=document.getElementById('reveal'),details=document.getElementById('details');toggle.addEventListener('change',()=>{{root.dataset.privateRevealed=String(toggle.checked);details.textContent=toggle.checked?JSON.stringify(JSON.parse(decoded),null,2):''}});}})();</script></body></html>\n"""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(report)
        target.flush()
        os.fsync(target.fileno())
    os.replace(temporary, path)
    os.chmod(path, 0o600)


def representation_families(root: Path) -> list[tuple[str, str, Path, str, str, str | None]]:
    return [
        ("outlook", "message-body", root / "outlook/message-content.ndjson.gz", "contentRecordId", "canonicalText", "representationAudit"),
        ("gmail", "message-body", root / "gmail/message-content.ndjson.gz", "contentRecordId", "canonicalText", "representationAudit"),
        ("outlook", "contact-note", root / "outlook/contacts.ndjson.gz", "stableSourceIdentity", "notes", "notesRepresentationAudit"),
        ("gmail", "contact-note", root / "gmail/contacts.ndjson.gz", "stableSourceIdentity", "notes", None),
        ("outlook", "calendar-description", root / "outlook/calendar-events.ndjson.gz", "stableSourceIdentity", "description", "descriptionRepresentationAudit"),
        ("gmail", "calendar-description", root / "gmail/calendar-events.ndjson.gz", "stableSourceIdentity", "description", "descriptionRepresentationAudit"),
    ]


def build_failed_representation_audit(
    root: Path,
    output_path: Path,
    report_path: Path,
    residue_path: Path,
) -> dict[str, object]:
    family_results: dict[str, object] = {}
    total_before_failed = total_after_failed = total_recovered = total_legitimate = total_unresolved = 0
    residue_families: dict[str, object] = {}
    total_active_residue = 0
    for source_name, field_family, path, identity_key, text_key, audit_key in representation_families(root):
        family_id = f"{source_name}:{field_family}"
        categories: Counter[str] = Counter()
        outcomes: Counter[str] = Counter()
        raw_buckets: Counter[str] = Counter()
        canonical_before: Counter[str] = Counter()
        canonical_after: Counter[str] = Counter()
        source_representations = visible_characters = shell_only = 0
        bounded_by_category: dict[str, list[dict[str, object]]] = {}
        residue_examples: list[dict[str, object]] = []
        rows = before_failed = after_failed = 0
        for row in iter_json(path):
            rows += 1
            text = str(row.get(text_key, ""))
            identity = str(row.get(identity_key, ""))
            audit = row.get(audit_key) if audit_key else None
            if not isinstance(audit, dict):
                audit = {
                    "sourceRepresentationsPresent": int(bool(text)),
                    "rawCharacterLength": len(text),
                    "rawCharacterLengthBucket": length_bucket(len(text)),
                    "diagnosticVisibleTextCharacterCount": len(text),
                    "tagOnlyOrShellOnly": False,
                    "category": "readable-canonical-representation" if text else "no-source-representation",
                    "outcome": "not-applicable" if text else "legitimate-empty",
                    "canonicalSourceBeforeRecovery": "plain" if text else "empty",
                    "canonicalSourceAfterRecovery": "plain" if text else "empty",
                }
            before = str(audit.get("canonicalSourceBeforeRecovery", "unknown"))
            after = str(audit.get("canonicalSourceAfterRecovery", "unknown"))
            category = str(audit.get("category", "unknown"))
            outcome = str(audit.get("outcome", "unresolved"))
            canonical_before[before] += 1
            canonical_after[after] += 1
            if before == "failed":
                before_failed += 1
                categories[category] += 1
                outcomes[outcome] += 1
                raw_buckets[str(audit.get("rawCharacterLengthBucket", "unknown"))] += 1
                source_representations += int(audit.get("sourceRepresentationsPresent", 0))
                visible_characters += int(audit.get("diagnosticVisibleTextCharacterCount", 0))
                shell_only += int(bool(audit.get("tagOnlyOrShellOnly")))
                samples = bounded_by_category.setdefault(category, [])
                if len(samples) < 5:
                    samples.append({
                        "opaqueSourceIdentity": identity,
                        "category": category,
                        "outcome": outcome,
                        "rawCharacterLength": int(audit.get("rawCharacterLength", 0)),
                        "diagnosticVisibleTextCharacterCount": int(audit.get("diagnosticVisibleTextCharacterCount", 0)),
                        "canonicalSourceBeforeRecovery": before,
                        "canonicalSourceAfterRecovery": after,
                        "canonicalTextExcerpt": text[:500],
                        "excerptTruncated": len(text) > 500,
                    })
            after_failed += int(after == "failed")
            if contains_active_markup(text):
                total_active_residue += 1
                if len(residue_examples) < 10:
                    residue_examples.append({
                        "opaqueSourceIdentity": identity,
                        "canonicalTextSource": row.get("canonicalTextSource", row.get("notesCanonicalSource", row.get("descriptionCanonicalSource", "plain"))),
                        "textLength": len(text),
                    })
        family_result = {
            "source": source_name,
            "fieldFamily": field_family,
            "rowCount": rows,
            "failedBeforeRecovery": before_failed,
            "failedAfterRecovery": after_failed,
            "categoryCounts": dict(sorted(categories.items())),
            "outcomeCounts": dict(sorted(outcomes.items())),
            "sourceRepresentationsPresent": source_representations,
            "rawCharacterLengthBuckets": dict(sorted(raw_buckets.items())),
            "diagnosticVisibleTextCharacterCount": visible_characters,
            "tagOnlyOrShellOnlyCount": shell_only,
            "canonicalSourceCountsBeforeRecovery": dict(sorted(canonical_before.items())),
            "canonicalSourceCountsAfterRecovery": dict(sorted(canonical_after.items())),
            "boundedSamplesByCategory": bounded_by_category,
        }
        family_results[family_id] = family_result
        residue_families[family_id] = {
            "rowCount": rows,
            "activeMarkupResidueCount": len(residue_examples) if len(residue_examples) < 10 else sum(
                1 for row in iter_json(path) if contains_active_markup(str(row.get(text_key, "")))
            ),
            "boundedOpaqueExamples": residue_examples,
        }
        total_before_failed += before_failed
        total_after_failed += after_failed
        total_recovered += outcomes["recovered"]
        total_legitimate += outcomes["legitimate-empty"]
        total_unresolved += outcomes["unresolved"]
    result = {
        "version": 1,
        "families": family_results,
        "totals": {
            "failedBeforeRecovery": total_before_failed,
            "failedAfterRecovery": total_after_failed,
            "recovered": total_recovered,
            "legitimateEmpty": total_legitimate,
            "unresolved": total_unresolved,
        },
        "boundedSamples": True,
        "containsFullBodies": False,
        "passed": total_after_failed == 0 and total_unresolved == 0,
    }
    private_json(output_path, result)
    write_masked_json_report(
        report_path,
        "Failed readable-representation review",
        "Private, local, bounded, and masked by default. No full streams or full bodies are embedded.",
        result,
    )
    residue = {
        "version": 1,
        "families": residue_families,
        "activeMarkupResidueCount": total_active_residue,
        "boundedOpaqueExamples": True,
        "passed": total_active_residue == 0,
    }
    private_json(residue_path, residue)
    if not result["passed"]:
        raise ValueError("Failed readable representations remain unresolved.")
    if not residue["passed"]:
        raise ValueError("Canonical active-markup residue audit failed.")
    return result


def build_integrity_closeout(root: Path, review_path: Path, report_path: Path) -> dict[str, object]:
    failed = json.loads((root / "failed-representation-audit.json").read_text(encoding="utf-8"))
    residue = json.loads((root / "canonical-markup-residue-audit.json").read_text(encoding="utf-8"))
    coverage = json.loads((root / "quality-selection-coverage.json").read_text(encoding="utf-8"))
    attachment = json.loads((root / "outlook/attachment-reference-reconciliation.json").read_text(encoding="utf-8"))
    self_review = json.loads((root.parent / "self-identities.deep-review.json").read_text(encoding="utf-8"))
    identity = json.loads((root / "identity-evidence-summary.json").read_text(encoding="utf-8"))
    signature = json.loads((root / "identity-evidence-review.json").read_text(encoding="utf-8"))
    contact = json.loads((root / "outlook/contact-field-coverage-audit.json").read_text(encoding="utf-8"))
    google_contacts = json.loads((root / "gmail/google-contacts-property-reconciliation.json").read_text(encoding="utf-8"))
    thread = json.loads((root / "thread-header-evidence-summary.json").read_text(encoding="utf-8"))
    reconciliation_value = json.loads((root / "deep-context-reconciliation.json").read_text(encoding="utf-8"))
    original = [
        ("phase5a1-01", "Outlook corrected canonical-text samples", ["deep-context/deep-extraction-quality-samples.json"]),
        ("phase5a1-02", "Before/after Outlook canonical-source distribution", ["deep-context/outlook/body-representation-audit.json"]),
        ("phase5a1-03", "Grouped Contact-property examples", ["deep-context/gmail/google-contacts-property-reconciliation.json"]),
        ("phase5a1-04", "Contact email and phone coverage", ["deep-context/outlook/contact-field-coverage-audit.json"]),
        ("phase5a1-05", "Google Calendar anomaly accounting", ["deep-context/gmail/google-calendar-line-audit.json"]),
        ("phase5a1-06", "Outlook Calendar status and recurrence counters", ["deep-context/outlook/calendar-summary.json"]),
        ("phase5a1-07", "Organizer and attendee normalization", ["deep-context/deep-extraction-quality-samples.json"]),
        ("phase5a1-08", "Logical and physical attachment reconciliation", ["deep-context/outlook/attachment-reference-reconciliation.json"]),
        ("phase5a1-09", "Missing and partial message exceptions", ["deep-context/message-coverage-exceptions.json"]),
        ("phase5a1-10", "Signature, history, and footer segmentation", ["deep-context/segmentation-validation.json", "deep-context/identity-evidence-review.json"]),
        ("phase5a1-11", "Before/after thread evidence", ["deep-context/thread-evidence-before-after.json"]),
        ("phase5a1-12", "Self candidates and authoritative ownership boundary", ["self-identities.deep-review.json"]),
        ("phase5a1-13", "Person-resolution evidence quality", ["deep-context/person-resolution-evidence-quality-report.html"]),
        ("phase5a1-14", "Integrity packet caps and manifest", ["deep-context/deep-extraction-storage-manifest.json"]),
        ("phase5a1-15", "Masking and local reveal controls", ["deep-context/deep-context-quality-report.html"]),
        ("phase5a1-16", "Repository-review exclusions", ["repository-review ZIP"]),
    ]
    closeout = [
        ("phase5a2-01", "Failed readable-representation recovery and classification", ["deep-context/failed-representation-audit.json"]),
        ("phase5a2-02", "Canonical active-markup residue", ["deep-context/canonical-markup-residue-audit.json"]),
        ("phase5a2-03", "Multi-reason quality selection coverage", ["deep-context/quality-selection-coverage.json"]),
        ("phase5a2-04", "Attachment count, byte, and match-evidence semantics", ["deep-context/outlook/attachment-reference-reconciliation.json"]),
        ("phase5a2-05", "Authoritative self-identity reconciliation", ["self-identities.deep-review.json"]),
        ("phase5a2-06", "Bounded signature evidence distributions and warnings", ["deep-context/identity-evidence-review.json"]),
        ("phase5a2-07", "Outlook Contact field and photo semantics", ["deep-context/outlook/contact-field-coverage-audit.json"]),
        ("phase5a2-08", "Google PHOTO metadata occurrence reconciliation", ["deep-context/gmail/google-contacts-property-reconciliation.json"]),
        ("phase5a2-09", "Source parse status versus representation status", ["deep-context/deep-context-reconciliation.json"]),
        ("phase5a2-10", "Thread evidence scope remains noncanonical", ["deep-context/thread-header-evidence-summary.json"]),
        ("phase5a2-11", "Identity evidence reconciliation without person merge", ["deep-context/identity-evidence-summary.json"]),
        ("phase5a2-12", "Closeout packet caps, hashes, allowlist, and exclusions", ["deep-context/deep-context-integrity-closeout-packet.json"]),
    ]
    items = [
        {
            "itemId": item_id,
            "label": label,
            "decision": "pending",
            "reviewerNote": None,
            "decidedAt": None,
            "evidenceArtifactPaths": paths,
        }
        for item_id, label, paths in [*original, *closeout]
    ]
    aggregate_counts = {
        "failedRepresentation": failed["totals"],
        "activeMarkupResidueCount": residue["activeMarkupResidueCount"],
        "qualityClassCount": coverage["classCount"],
        "qualityUnavailableClassCount": coverage["unavailableClassCount"],
        "logicalAttachmentReferenceCount": attachment["logicalAttachmentReferenceCount"],
        "allMatchedLogicalReferenceCount": attachment["allMatchedLogicalReferenceCount"],
        "authoritativeOwnershipConfirmedCandidateCount": self_review["authoritativeOwnershipConfirmedCandidateCount"],
        "signatureCandidateCount": signature["signatureCandidateCount"],
        "signatureBoundedSampleCount": signature["boundedSampleCount"],
        "outlookContactPhotoPresentCount": contact["photoPresentCount"],
        "googlePhotoMetadataOccurrenceCount": google_contacts["accountedMetadataOccurrences"]["PHOTO"],
        "threadEvidenceRows": thread["edgeRows"],
        "identityEvidenceRows": identity["evidenceRows"],
        "requiredProbeFamilyCoverage": reconciliation_value["requiredProbeFamilyCoverage"],
    }
    warnings = []
    for code, passed in [
        ("failed-representation-audit-failed", failed["passed"]),
        ("canonical-markup-residue-audit-failed", residue["passed"]),
        ("quality-selection-coverage-failed", coverage["passed"]),
        ("attachment-reconciliation-failed", attachment["passed"]),
        ("required-probe-family-reconciliation-failed", reconciliation_value["passed"]),
    ]:
        if not passed:
            warnings.append(code)
    result = {
        "version": 2,
        "phase": "5A.2",
        "decisionCount": len(items),
        "pendingDecisionCount": len(items),
        "acceptedDecisionCount": 0,
        "rejectedDecisionCount": 0,
        "decisions": items,
        "aggregateCounts": aggregate_counts,
        "boundedWarningCodes": warnings,
        "phase5BBlocked": True,
        "automaticApprovalPerformed": False,
        "explicitHumanCompletionRequired": True,
    }
    private_json(review_path, result)
    write_masked_json_report(
        report_path,
        "Phase 5A.2 integrity closeout",
        "Read-only private closeout evidence. Every decision remains pending; this report cannot authorize Phase 5B.",
        result,
    )
    return result


def deterministic_rows(path: Path, cap: int) -> list[dict[str, object]]:
    selected: list[dict[str, object]] = []
    for index, row in enumerate(iter_json(path), 1):
        if len(selected) < cap:
            selected.append({**row, "selectionReason": "first-source-ordinal-deterministic"})
        elif index % 997 == 0:
            position = (index // 997) % cap
            selected[position] = {**row, "selectionReason": "deterministic-coverage-stride"}
    return selected


def add_bounded_sample(
    selected: list[dict[str, object]],
    row: dict[str, object],
    reason: str,
    *,
    identity_key: str,
    cap: int,
) -> tuple[bool, bool]:
    identity = str(row.get(identity_key) or f"anonymous-{len(selected)}")
    for selected_row in selected:
        if selected_row.get("opaqueIdentity") == identity:
            reasons = selected_row.setdefault("selectionReasons", [])
            if reason not in reasons:
                reasons.append(reason)
                reasons.sort()
            return True, True
    if len(selected) >= cap:
        return False, False
    selected.append({**row, "opaqueIdentity": identity, "selectionReasons": [reason]})
    return True, False


def select_review_class(
    *,
    source: str,
    section: str,
    class_name: str,
    rows: list[dict[str, object]],
    predicate: object,
    selected: list[dict[str, object]],
    identity_key: str,
    section_cap: int,
    coverage: list[dict[str, object]],
    per_class_cap: int = 1,
) -> None:
    qualifies = [row for row in rows if predicate(row)]  # type: ignore[operator]
    selected_identities: list[str] = []
    satisfied_by_existing = False
    for row in qualifies:
        if len(selected_identities) >= per_class_cap:
            break
        added, existing = add_bounded_sample(
            selected,
            row,
            class_name,
            identity_key=identity_key,
            cap=section_cap,
        )
        if added:
            identity = str(row.get(identity_key) or "")
            if identity not in selected_identities:
                selected_identities.append(identity)
            satisfied_by_existing = satisfied_by_existing or existing
        elif len(selected) >= section_cap:
            for later in qualifies:
                later_identity = str(later.get(identity_key) or "")
                if any(selected_row.get("opaqueIdentity") == later_identity for selected_row in selected):
                    add_bounded_sample(
                        selected,
                        later,
                        class_name,
                        identity_key=identity_key,
                        cap=section_cap,
                    )
                    selected_identities.append(later_identity)
                    satisfied_by_existing = True
                    break
            break
    coverage.append({
        "source": source,
        "section": section,
        "className": class_name,
        "qualifyingRowCount": len(qualifies),
        "selectedRowCount": len(selected_identities),
        "selectedOpaqueIdentities": selected_identities,
        "unavailable": len(qualifies) == 0,
        "truncatedByCap": len(qualifies) > len(selected_identities),
        "capExplanation": (
            None if len(qualifies) <= len(selected_identities)
            else f"bounded to {per_class_cap} row(s) for this class within the section cap of {section_cap}"
        ),
        "satisfiedByRowAlreadySelectedForAnotherClass": satisfied_by_existing,
    })


def quality_artifacts(root: Path, report_path: Path, sample_path: Path, storage_manifest_path: Path) -> dict[str, object]:
    reconciliation_value = json.loads((root / "deep-context-reconciliation.json").read_text())
    samples: dict[str, object] = {"messages": {}, "contacts": {}, "calendar": {}, "attachments": {}}
    coverage_matrix: list[dict[str, object]] = []
    for source_name in ("outlook", "gmail"):
        message_cap = 60
        content_rows = list(iter_json(root / source_name / "message-content.ndjson.gz"))
        content_by_id = {str(row["contentRecordId"]): row for row in content_rows}
        index_rows = list(iter_json(root / source_name / "message-index.ndjson"))
        index_by_id = {str(row["stableSourceIdentity"]): row for row in index_rows}
        quality_content_rows = [
            {
                **content_by_id[str(index_row["stableSourceIdentity"])],
                "qualityDirection": index_row.get("direction"),
                "qualityAttachmentCount": index_row.get("attachmentCount", 0),
                "qualityEncodedMessageBytes": index_row.get("encodedMessageBytes", 0),
            }
            for index_row in index_rows
        ]
        message_rows: list[dict[str, object]] = []
        select_review_class(
            source=source_name, section="messages", class_name="partial-or-failed-parse",
            rows=quality_content_rows,
            predicate=lambda row: row.get("sourceParseStatus", row.get("parseStatus")) in {"partial", "failed"},
            selected=message_rows, identity_key="contentRecordId", section_cap=message_cap,
            coverage=coverage_matrix, per_class_cap=10,
        )
        predicates = [
            ("missing-subject", lambda row: not row.get("rawDecodedSubject")),
            ("empty-canonical-body", lambda row: not row.get("canonicalText")),
            ("body-representation-failed", lambda row: row.get("canonicalTextSource") == "failed" or row.get("representationAudit", {}).get("canonicalSourceBeforeRecovery") == "failed"),
            ("corrected-nominal-plain-contained-html", lambda row: "nominal-plain-contained-html" in row.get("conversionWarnings", [])),
            ("html-only-canonical-conversion", lambda row: row.get("canonicalTextSource") == "html-to-text" and not row.get("alternateRepresentations", {}).get("plainPresent")),
            ("unicode-subject-or-body", lambda row: any(ord(character) > 127 for character in f"{row.get('rawDecodedSubject', '')}{row.get('canonicalText', '')}")),
            ("quoted-history-segmentation", lambda row: any(span.get("kind") == "quoted-history" for span in row.get("segmentation", {}).get("spans", []))),
            ("forwarded-history-segmentation", lambda row: any(span.get("kind") == "forwarded-history" for span in row.get("segmentation", {}).get("spans", []))),
            ("signature-segmentation", lambda row: any(span.get("kind") == "signature" for span in row.get("segmentation", {}).get("spans", []))),
            ("automated-footer-segmentation", lambda row: any(span.get("kind") == "automated-footer" for span in row.get("segmentation", {}).get("spans", []))),
            ("no-detected-segmentation", lambda row: len(row.get("segmentation", {}).get("spans", [])) == 1),
        ]
        for reason, predicate in predicates:
            select_review_class(
                source=source_name, section="messages", class_name=reason, rows=quality_content_rows,
                predicate=predicate, selected=message_rows, identity_key="contentRecordId",
                section_cap=message_cap, coverage=coverage_matrix,
            )
        if quality_content_rows:
            largest_body_length = max(int(row.get("textLength", 0)) for row in quality_content_rows)
            select_review_class(
                source=source_name, section="messages", class_name="largest-canonical-body",
                rows=quality_content_rows, predicate=lambda row: int(row.get("textLength", 0)) == largest_body_length,
                selected=message_rows, identity_key="contentRecordId", section_cap=message_cap,
                coverage=coverage_matrix,
            )
            largest_encoded_size = max(int(row.get("qualityEncodedMessageBytes", 0)) for row in quality_content_rows)
            select_review_class(
                source=source_name, section="messages",
                class_name="largest-encoded-gmail-message" if source_name == "gmail" else "largest-source-message-not-encoded",
                rows=quality_content_rows,
                predicate=lambda row: int(row.get("qualityEncodedMessageBytes", 0)) == largest_encoded_size,
                selected=message_rows, identity_key="contentRecordId", section_cap=message_cap,
                coverage=coverage_matrix,
            )
            largest_attachment_count = max(int(row.get("qualityAttachmentCount", 0)) for row in quality_content_rows)
            select_review_class(
                source=source_name, section="messages", class_name="attachment-heavy-message",
                rows=quality_content_rows,
                predicate=lambda row: int(row.get("qualityAttachmentCount", 0)) == largest_attachment_count,
                selected=message_rows, identity_key="contentRecordId", section_cap=message_cap,
                coverage=coverage_matrix,
            )
        for direction in ("sent", "received"):
            select_review_class(
                source=source_name, section="messages", class_name=f"representative-{direction}-human-looking",
                rows=quality_content_rows,
                predicate=lambda row, expected=direction: (
                    row.get("qualityDirection") == expected
                    and bool(row.get("rawDecodedSubject"))
                    and bool(row.get("canonicalText"))
                ),
                selected=message_rows, identity_key="contentRecordId", section_cap=message_cap,
                coverage=coverage_matrix,
            )
        for row in message_rows:
            text = str(row.get("canonicalText", ""))
            row["canonicalTextExcerpt"] = text[:2000]
            row["excerptTruncated"] = len(text) > 2000
            del row["canonicalText"]
        samples["messages"][source_name] = message_rows
        contact_rows = list(iter_json(root / source_name / "contacts.ndjson.gz"))
        selected_contacts: list[dict[str, object]] = []
        contact_predicates = [
            ("grouped-vcard-email", lambda row: any(item.get("group") for item in row.get("emailAddresses", []) if isinstance(item, dict))),
            ("grouped-vcard-phone", lambda row: any(item.get("group") for item in row.get("phoneNumbers", []) if isinstance(item, dict))),
            ("multiple-address-contact", lambda row: len(row.get("emailAddresses", [])) > 1),
            ("contact-with-organization", lambda row: bool(row.get("organization"))),
            ("contact-with-notes", lambda row: bool(row.get("notes"))),
            ("contact-with-photo-presence", lambda row: bool(row.get("photo", {}).get("present"))),
            ("outlook-note-converted-from-html", lambda row: "nominal-plain-contained-html" in row.get("notesConversionWarnings", [])),
            ("failed-contact-note-representation", lambda row: row.get("representationStatus") == "unresolved" or row.get("notesCanonicalSource") == "failed" or row.get("notesRepresentationAudit", {}).get("canonicalSourceBeforeRecovery") == "failed"),
            ("invalid-or-empty-contact-property", lambda row: any(not item.get("validAddressShape", True) for item in row.get("emailAddresses", []) if isinstance(item, dict))),
        ]
        for reason, predicate in contact_predicates:
            select_review_class(
                source=source_name, section="contacts", class_name=reason, rows=contact_rows,
                predicate=predicate, selected=selected_contacts, identity_key="stableSourceIdentity",
                section_cap=30, coverage=coverage_matrix,
            )
        samples["contacts"][source_name] = selected_contacts
        calendar_rows = list(iter_json(root / source_name / "calendar-events.ndjson.gz"))
        selected_calendar: list[dict[str, object]] = []
        calendar_predicates = [
            ("recurring-event", lambda row: bool(row.get("recurrenceRule"))),
            ("recurrence-exception", lambda row: bool(row.get("recurrenceId"))),
            ("all-day-event", lambda row: bool(row.get("allDay"))),
            ("event-with-organizer", lambda row: bool(row.get("organizer", {}).get("rawValue"))),
            ("event-with-attendees", lambda row: bool(row.get("attendees"))),
            ("description-converted-from-html", lambda row: "nominal-plain-contained-html" in row.get("descriptionConversionWarnings", [])),
            ("failed-calendar-description-representation", lambda row: row.get("representationStatus") == "unresolved" or row.get("descriptionCanonicalSource") == "failed" or row.get("descriptionRepresentationAudit", {}).get("canonicalSourceBeforeRecovery") == "failed"),
            ("event-affected-by-calendar-line-audit", lambda row: bool(row.get("sourceAnomalyOrdinals"))),
            ("timezone-bearing-event", lambda row: any(row.get("timezoneEvidence", {}).values())),
        ]
        for reason, predicate in calendar_predicates:
            select_review_class(
                source=source_name, section="calendar", class_name=reason, rows=calendar_rows,
                predicate=predicate, selected=selected_calendar, identity_key="stableSourceIdentity",
                section_cap=30, coverage=coverage_matrix,
            )
        samples["calendar"][source_name] = selected_calendar
        attachment_rows = list(iter_json(root / source_name / "attachments.ndjson.gz"))
        selected_attachments: list[dict[str, object]] = []
        for row in attachment_rows:
            row["qualityIdentity"] = f"{row.get('sourceMessageIdentity')}-{row.get('attachmentOrdinal')}"
        if source_name == "outlook":
            attachment_reconciliation = json.loads((root / "outlook" / "attachment-reference-reconciliation.json").read_text())
            for row in attachment_reconciliation["reviewSamples"]["unreferencedPhysicalEntry"]:
                attachment_rows.append({
                    **row,
                    "qualityIdentity": str(row.get("physicalAttachmentId")),
                    "attachmentReferenceClass": "unreferencedPhysicalEntry",
                })
        attachment_predicates = [
            ("attachment-exact-match", lambda row: row.get("physicalMatchEvidence") == "exact-source-reference"),
            ("attachment-heuristic-match", lambda row: row.get("physicalMatchEvidence") == "unique-normalized-filename-and-size"),
            ("duplicate-logical-reference", lambda row: row.get("attachmentReferenceClass") == "duplicateLogicalReference"),
            ("unmatched-logical-reference", lambda row: row.get("attachmentReferenceClass") == "unmatchedLogicalReference"),
            ("ambiguous-physical-match", lambda row: row.get("attachmentReferenceClass") == "ambiguousPhysicalMatch"),
            ("unreferenced-physical-entry", lambda row: row.get("attachmentReferenceClass") == "unreferencedPhysicalEntry"),
            ("inline-attachment", lambda row: row.get("inlineEvidence") is True),
            ("normal-file-attachment", lambda row: row.get("contentDisposition") == "attachment" and not row.get("embeddedMessageIndicator")),
            ("attached-message", lambda row: bool(row.get("embeddedMessageIndicator"))),
            ("text-calendar-attachment", lambda row: row.get("mimeType") == "text/calendar"),
            ("metadata-conflict", lambda row: bool(row.get("inlineConflict"))),
        ]
        for reason, predicate in attachment_predicates:
            select_review_class(
                source=source_name, section="attachments", class_name=reason, rows=attachment_rows,
                predicate=predicate, selected=selected_attachments, identity_key="qualityIdentity",
                section_cap=40, coverage=coverage_matrix,
            )
        samples["attachments"][source_name] = selected_attachments
    unsatisfied = [
        row for row in coverage_matrix
        if int(row["qualifyingRowCount"]) > 0
        and int(row["selectedRowCount"]) == 0
        and not row.get("capExplanation")
    ]
    coverage_value = {
        "version": 1,
        "classes": coverage_matrix,
        "classCount": len(coverage_matrix),
        "unavailableClassCount": sum(int(bool(row["unavailable"])) for row in coverage_matrix),
        "truncatedClassCount": sum(int(bool(row["truncatedByCap"])) for row in coverage_matrix),
        "nonzeroUnsatisfiedWithoutCapExplanationCount": len(unsatisfied),
        "passed": not unsatisfied,
    }
    private_json(root / "quality-selection-coverage.json", coverage_value)
    if unsatisfied:
        raise ValueError("A nonzero quality-review class lacks selected evidence or an explicit cap explanation.")
    bounded = {
        "version": 3,
        "bounded": True,
        "containsAllMailboxIdentities": False,
        "containsFullPrivateLookup": False,
        "containsAllMessages": False,
        "containsFullBodies": False,
        "containsAttachmentBytes": False,
        "containsFullContacts": False,
        "containsFullCalendar": False,
        "caps": {"messageSamplesPerSource": 60, "contactSamplesPerSource": 30, "calendarSamplesPerSource": 30, "attachmentSamplesPerSource": 40, "bodyExcerptUnicodeCharacters": 2000, "compressedPacketBytes": 25 * 1024 * 1024},
        "selectionRules": ["stratified anomaly and integrity-case selection", "multi-reason rows with one stable opaque identity", "continue scanning until each available review class is represented or exhausted", "up to ten partial or failed messages per source subject to source cap"],
        "selectionCoveragePath": "working/deep-context/quality-selection-coverage.json",
        "rowCountsBySection": {
            "messages": {key: len(value) for key, value in samples["messages"].items()},
            "contacts": {key: len(value) for key, value in samples["contacts"].items()},
            "calendar": {key: len(value) for key, value in samples["calendar"].items()},
            "attachments": {key: len(value) for key, value in samples["attachments"].items()},
        },
        "truncatedSections": ["messages", "contacts", "calendar", "attachments"],
        "samples": samples,
    }
    private_json(sample_path, bounded)
    storage_manifest = {
        "version": 2,
        "containsAllMessages": False,
        "containsFullBodies": False,
        "containsAttachmentBytes": False,
        "containsFullContacts": False,
        "containsFullCalendar": False,
        "rowAndExcerptCaps": bounded["caps"],
        "selectionRules": bounded["selectionRules"],
        "truncationIndicators": bounded["truncatedSections"],
        "sourceCounts": {key: value["messageIndexRows"] for key, value in reconciliation_value["sources"].items()},
        "archiveAndPayloadByteCounts": reconciliation_value["streamBytes"],
        "qualitySelectionCoveragePassed": coverage_value["passed"],
    }
    private_json(storage_manifest_path, storage_manifest)
    encoded = base64.b64encode(json.dumps(bounded, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
    source_cards = "".join(
        f"<div class=\"card\"><strong>{source.title()}</strong><span>{data['messageIndexRows']} messages</span><span>{data['contactRows']} contacts</span><span>{data['calendarEventRows']} events</span></div>"
        for source, data in reconciliation_value["sources"].items()
    )
    html = f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline';img-src 'none';font-src 'none';connect-src 'none'"><title>Private deep-extraction quality review</title><style>:root{{color-scheme:dark;background:#10130f;color:#eee9dc;font-family:ui-monospace,monospace}}body{{max-width:1120px;margin:auto;padding:36px;line-height:1.45}}.grid{{display:grid;grid-template-columns:repeat(2,1fr);gap:12px}}.card,pre{{border:1px solid #3d4337;background:#191d17;padding:16px}}.card span{{display:block;color:#aaa}}pre{{white-space:pre-wrap;overflow-wrap:anywhere;max-height:32rem;overflow:auto}}.warning{{border-left:3px solid #d6a348;padding-left:12px}}@media(max-width:700px){{.grid{{grid-template-columns:1fr}}}}</style></head><body><main id="report" data-private-revealed="false"><h1>Deep extraction quality</h1><p class="warning">Private, local, and not sanitized. Samples start masked. Revealing shows only bounded samples, never the full message lookup or full content streams.</p><label><input id="reveal" type="checkbox"> Reveal bounded private samples</label><div class="grid">{source_cards}</div><h2>Parser and coverage reconciliation</h2><pre>{json.dumps(reconciliation_value, indent=2)}</pre><h2>Bounded examples</h2><pre id="samples">Samples masked. Use the local reveal control.</pre></main><script>(()=>{{const bytes=Uint8Array.from(atob('{encoded}'),character=>character.charCodeAt(0));const decoded=new TextDecoder('utf-8',{{fatal:true}}).decode(bytes);const root=document.getElementById('report');const reveal=document.getElementById('reveal');const samples=document.getElementById('samples');reveal.addEventListener('change',()=>{{root.dataset.privateRevealed=String(reveal.checked);samples.textContent=reveal.checked?JSON.stringify(JSON.parse(decoded),null,2):'Samples masked. Use the local reveal control.'}})}})();</script></body></html>\n"""
    report_path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{report_path.name}.", dir=report_path.parent)
    os.fchmod(descriptor, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as target:
        target.write(html)
        target.flush()
        os.fsync(target.fileno())
    os.replace(temporary, report_path)
    os.chmod(report_path, 0o600)
    return {
        "messageSamples": sum(len(value) for value in samples["messages"].values()),
        "contactSamples": sum(len(value) for value in samples["contacts"].values()),
        "calendarSamples": sum(len(value) for value in samples["calendar"].values()),
        "attachmentSamples": sum(len(value) for value in samples["attachments"].values()),
        "reportBytes": report_path.stat().st_size,
    }


def main(argv: Iterable[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)
    probe = subparsers.add_parser("probe")
    probe.add_argument("--olm", type=Path, required=True)
    probe.add_argument("--takeout-inventory", type=Path, required=True)
    probe.add_argument("--output-dir", type=Path, default=Path("working/deep-context/probes"))
    outlook_messages = subparsers.add_parser("outlook-messages")
    outlook_messages.add_argument("--olm", type=Path, required=True)
    outlook_messages.add_argument("--base-index", type=Path, required=True)
    outlook_messages.add_argument("--output-dir", type=Path, required=True)
    gmail_messages = subparsers.add_parser("gmail-messages")
    gmail_messages.add_argument("--takeout-inventory", type=Path, required=True)
    gmail_messages.add_argument("--base-index", type=Path, required=True)
    gmail_messages.add_argument("--output-dir", type=Path, required=True)
    outlook_contacts = subparsers.add_parser("outlook-contacts")
    outlook_contacts.add_argument("--olm", type=Path, required=True)
    outlook_contacts.add_argument("--output-dir", type=Path, required=True)
    google_contacts = subparsers.add_parser("google-contacts")
    google_contacts.add_argument("--takeout-inventory", type=Path, required=True)
    google_contacts.add_argument("--output-dir", type=Path, required=True)
    outlook_calendar = subparsers.add_parser("outlook-calendar")
    outlook_calendar.add_argument("--olm", type=Path, required=True)
    outlook_calendar.add_argument("--output-dir", type=Path, required=True)
    google_calendar = subparsers.add_parser("google-calendar")
    google_calendar.add_argument("--takeout-inventory", type=Path, required=True)
    google_calendar.add_argument("--output-dir", type=Path, required=True)
    segmentation = subparsers.add_parser("segmentation")
    segmentation.add_argument("--root", type=Path, required=True)
    segmentation.add_argument("--output", type=Path, required=True)
    thread_evidence = subparsers.add_parser("thread-evidence")
    thread_evidence.add_argument("--root", type=Path, required=True)
    thread_evidence.add_argument("--output", type=Path, required=True)
    identity_evidence = subparsers.add_parser("identity-evidence")
    identity_evidence.add_argument("--root", type=Path, required=True)
    identity_evidence.add_argument("--output", type=Path, required=True)
    identity_evidence.add_argument("--self-review", type=Path, required=True)
    identity_evidence.add_argument("--preflight", type=Path, required=True)
    identity_evidence.add_argument("--authoritative-identities", type=Path, required=True)
    reconcile = subparsers.add_parser("reconcile")
    reconcile.add_argument("--root", type=Path, required=True)
    reconcile.add_argument("--output", type=Path, required=True)
    reconcile.add_argument("--probe-decision", type=Path)
    quality = subparsers.add_parser("quality")
    quality.add_argument("--root", type=Path, required=True)
    quality.add_argument("--report", type=Path, required=True)
    quality.add_argument("--samples", type=Path, required=True)
    quality.add_argument("--storage-manifest", type=Path, required=True)
    integrity_audit = subparsers.add_parser("integrity-audit")
    integrity_audit.add_argument("--root", type=Path, required=True)
    integrity_audit.add_argument("--failed-audit", type=Path, required=True)
    integrity_audit.add_argument("--failed-report", type=Path, required=True)
    integrity_audit.add_argument("--residue-audit", type=Path, required=True)
    integrity_closeout = subparsers.add_parser("integrity-closeout")
    integrity_closeout.add_argument("--root", type=Path, required=True)
    integrity_closeout.add_argument("--review", type=Path, required=True)
    integrity_closeout.add_argument("--report", type=Path, required=True)
    arguments = parser.parse_args(argv)
    if arguments.command == "probe":
        result = run_probe(arguments.olm, arguments.takeout_inventory, arguments.output_dir)
        print(json.dumps({
            "requiredFamilyCount": result["requiredFamilyCount"],
            "safeFamilyCount": result["safeFamilyCount"],
            "allRequiredFamiliesSafeToProceed": result["allRequiredFamiliesSafeToProceed"],
        }, separators=(",", ":")))
        return 0 if result["allRequiredFamiliesSafeToProceed"] else 2
    if arguments.command == "outlook-messages":
        result = extract_outlook_messages(arguments.olm, arguments.base_index, arguments.output_dir)
        print(json.dumps({"source": "outlook", "messageRows": result["messageRows"], "attachmentMetadataRows": result["attachmentMetadataRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "gmail-messages":
        result = extract_gmail_messages(arguments.takeout_inventory, arguments.base_index, arguments.output_dir)
        print(json.dumps({"source": "gmail", "messageRows": result["messageRows"], "attachmentMetadataRows": result["attachmentMetadataRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "outlook-contacts":
        result = extract_outlook_contacts(arguments.olm, arguments.output_dir)
        print(json.dumps({"source": "outlook", "contactRows": result["contactRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "google-contacts":
        result = extract_google_contacts(arguments.takeout_inventory, arguments.output_dir)
        print(json.dumps({"source": "google", "contactRows": result["contactRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "outlook-calendar":
        result = extract_outlook_calendar(arguments.olm, arguments.output_dir)
        print(json.dumps({"source": "outlook", "calendarEventRows": result["calendarEventRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "google-calendar":
        result = extract_google_calendar(arguments.takeout_inventory, arguments.output_dir)
        print(json.dumps({"source": "google", "calendarEventRows": result["calendarEventRows"]}, separators=(",", ":")))
        return 0
    if arguments.command == "segmentation":
        result = validate_segmentation(arguments.root, arguments.output)
        print(json.dumps({"messageRowsValidated": result["messageRowsValidated"], "invalidSpanCount": result["invalidSpanCount"]}, separators=(",", ":")))
        return 0
    if arguments.command == "thread-evidence":
        result = build_thread_evidence(arguments.root, arguments.output)
        print(json.dumps({"edgeRows": result["edgeRows"], "canonicalConversationsConstructed": False}, separators=(",", ":")))
        return 0
    if arguments.command == "identity-evidence":
        result = build_identity_evidence(
            arguments.root,
            arguments.output,
            arguments.self_review,
            arguments.preflight,
            arguments.authoritative_identities,
        )
        print(json.dumps({"evidenceRows": result["evidenceRows"], "selfIdentityCandidateCount": result["selfIdentityCandidateCount"], "acceptedPersonMapCreated": False}, separators=(",", ":")))
        return 0
    if arguments.command == "reconcile":
        result = reconciliation(
            arguments.root,
            arguments.output,
            arguments.probe_decision,
        )
        print(json.dumps({"sourceMessageRowsReconciled": result["sourceMessageRowsReconciled"], "passed": result["passed"]}, separators=(",", ":")))
        return 0
    if arguments.command == "quality":
        result = quality_artifacts(arguments.root, arguments.report, arguments.samples, arguments.storage_manifest)
        print(json.dumps(result, separators=(",", ":")))
        return 0
    if arguments.command == "integrity-audit":
        result = build_failed_representation_audit(
            arguments.root,
            arguments.failed_audit,
            arguments.failed_report,
            arguments.residue_audit,
        )
        print(json.dumps({
            "failedBeforeRecovery": result["totals"]["failedBeforeRecovery"],
            "failedAfterRecovery": result["totals"]["failedAfterRecovery"],
            "unresolved": result["totals"]["unresolved"],
            "passed": result["passed"],
        }, separators=(",", ":")))
        return 0
    if arguments.command == "integrity-closeout":
        result = build_integrity_closeout(arguments.root, arguments.review, arguments.report)
        print(json.dumps({
            "decisionCount": result["decisionCount"],
            "pendingDecisionCount": result["pendingDecisionCount"],
            "phase5BBlocked": result["phase5BBlocked"],
        }, separators=(",", ":")))
        return 0
    return 2


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as error:
        print(json.dumps({"status": "failed", "errorType": type(error).__name__}, separators=(",", ":")), file=os.sys.stderr)
        raise SystemExit(1) from None
