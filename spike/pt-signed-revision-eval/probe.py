"""Fixed synthetic PDF/CMS integrity and revision probe, NOT a signing/verifier product.

Keys are generated in process memory, never saved or accepted as inputs. Temporary
certificates, PDFs and covered bytes are automatically removed. No network trust.
"""
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
import re
import subprocess
import tempfile

import pymupdf
from pypdf import PdfReader
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs7
from cryptography.x509.oid import NameOID

BASE_TEXT = b"SYNTHETIC SIGNED REVISION A"
MODIFIED_TEXT = b"SYNTHETIC SIGNED REVISION B"
CAPACITY = 8192
ROOT = Path(__file__).resolve().parents[2]

def test_chain(label):
    """Ephemeral CA + leaf, deliberately not a certificate for any real entity."""
    now = datetime.now(timezone.utc)
    ca_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    leaf_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    ca_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "SYNTHETIC TEST CA " + label)])
    leaf_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "SYNTHETIC TEST LEAF " + label)])
    def cert(subject, issuer, pub, signing_key, ca):
        return (x509.CertificateBuilder().subject_name(subject).issuer_name(issuer)
                .public_key(pub).serial_number(x509.random_serial_number())
                .not_valid_before(now - timedelta(days=1)).not_valid_after(now + timedelta(days=1))
                .add_extension(x509.BasicConstraints(ca=ca, path_length=0 if ca else None), critical=True)
                .add_extension(x509.KeyUsage(digital_signature=True, content_commitment=False,
                                             key_encipherment=False, data_encipherment=False,
                                             key_agreement=False, key_cert_sign=ca, crl_sign=ca,
                                             encipher_only=False, decipher_only=False), critical=True)
                .sign(signing_key, hashes.SHA256()))
    root = cert(ca_name, ca_name, ca_key.public_key(), ca_key, True)
    leaf = cert(leaf_name, ca_name, leaf_key.public_key(), ca_key, False)
    return root, leaf, leaf_key

def stream(text):
    body = b"BT /F1 14 Tf 50 700 Td (" + text + b") Tj ET\n"
    return b"<< /Length " + str(len(body)).encode() + b" >>\nstream\n" + body + b"endstream"

def pdf_template():
    marker = b"/ByteRange [0 " + b"1111111111 2222222222 3333333333]"
    signature = (b"<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached "
                 + marker + b" /Contents <" + b"0" * (CAPACITY * 2) + b"> >>")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R /AcroForm 5 0 R >>",
        b"<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
        b"/Resources << /Font << /F1 8 0 R >> >> /Annots [6 0 R] >>",
        stream(BASE_TEXT),
        b"<< /Fields [6 0 R] /SigFlags 3 >>",
        b"<< /Type /Annot /Subtype /Widget /FT /Sig /T (SyntheticSignature) "
        b"/Rect [0 0 0 0] /P 3 0 R /F 4 /V 7 0 R >>",
        signature,
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    pdf = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(pdf)
    pdf += b"xref\n0 9\n0000000000 65535 f \n"
    pdf += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    pdf += b"trailer\n<< /Size 9 /Root 1 0 R >>\nstartxref\n" + str(xref).encode() + b"\n%%EOF\n"
    prefix = b"/Contents "
    gap = bytes(pdf).index(prefix + b"<" + b"0" * (CAPACITY * 2)) + len(prefix)
    after = gap + CAPACITY * 2 + 2
    byte_range = f"/ByteRange [0 {gap:010d} {after:010d} {len(pdf)-after:010d}]".encode()
    assert len(marker) == len(byte_range)
    return bytes(pdf).replace(marker, byte_range), gap, after, xref

def sign_pdf(chain):
    root, leaf, key = chain
    pdf, gap, after, xref = pdf_template()
    content = pdf[:gap] + pdf[after:]
    der = (pkcs7.PKCS7SignatureBuilder().set_data(content)
           .add_signer(leaf, key, hashes.SHA256()).add_certificate(root)
           .sign(serialization.Encoding.DER, [pkcs7.PKCS7Options.Binary, pkcs7.PKCS7Options.DetachedSignature]))
    assert len(der) < CAPACITY
    result = pdf[:gap+1] + der.hex().upper().encode().ljust(CAPACITY*2, b"0") + pdf[after-1:]
    assert len(result) == len(pdf)
    return result, xref

