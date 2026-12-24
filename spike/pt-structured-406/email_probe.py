"""Synthetic offline email feasibility evidence; never invoke on mailbox data."""
import json
import os
from pathlib import Path
import re
from collections import Counter
from email import policy
from email.message import EmailMessage
from email.parser import BytesParser
from email.utils import parsedate_to_datetime, format_datetime

LIMIT = 16_384
HEADERS = ("From", "To", "Date", "Subject")
MIME_HEADERS = ('mime-version', 'content-type', 'content-transfer-encoding')
ALLOWED_HEADERS = {h.lower() for h in HEADERS} | set(MIME_HEADERS)


def synthetic(kind):
    msg = EmailMessage(policy=policy.SMTP)
    msg["From"] = "Example Sender <sender@example.invalid>"
    msg["To"] = "Example Recipient <recipient@example.invalid>"
    msg["Date"] = "Thu, 24 Dec 2026 10:00:00 +0000"
    msg["Subject"] = "Synthetic meeting notes"
    msg.set_content("The local message body.\nReference https://example.invalid/meeting\n", cte="7bit")
    if kind == "attachment":
        msg.add_attachment(b"SYNTHETIC_ATTACHMENT_ONLY", maintype="application", subtype="octet-stream", filename="not-rendered.bin")
        msg.set_boundary("synthetic-boundary")
    elif kind == "selected-attachment":
        msg.add_attachment(b"SYNTHETIC_SELECTED_ATTACHMENT_BODY", maintype="text", subtype="plain", filename="note.txt", cte="base64")
        msg.set_boundary("synthetic-selected-boundary")
    elif kind == "html":
        msg.set_content('<p>HTML</p><img src="https://example.invalid/remote.png">', subtype="html")
    elif kind == "alternate":
        msg.add_alternative("<p>Alternative HTML</p>", subtype="html")
        msg.set_boundary("synthetic-alt-boundary")
    elif kind == "duplicate":
        return b"From: duplicate@example.invalid\r\n" + msg.as_bytes()
    elif kind == "oversize":
        return msg.as_bytes() + b"A" * LIMIT
    elif kind != "plain":
        raw = msg.as_bytes()
        transformations = {
            "mime-name": (b'Content-Type: text/plain; charset="utf-8"', b'Content-Type: text/plain; charset="utf-8"; name="synthetic.bin"'),
            "mime-name-encoded": (b'Content-Type: text/plain; charset="utf-8"', b"Content-Type: text/plain; charset=\"utf-8\"; name*=utf-8''synthetic.bin"),
            "filename": (b"MIME-Version: 1.0", b'Content-Disposition: inline; filename="synthetic.bin"\r\nMIME-Version: 1.0'),
            "duplicate-content-type": (b"Content-Transfer-Encoding: 7bit", b'Content-Type: text/plain; charset="utf-8"\r\nContent-Transfer-Encoding: 7bit'),
            "duplicate-cte": (b"Content-Transfer-Encoding: 7bit", b"Content-Transfer-Encoding: 7bit\r\nContent-Transfer-Encoding: 7bit"),
            "duplicate-mime": (b"MIME-Version: 1.0", b"MIME-Version: 1.0\r\nMIME-Version: 1.0"),
            "encoded-subject": (b"Subject: Synthetic meeting notes", b"Subject: =?UTF-8?B?U3ludGhldGlj?="),
            "folded-subject": (b"Subject: Synthetic meeting notes", b"Subject: Synthetic\r\n meeting notes"),
            "malformed-header": (b"Subject: Synthetic meeting notes", b"Subject Synthetic meeting notes"),
            "bad-date": (b"Thu, 24 Dec 2026 10:00:00 +0000", b"not a date"),
            "wrong-weekday": (b"Thu, 24 Dec 2026 10:00:00 +0000", b"Fri, 24 Dec 2026 10:00:00 +0000"),
            "unknown-zone": (b"Thu, 24 Dec 2026 10:00:00 +0000", b"Thu, 24 Dec 2026 10:00:00 -0000"),
            "bad-address": (b"sender@example.invalid", b"sender..invalid@example.invalid"),
        }
        if kind not in transformations:
            raise ValueError("Unknown synthetic fixture")
        old, new = transformations[kind]
        assert old in raw
        return raw.replace(old, new, 1)
    return msg.as_bytes()


