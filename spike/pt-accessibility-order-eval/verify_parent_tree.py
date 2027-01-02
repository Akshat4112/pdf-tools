"""Research-only, fixed synthetic PDF ParentTree reciprocal-association probe.

Never accepts a document path or external bytes. Not a PDF/UA validator.
"""
import json
import re
import sys

import fitz


REF = r"([1-9][0-9]*) 0 R"
SENTINEL = "PRIVATE_SYNTHETIC_PROBE_392"


def source(kind):
    """Build small deterministic PDF 1.7 fixtures with real marked content."""
    nums = {
        "matching": "0 [7 0 R 8 0 R] 1 [9 0 R]",
        "missing": "0 [7 0 R null] 1 [9 0 R]",
        "missing-page": "0 [7 0 R 8 0 R]",
        "swapped": "0 [8 0 R 7 0 R] 1 [9 0 R]",
        "cross-page": "0 [9 0 R 8 0 R] 1 [9 0 R]",
        "extra": "0 [7 0 R 8 0 R 7 0 R] 1 [9 0 R]",
        "duplicate-key": "0 [7 0 R 8 0 R] 0 [9 0 R]",
        "unknown-owner": "0 [10 0 R 8 0 R] 1 [9 0 R]",
        "nested-number-tree": "",
        "untagged": "",
    }[kind]
    tagged = kind != "untagged"
    stream1 = b"/P <</MCID 0>> BDC 1 1 20 20 re f EMC\n/P <</MCID 1>> BDC 30 30 20 20 re f EMC"
    stream2 = b"/P <</MCID 0>> BDC 5 5 20 20 re f EMC"
    def stream(data):
        return f"<< /Length {len(data)} >>\nstream\n".encode() + data + b"\nendstream"
    cat = "<< /Type /Catalog /Pages 2 0 R"
    if tagged:
        cat += " /MarkInfo << /Marked true >> /StructTreeRoot 6 0 R"
    me = lambda key, content: (
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100]"
        f" /Resources << >> /Contents {content} 0 R"
        + (f" /StructParents {key}" if tagged else "") + " >>"
    )
    objs = [
        cat + " >>",
        "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        me(0, 5), me(1, 11),
        stream(stream1),
        "<< /Type /StructTreeRoot /K [7 0 R 8 0 R 9 0 R] /ParentTree 10 0 R >>",
        f"<< /Type /StructElem /S /P /P 6 0 R /Pg 3 0 R /K 0 /Alt ({SENTINEL}) >>",
        "<< /Type /StructElem /S /P /P 6 0 R /Pg 3 0 R /K 1 >>",
        "<< /Type /StructElem /S /P /P 6 0 R /Pg 4 0 R /K 0 >>",
        ("<< /Kids [12 0 R] >>" if kind == "nested-number-tree" else f"<< /Nums [{nums}] >>"),
        stream(stream2),
        "<< /Nums [0 [7 0 R 8 0 R] 1 [9 0 R]] /Limits [0 1] >>",
    ]
    # No structure objects or MCIDs on the untagged control.
    if not tagged:
        objs[4] = stream(b"1 1 20 20 re f")
        objs[10] = stream(b"5 5 20 20 re f")
        for i in [5, 6, 7, 8, 9, 11]:
            objs[i] = "<< >>"
    data = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n"
    offsets = []
    for i, body in enumerate(objs, 1):
        offsets.append(len(data))
        data += f"{i} 0 obj\n".encode()
        data += body.encode() if isinstance(body, str) else body
        data += b"\nendobj\n"
    xref_offset = len(data)
    data += f"xref\n0 {len(objs)+1}\n0000000000 65535 f \n".encode()
    for offset in offsets:
        data += f"{offset:010d} 00000 n \n".encode()
    return data + (
        f"trailer\n<< /Size {len(objs)+1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n"
    ).encode()