def later_revision(pdf, prev_xref):
    offset = len(pdf)
    replacement = b"4 0 obj\n" + stream(MODIFIED_TEXT) + b"\nendobj\n"
    xref = offset + len(replacement)
    appendix = (replacement + b"xref\n4 1\n" + f"{offset:010d} 00000 n \n".encode()
                + b"trailer\n<< /Size 9 /Root 1 0 R /Prev " + str(prev_xref).encode()
                + b" >>\nstartxref\n" + str(xref).encode() + b"\n%%EOF\n")
    return pdf + appendix

def parse_der(padded):
    # Bound exact DER outer sequence and zero padding, not general ASN.1 validation.
    if len(padded) < 2 or padded[0] != 0x30:
        raise ValueError("CMS outer DER sequence missing")
    first = padded[1]
    if first < 128:
        header, length = 2, first
    else:
        count = first & 127
        if not 1 <= count <= 4 or len(padded) < 2 + count or padded[2] == 0:
            raise ValueError("Unsupported DER length")
        header, length = 2 + count, int.from_bytes(padded[2:2+count], "big")
        if length < 128:
            raise ValueError("Nonminimal DER length")
    end = header + length
    if end > len(padded) or any(padded[end:]):
        raise ValueError("Invalid DER envelope or padding")
    return padded[:end]

def extract(pdf):
    """Only the fixed single-signature/hex-gap fixture shape is evaluated."""
    reader = PdfReader(BytesIO(pdf), strict=True)
    fields = reader.get_fields() or {}
    signatures = [field for field in fields.values() if field.get("/FT") == "/Sig" and field.get("/V")]
    if not signatures:
        return None
    if len(signatures) != 1:
        raise ValueError("Unsupported fixture signature count")
    sig = signatures[0]["/V"].get_object()
    if sig["/SubFilter"] != "/adbe.pkcs7.detached":
        raise ValueError("Unsupported fixture subfilter")
    byte_range = list(sig["/ByteRange"])
    if len(byte_range) != 4 or any(not isinstance(n, int) or n < 0 for n in byte_range):
        raise ValueError("Invalid signature coverage")
    first, gap, after, suffix_len = byte_range
    end = after + suffix_len
    if not (first == 0 < gap < after <= end <= len(pdf)):
        raise ValueError("Invalid signature coverage")
    contents_gap = pdf[gap:after]
    if not re.fullmatch(rb"<[0-9A-Fa-f]+>", contents_gap):
        raise ValueError("Signature exclusion is not exactly one hex string")
    padded = bytes.fromhex(contents_gap[1:-1].decode("ascii"))
    parsed = sig["/Contents"]
    if padded != parsed.original_bytes:
        raise ValueError("Signature exclusion does not match PDF signature field")
    if not pdf[:end].rstrip().endswith(b"%%EOF"):
        raise ValueError("Coverage does not end at a signed PDF revision")
    # Confirm the pointed-to revision independently parses as a complete PDF;
    # reject an unrelated field or coverage read from only the latest revision.
    signed = PdfReader(BytesIO(pdf[:end]), strict=True)
    original_sig = (signed.get_fields() or {})["SyntheticSignature"]["/V"].get_object()
    if list(original_sig["/ByteRange"]) != byte_range or original_sig["/Contents"].original_bytes != padded:
        raise ValueError("Signature fields differ in original revision")
    return pdf[:gap] + pdf[after:end], parse_der(padded), end

