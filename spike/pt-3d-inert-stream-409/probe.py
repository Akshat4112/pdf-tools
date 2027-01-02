"""Fixed synthetic metadata inventory, no 3D load/render/activation or stream decoding."""
import io
import json
from hashlib import sha256

import fitz
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject,
    IndirectObject, NameObject, NumberObject, StreamObject,
)


def n(key):
    return NameObject(key)


def arr(values):
    return ArrayObject([NumberObject(x) for x in values])


def fixture(mode):
    w = PdfWriter()
    page = w.add_blank_page(width=200, height=300)
    # This is deliberately not U3D or PRC model data.
    stream = DecodedStreamObject()
    stream.set_data(b"INVALID SYNTHETIC PLACEHOLDER -- NOT A 3D MODEL")
    stream[n("/Type")] = n("/3D")
    stream[n("/Subtype")] = n("/PRC" if mode == "prc" else "/U3D")
    if mode == "unknown":
        stream[n("/Subtype")] = n("/UnsupportedFixture")
    model_ref = w._add_object(
        DictionaryObject({n("/Type"): n("/3D")}) if mode == "nonstream" else stream
    )
    annot = DictionaryObject({
        n("/Type"): n("/Annot"), n("/Subtype"): n("/3D"),
        n("/Rect"): arr([10, 10, 100, 100]),
    })
    if mode != "missing":
        annot[n("/3DD")] = model_ref
    if mode == "auto":
        annot[n("/3DA")] = DictionaryObject({
            n("/A"): n("/PO"),  # Declaration only, never activated.
        })
    ar = w._add_object(annot)
    page[n("/Annots")] = ArrayObject([ar])
    b = io.BytesIO()
    w.write(b)
    return b.getvalue(), page.indirect_reference.idnum, ar.idnum


def inspect(raw, page_id):
    r = PdfReader(io.BytesIO(raw), strict=True)
    obj = IndirectObject(page_id, 0, r).get_object()
    refs = obj.raw_get("/Annots")
    assert isinstance(refs, ArrayObject) and len(refs) == 1
    ref = refs[0]  # ArrayObject iteration/access returns raw reference.
    assert isinstance(ref, IndirectObject)
    a = ref.get_object()
    assert a.get("/Subtype") == "/3D"
    result = {
        "annotation_xref": ref.idnum, "model_xref": None,
        "annotation_subtype": str(a.get("/Subtype")),
        "activation_declared": "/3DA" in a,
        "action_keys_declared": any(key in a for key in ("/A", "/AA")),
        "model_type": None, "model_subtype": None,
        "model_stream": False, "disposition": "refuse_3d_review",
    }
    if "/3DD" not in a:
        result["reason"] = "missing model declaration"
        return result
    model_ref = a.raw_get("/3DD")
    assert isinstance(model_ref, IndirectObject)
    model = model_ref.get_object()
    result["model_xref"] = model_ref.idnum
    result["model_stream"] = isinstance(model, StreamObject)
    if isinstance(model, DictionaryObject):
        result["model_type"] = str(model.get("/Type")) if "/Type" in model else None
        result["model_subtype"] = str(model.get("/Subtype")) if "/Subtype" in model else None
    if result["activation_declared"] or result["action_keys_declared"]:
        result["reason"] = "activation/action declaration; never execute"
    elif not result["model_stream"]:
        result["reason"] = "model declaration is not a stream"
    elif result["model_type"] != "/3D" or result["model_subtype"] not in ("/U3D", "/PRC"):
        result["reason"] = "unknown stream declaration"
    else:
        result["reason"] = "declared subtype only; model validity unverified"
    return result


def independent_verify(raw, page_id, expected):
    # Only open PDF and query raw xref dictionary keys. Do not load pages,
    # annotations, embedded streams, 3D libraries, or render anything.
    with fitz.open(stream=raw, filetype="pdf") as doc:
        typ, val = doc.xref_get_key(page_id, "Annots")
        aid = expected["annotation_xref"]
        assert typ == "array" and val == f"[{aid} 0 R]"
        assert doc.xref_get_key(aid, "Subtype") == ("name", "/3D")
        assert (doc.xref_get_key(aid, "3DA")[0] != "null") == expected["activation_declared"]
        assert any(doc.xref_get_key(aid, key)[0] != "null" for key in ("A", "AA")) == expected["action_keys_declared"]
        mid = expected["model_xref"]
        if mid is None:
            assert doc.xref_get_key(aid, "3DD")[0] == "null"
        else:
            assert doc.xref_get_key(aid, "3DD") == ("xref", f"{mid} 0 R")
            assert bool(doc.xref_is_stream(mid)) == expected["model_stream"]
            for key, field in (("Type", "model_type"), ("Subtype", "model_subtype")):
                typ, val = doc.xref_get_key(mid, key)
                assert (val if typ != "null" else None) == expected[field]
        return {"xref_dictionaries_verified": True}


def main():
    report = {"scope": "synthetic inert 3D metadata; not valid 3D review", "cases": {}}
    for mode in ("u3d", "prc", "missing", "unknown", "nonstream", "auto"):
        raw, page_id, _ = fixture(mode)
        out = inspect(raw, page_id)
        assert out["activation_declared"] == (mode == "auto")
        assert out["model_stream"] == (mode not in ("missing", "nonstream"))
        assert out["model_subtype"] == {
            "u3d": "/U3D", "prc": "/PRC", "unknown": "/UnsupportedFixture",
            "auto": "/U3D", "missing": None, "nonstream": None,
        }[mode]
        assert out["reason"] == {
            "u3d": "declared subtype only; model validity unverified",
            "prc": "declared subtype only; model validity unverified",
            "unknown": "unknown stream declaration",
            "auto": "activation/action declaration; never execute",
            "missing": "missing model declaration",
            "nonstream": "model declaration is not a stream",
        }[mode]
        verify = independent_verify(raw, page_id, out)
        assert out["disposition"] == "refuse_3d_review"
        report["cases"][mode] = {"sha256": sha256(raw).hexdigest(),
                                   "inventory": out, "independent": verify}
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
