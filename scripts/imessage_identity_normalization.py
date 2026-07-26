"""Conservative exact normalization shared by iMessage identity tools."""

from __future__ import annotations

import re
import unicodedata

EMAIL_RE = re.compile(
    r"^[^@\s]+@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}"
    r"[A-Za-z0-9])?\.)+[A-Za-z]{2,63}$"
)
PHONE_PUNCTUATION_RE = re.compile(r"[\s().-]+")


def normalize_text(value: object) -> str:
    return unicodedata.normalize("NFC", str(value or "").strip())


def normalize_email(value: object) -> str | None:
    normalized = normalize_text(value).lower()
    return normalized if EMAIL_RE.fullmatch(normalized) else None


def normalize_phone(value: object) -> str | None:
    normalized = normalize_text(value)
    compact = PHONE_PUNCTUATION_RE.sub("", normalized)
    if compact.startswith("+"):
        return compact if compact[1:].isdigit() and len(compact) >= 8 else None
    return compact if compact.isdigit() and len(compact) >= 7 else None


def phone_comparison_keys(value: object) -> dict[str, str]:
    key = normalize_phone(value)
    if key is None:
        return {}
    keys = {key: "exact-digit-equivalent"}
    if len(key) == 10 and key.isdigit():
        keys[f"+1{key}"] = "us-10-digit-plus-one-equivalence"
    elif key.startswith("+1") and len(key) == 12:
        keys[key[2:]] = "us-10-digit-plus-one-equivalence"
    return keys


def normalize_handle(value: object) -> tuple[str, str]:
    raw = normalize_text(value)
    email = normalize_email(raw)
    if email is not None:
        return ("email", email)
    phone = normalize_phone(raw)
    if phone is not None:
        return ("phone", phone)
    compact = PHONE_PUNCTUATION_RE.sub("", raw)
    if compact.isdigit() and 1 <= len(compact) <= 6:
        return ("short-code-or-service", compact)
    return ("other", raw.casefold())