def _header_lines(raw):
    """The research profile deliberately refuses MIME/header normalization.
    Inspect exact bounded raw header lines before the email parser unfolds or
    decodes them. No ambiguous, encoded, folded, duplicate or unrecognized headers.
    """
    header, separator, body = raw.partition(b"\r\n\r\n")
    if not separator:
        return None, None, "malformed-header-syntax"
    fields = []
    for line in header.split(b"\r\n"):
        match = re.fullmatch(rb"([A-Za-z][A-Za-z0-9-]*): ([ -~]+)", line)
        if not match or len(line) > 160:
            return None, None, "unsupported-header-syntax"
        key, value = match.groups()
        if value.strip() != value or b"=?" in value:
            return None, None, "unsupported-header-syntax"
        fields.append((key.decode("ascii").lower(), value.decode("ascii")))
    counts = Counter(k for k, _ in fields)
    if any(counts[h.lower()] != 1 for h in HEADERS):
        return None, None, "missing-or-duplicate-metadata"
    if any(counts[h] > 1 for h in MIME_HEADERS):
        return None, None, "duplicate-mime-header"
    if "content-disposition" in counts:
        return None, None, "unsupported-mime-metadata"
    if any(k not in ALLOWED_HEADERS for k in counts):
        return None, None, "unsupported-headers"
    return dict(fields), body, None