def probe(kind):
    """Read only the fixed generated fixtures, not arbitrary supplied PDFs."""
    data = source(kind)
    def result(status, **counts):
        return {"status": status, **counts}

    with fitz.open(stream=data, filetype="pdf") as doc:
        def key(ref, name, typ):
            t, val = doc.xref_get_key(ref, name)
            if t != typ or len(val) > 1024:
                raise ValueError("unsupported fixed fixture shape")
            return val

        def reference(ref, name):
            m = re.fullmatch(REF, key(ref, name, "xref"))
            if not m:
                raise ValueError("unsupported reference")
            return int(m[1])

        def refs(array):
            body = array.removeprefix("[").removesuffix("]")
            if not re.fullmatch(rf"(?:\s*{REF}\s*)+", body):
                raise ValueError("unsupported structure array")
            return [int(x) for x in re.findall(REF, body)]

        if doc.is_repaired or doc.page_count != 2 or doc.xref_length() != 13:
            return result("unsupported")
        page_refs = {page.xref: page for page in doc}
        catalog = doc.pdf_catalog()
        if doc.xref_get_key(catalog, "StructTreeRoot")[0] == "null":
            return result("not-declared")
        try:
            root = reference(catalog, "StructTreeRoot")
            tree = reference(root, "ParentTree")
            owners = refs(key(root, "K", "array"))
            if len(set(owners)) != len(owners) or len(owners) > 8:
                raise ValueError("unsupported owners")
            if key(root, "Type", "name") != "/StructTreeRoot":
                raise ValueError("unexpected root type")
            expected = {}
            namespace = {}
            for page_ref in page_refs:
                namespace[page_ref] = int(key(page_ref, "StructParents", "int"))
            if len(set(namespace.values())) != len(namespace):
                raise ValueError("duplicate page key")
            for owner in owners:
                if key(owner, "Type", "name") != "/StructElem" or reference(owner, "P") != root:
                    raise ValueError("unsupported owner")
                page = reference(owner, "Pg")
                index = int(key(owner, "K", "int"))
                if page not in namespace or not 0 <= index < 8:
                    raise ValueError("unsupported page or index")
                slot = namespace[page], index
                if slot in expected:
                    raise ValueError("duplicate slot")
                expected[slot] = owner

            # Confirm that generated marked-content references really occur in the
            # page streams. This is only the deliberately simple fixture grammar.
            for page_ref, page in page_refs.items():
                actual = [int(x) for x in re.findall(rb"/MCID\s+([0-9]+)", page.read_contents())]
                declared = [idx for ns, idx in expected if ns == namespace[page_ref]]
                if len(actual) != len(set(actual)) or set(actual) != set(declared):
                    raise ValueError("marked-content reference disagreement")

            if doc.xref_get_key(tree, "Kids")[0] != "null":
                raise ValueError("nested number tree is out of scope")
            nums = key(tree, "Nums", "array")[1:-1]
            pattern = re.compile(r"\s*([0-9]+)\s*\[([^\[\]]*)\]\s*")
            pos = 0
            seen = set()
            observed = {}
            while pos < len(nums):
                m = pattern.match(nums, pos)
                if not m:
                    raise ValueError("unsupported number tree")
                ns = int(m[1])
                if ns in seen or ns not in namespace.values():
                    raise ValueError("duplicate or unknown page key")
                seen.add(ns)
                slots = m[2].strip()
                if slots and not re.fullmatch(rf"(?:\s*(?:{REF}|null)\s*)+", slots):
                    raise ValueError("unsupported slot type")
                values = re.findall(rf"({REF}|null)", slots)
                if len(values) > 8:
                    raise ValueError("slot bound")
                for i, (token, owner) in enumerate(values):
                    if token != "null":
                        if int(owner) not in owners:
                            raise ValueError("unknown owner")
                        observed[ns, i] = int(owner)
                pos = m.end()
            return result(
                "compared",
                matched=sum(observed.get(slot) == owner for slot, owner in expected.items()),
                missing=sum(slot not in observed for slot in expected),
                mismatched=sum(slot in observed and observed[slot] != owner for slot, owner in expected.items()),
                unexpected=sum(slot not in expected for slot in observed),
                marked_content_verified=True,
            )
        except (ValueError, RuntimeError):
            return result("unsupported")


def main():
    expectations = {
        "matching": (3, 0, 0, 0),
        "missing": (2, 1, 0, 0),
        "missing-page": (2, 1, 0, 0),
        "swapped": (1, 0, 2, 0),
        "cross-page": (2, 0, 1, 0),
        "extra": (3, 0, 0, 1),
        "duplicate-key": "unsupported",
        "unknown-owner": "unsupported",
        "nested-number-tree": "unsupported",
        "untagged": "not-declared",
    }
    receipt = {}
    for kind, expected in expectations.items():
        report = probe(kind)
        if isinstance(expected, tuple):
            counts = tuple(report[k] for k in ("matched", "missing", "mismatched", "unexpected"))
            if report["status"] != "compared" or counts != expected or not report["marked_content_verified"]:
                raise AssertionError(f"{kind}: {report}")
        elif report != {"status": expected}:
            raise AssertionError(f"{kind}: {report}")
        receipt[kind] = report
    output = json.dumps(receipt, sort_keys=True)
    if SENTINEL in output:
        raise AssertionError("unexpected document-supplied value")
    print(output)
    print(f"{len(receipt)} synthetic fixture checks passed (PyMuPDF {fitz.VersionBind})")


if __name__ == "__main__":
    if len(sys.argv) != 1:
        sys.exit("Fixed synthetic fixtures only; no arguments accepted.")
    main()