def verify(pdf, work, anchor):
    digest = sha256(pdf).hexdigest()
    result = {"revocation": "Unknown (offline, no CRL/OCSP evidence)", "timestamp": "Not validated",
              "certificateTrust": "Not evaluated", "cryptographicIntegrity": "Not evaluated",
              "revisionStatus": "Not evaluated"}
    try:
        parts = extract(pdf)
    except ValueError as exc:
        result["cryptographicIntegrity"] = "Rejected fixture coverage/envelope"
        result["detail"] = str(exc)
        return result
    if parts is None:
        result["cryptographicIntegrity"] = "No signed field"
        return result
    content, cms, end = parts
    (work / "covered.bin").write_bytes(content)
    (work / "cms.der").write_bytes(cms)
    command = ["openssl", "cms", "-verify", "-binary", "-inform", "DER", "-in", str(work/"cms.der"),
               "-content", str(work/"covered.bin"), "-out", "/dev/null"]
    def run(extra):
        proc = subprocess.run(command + extra, capture_output=True, text=True, timeout=10)
        return proc.returncode
    integrity = run(["-noverify"])
    result["cryptographicIntegrity"] = "Verified detached CMS over signed bytes" if integrity == 0 else "FAILED signed bytes"
    result["integrityExitCode"] = integrity
    result["signedRevisionBytes"] = end
    result["fileBytes"] = len(pdf)
    result["revisionStatus"] = "Later bytes present; changes/permissions not certified" if end < len(pdf) else "Coverage ends at current file end"
    if integrity == 0:
        trust = run(["-CAfile", str(anchor), "-no-CApath", "-no-CAstore", "-purpose", "any"])
        result["certificateTrust"] = "Chains to explicit synthetic anchor only" if trust == 0 else "Does not chain to explicit synthetic anchor"
        result["fixtureAnchorExitCode"] = trust
    assert sha256(pdf).hexdigest() == digest
    return result

def render_check(pdf, text):
    with pymupdf.open(stream=pdf, filetype="pdf") as doc:
        assert not doc.is_repaired
        assert text.decode() in doc[0].get_text()
        assert doc[0].get_pixmap().width > 0
    assert text.decode() in PdfReader(BytesIO(pdf), strict=True).pages[0].extract_text()

def main():
    known = test_chain("A")
    unrelated = test_chain("B")
    signed, xref = sign_pdf(known)
    unknown, _ = sign_pdf(unrelated)
    tampered = signed.replace(BASE_TEXT, MODIFIED_TEXT)
    later = later_revision(signed, xref)
    bad_range = re.sub(rb"/ByteRange \[0 ", b"/ByteRange [1 ", signed, count=1)
    unsigned = (ROOT / "fixtures/pdf/F-009-signed-marker.pdf").read_bytes()
    assert len(tampered) == len(signed) == len(bad_range)
    render_check(signed, BASE_TEXT)
    render_check(unknown, BASE_TEXT)
    render_check(tampered, MODIFIED_TEXT)
    render_check(later, MODIFIED_TEXT)
    assert later.startswith(signed)
    with tempfile.TemporaryDirectory(prefix="synthetic-cms-") as dirname:
        work = Path(dirname)
        anchor = work / "synthetic-root.pem"
        anchor.write_bytes(known[0].public_bytes(serialization.Encoding.PEM))
        reports = {key: verify(pdf, work, anchor) for key, pdf in {
            "pristine": signed, "coveredByteTampered": tampered, "laterRevision": later,
            "unrelatedChain": unknown, "malformedByteRange": bad_range, "visualMarker": unsigned,
        }.items()}
    assert reports["pristine"]["integrityExitCode"] == reports["pristine"]["fixtureAnchorExitCode"] == 0
    assert reports["coveredByteTampered"]["integrityExitCode"] != 0
    assert reports["laterRevision"]["integrityExitCode"] == reports["laterRevision"]["fixtureAnchorExitCode"] == 0
    assert reports["laterRevision"]["signedRevisionBytes"] == len(signed) < len(later)
    assert reports["unrelatedChain"]["integrityExitCode"] == 0 and reports["unrelatedChain"]["fixtureAnchorExitCode"] != 0
    assert reports["malformedByteRange"]["cryptographicIntegrity"] == "Rejected fixture coverage/envelope"
    assert reports["visualMarker"]["cryptographicIntegrity"] == "No signed field"
    assert all(r["revocation"].startswith("Unknown") for r in reports.values())
    print(json.dumps({"syntheticOnly": True, "openssl": subprocess.check_output(["openssl","version"], text=True).strip(),
                      "results": reports, "independentReadback": "PyMuPDF and pypdf confirm page A/B text; later revision preserves all signed bytes"}, indent=2))

if __name__ == "__main__":
    main()