def _simple_address(raw_value, parsed):
    if parsed.defects or len(parsed.addresses) != 1 or str(parsed) != raw_value:
        return False
    address = parsed.addresses[0]
    # One conventional ASCII address; groups, comments, escaped/quoted local
    # parts, international addresses and other RFC forms are not this profile.
    local = address.username
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,63}", local) or local.endswith(".") or ".." in local:
        return False
    labels = address.domain.split(".")
    if len(labels) < 2 or not all(re.fullmatch(r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?", label) for label in labels):
        return False
    if not re.fullmatch(r"[A-Za-z]{2,63}", labels[-1]):
        return False
    if address.display_name and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 .'-]{0,79}", address.display_name):
        return False
    expected = f"{address.display_name} <{address.addr_spec}>" if address.display_name else address.addr_spec
    return raw_value == expected


def _canonical_date(value):
    if not re.fullmatch(r"[A-Z][a-z]{2}, [0-9]{2} [A-Z][a-z]{2} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} [+-][0-9]{4}", value):
        return False
    try:
        date = parsedate_to_datetime(value)
        return date.tzinfo is not None and format_datetime(date) == value
    except (ValueError, TypeError, OverflowError):
        return False


def inspect(raw):
    """Only plain ASCII 7-bit single-part fixtures qualify; no content fetching.
    Attachment/multipart/HTML always refuse; no attachment decoding/extraction."""
    if len(raw) > LIMIT:
        return {"status": "limit"}
    try:
        fields, raw_body, error = _header_lines(raw)
        if error:
            return {"status": error}
        msg = BytesParser(policy=policy.default.clone(raise_on_defect=True)).parsebytes(raw)
        if msg.defects or any(getattr(h, "defects", ()) for h in msg.values()):
            return {"status": "malformed-headers"}
        if msg.get_filename() is not None or msg.get_content_disposition() is not None:
            return {"status": "unsupported-mime-metadata"}
        if msg.is_multipart():
            return {"status": "multipart-refused", "directAttachmentCount": sum(p.get_content_disposition() == "attachment" for p in msg.iter_parts())}
        if msg.get_content_type() != "text/plain":
            return {"status": "unsupported-body-or-attachment"}
        # Exactly one canonical MIME-Version, plain type and 7-bit transfer
        # encoding declaration. No name/filename, extra MIME parameters,
        # encoded parameters, alternate charset or disposition normalization.
        if fields.get("mime-version") != "1.0" or not re.fullmatch(r'text/plain; charset="(?:us-ascii|utf-8)"', fields.get("content-type", "")):
            return {"status": "unsupported-mime-metadata"}
        if fields.get("content-transfer-encoding") != "7bit":
            return {"status": "unsupported-encoding"}
        if not all(_simple_address(fields[h.lower()], msg[h]) for h in ("From", "To")):
            return {"status": "unsupported-address"}
        if not _canonical_date(fields["date"]):
            return {"status": "unsupported-date"}
        if str(msg["Subject"]) != fields["subject"]:
            return {"status": "unsupported-header-normalization"}
        # Preserve only conventional printable 7-bit CRLF body lines. No
        # header-like reparsing, attachment or escape decoding is performed.
        if not raw_body.endswith(b"\r\n"):
            return {"status": "unsupported-text"}
        body_bytes = raw_body[:-2].split(b"\r\n")
        if not body_bytes or len(body_bytes) > 40 or any(not re.fullmatch(rb"[ -~]{1,160}", v) for v in body_bytes):
            return {"status": "unsupported-text"}
        body = [v.decode("ascii") for v in body_bytes]
        if msg.get_content().splitlines() != body:
            return {"status": "unsupported-text"}
        metadata = {h: fields[h.lower()] for h in HEADERS}
        return {"status": "eligible-synthetic-plain", "metadata": metadata, "body": body, "attachments": 0}
    except Exception:
        return {"status": "malformed-message"}


def selected_attachment_proof(confirmed):
    """Fixed internally built multipart specimen only. Represent the explicitly
    selected inert filename/declared type, never read attachment payload bytes."""
    if confirmed is not True:
        return {"status": "attachment-label-not-confirmed"}
    raw = synthetic("selected-attachment")
    if len(raw) > LIMIT:
        return {"status": "limit"}
    msg = BytesParser(policy=policy.default.clone(raise_on_defect=True)).parsebytes(raw)
    plain = inspect(synthetic("plain"))
    parts = list(msg.iter_parts())
    if (msg.get_content_type() != "multipart/mixed" or len(parts) != 2 or msg.defects
            or any(str(msg[h]) != plain["metadata"][h] for h in HEADERS)):
        return {"status": "unsupported-selected-attachment"}
    body, attachment = parts
    if (body.get_content_type() != "text/plain" or body.get_payload(decode=False).splitlines() != plain["body"]
            or attachment.get_content_disposition() != "attachment" or attachment.get_filename() != "note.txt"
            or attachment.get_content_type() != "text/plain" or attachment.is_multipart()):
        return {"status": "unsupported-selected-attachment"}
    return {"status": "eligible-synthetic-attachment-label", "metadata": plain["metadata"], "body": plain["body"],
            "attachments": 1, "selectedLabel": "note.txt", "declaredType": "text/plain", "contentIncluded": False}


if __name__ == "__main__":
    # No path, network input, access to email or attachment traversal accepted.
    kinds = ("plain", "attachment", "html", "alternate", "duplicate", "oversize",
             "mime-name", "mime-name-encoded", "filename", "duplicate-content-type",
             "duplicate-cte", "duplicate-mime", "encoded-subject", "folded-subject",
             "malformed-header", "bad-date", "wrong-weekday", "unknown-zone", "bad-address")
    result = {kind: inspect(synthetic(kind)) for kind in kinds}
    result["selected"] = selected_attachment_proof(True)
    result["unselected"] = selected_attachment_proof(False)
    receipt_dir = os.environ.get("PDF_STRUCTURED_PROOF_DIR")
    if receipt_dir and os.environ.get("PDF_TOOLS_STRUCTURED_RESEARCH") == "1":
        # Only the project-built source receipt, never arbitrary email bytes.
        target = Path(receipt_dir) / "selected-source.eml"
        target.write_bytes(synthetic("selected-attachment"))
    print(json.dumps(result, indent=2))
