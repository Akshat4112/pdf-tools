"""Synthetic-only DEFLATE quota/selection feasibility; no extraction or converter."""
import io
import json
import re
import struct
import warnings
import zipfile
import zlib
from hashlib import sha256

from PIL import Image

MAX_ARCHIVE=256*1024
MAX_ENTRY=32*1024
MAX_TOTAL=96*1024
MAX_COUNT=16
MAX_RATIO=64
MAX_NAME=60
PLAIN=re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,59}\Z",re.ASCII)
RESERVED_DEVICES={"con","prn","aux","nul",*("com"+str(i) for i in range(10)),*("lpt"+str(i) for i in range(10))}
ZIP_MARKERS=(b"PK\x03\x04",b"PK\x01\x02",b"PK\x05\x06",b"PK\x07\x08",b"PK\x06\x06",b"PK\x06\x07")
CL=struct.Struct("<4s6H3I5H2I")
LH=struct.Struct("<4s5H3I2H")
EOCD=struct.Struct("<4s4H2IH")


def require(ok, message):
    if not ok:
        raise ValueError(message)


def png(color):
    data=io.BytesIO()
    Image.new("RGB",(4,3),color).save(data,"PNG")
    return data.getvalue()


def authored_archive(rows, method=zipfile.ZIP_DEFLATED):
    buf=io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", UserWarning) # intentional duplicate fixture
        with zipfile.ZipFile(buf,"w",compression=method,allowZip64=False) as archive:
            for name,payload in rows:
                zi=zipfile.ZipInfo(name,date_time=(2026,1,1,0,0,0))
                zi.compress_type=method
                zi.create_system=3
                zi.external_attr=0o100600<<16
                archive.writestr(zi,payload)
    return buf.getvalue()


def basic_rows():
    return [("Beta.png",png((0,100,200))),("notes.txt",b"inert synthetic note"),
            ("Alpha.png",png((200,100,0)))]


def patch_sizes(raw, declared=None, crc=None, method=None, flags=None):
    """Alter metadata only in freshly generated synthetic bytes, no external archive."""
    raw=bytearray(raw)
    cd=raw.rfind(b"PK\x01\x02")
    require(cd>0,"fixture central")
    local=struct.unpack_from("<I",raw,cd+42)[0]
    if declared is not None:
        struct.pack_into("<I",raw,cd+24,declared)
        struct.pack_into("<I",raw,local+22,declared)
    if crc is not None:
        struct.pack_into("<I",raw,cd+16,crc)
        struct.pack_into("<I",raw,local+14,crc)
    if method is not None:
        struct.pack_into("<H",raw,cd+10,method)
        struct.pack_into("<H",raw,local+8,method)
    if flags is not None:
        struct.pack_into("<H",raw,cd+8,flags)
        struct.pack_into("<H",raw,local+6,flags)
    return bytes(raw)


def preflight(raw):
    """Metadata preflight before any payload decompression; flat fixture profile."""
    require(isinstance(raw,bytes) and EOCD.size<=len(raw)<=MAX_ARCHIVE,"archive input limit")
    end=len(raw)-EOCD.size
    sig,disk,central_disk,local_n,n,cd_size,cd_offset,comment=EOCD.unpack_from(raw,end)
    require(sig==b"PK\x05\x06" and disk==central_disk==comment==0 and local_n==n
            and cd_offset+cd_size==end,"unsupported archive structure")
    require(0<n<=MAX_COUNT,"entry count limit")
    out=[]; seen=set(); total=0; pos=cd_offset
    for _ in range(n):
        require(pos+CL.size<=end,"central bounds")
        (sig,made,needed,flags,method,mtime,mdate,crc,compressed,declared,namelen,extra,comment,
         disk,internal,external,offset)=CL.unpack_from(raw,pos)
        require(sig==b"PK\x01\x02" and needed<=20 and disk==0 and extra==comment==flags==0,
                "unsupported central flags/format")
        require(method in (0,8),"unsupported compression")
        require(0<namelen<=MAX_NAME and pos+CL.size+namelen<=end,"name length")
        name=raw[pos+CL.size:pos+CL.size+namelen]
        pos+=CL.size+namelen
        require(name.isascii(),"name encoding unsupported")
        name=name.decode("ascii")
        require(PLAIN.fullmatch(name) is not None and not name.endswith("."),"unsafe/nested path")
        # A device name remains reserved even with extra extensions. Refuse
        # rather than silently produce a platform-unsafe planned output name.
        require(name.lower().split(".",1)[0] not in RESERVED_DEVICES,"reserved device name")
        require(name.lower() not in seen,"duplicate/case-collision name")
        require(not name.lower().endswith((".zip",".jar",".docx",".odt",".epub",".tar",".gz")),"nested archive name")
        require((external>>16)&0o170000==0o100000 and not (external&0x10),
                "nonregular or contradictory directory metadata")
        seen.add(name.lower())
        require(0<declared<=MAX_ENTRY and 0<compressed<=MAX_ENTRY,"declared member limit")
        total+=declared
        require(total<=MAX_TOTAL,"declared aggregate limit")
        require(method!=0 or declared==compressed,"stored size mismatch")
        require(declared<=compressed*MAX_RATIO,"declared expansion ratio")
        require(offset+LH.size<=cd_offset,"local bounds")
        (lsig,lneed,lflags,lmethod,lmtime,lmdate,lcrc,lcompressed,ldeclared,ln,le)=LH.unpack_from(raw,offset)
        require(lsig==b"PK\x03\x04" and (lneed,lflags,lmethod,lmtime,lmdate,lcrc,lcompressed,ldeclared,ln,le)
                ==(needed,flags,method,mtime,mdate,crc,compressed,declared,namelen,0),"local/central field disagreement")
        start=offset+LH.size+ln
        require(start<=cd_offset and raw[offset+LH.size:start]==name.encode("ascii"),"local/central name disagreement")
        stop=start+compressed
        require(stop<=cd_offset,"member payload bounds")
        out.append({"name":name,"method":method,"compressed":compressed,"declared":declared,
                    "crc":crc,"offset":offset,"start":start,"end":stop})
    require(pos==end,"central directory trailing bytes")
    # Refuse overlaps, duplicate offsets, gaps, prepended data, descriptor records.
    cursor=0
    for entry in sorted(out,key=lambda e:e["offset"]):
        require(entry["offset"]==cursor,"overlap/gap/local order unsupported")
        cursor=entry["end"]
    require(cursor==cd_offset,"local/central gap")
    return out


def bounded_payload(raw, entry, remaining):
    """Enforce actual byte budgets, not only declared sizes. No filesystem writes."""
    cap=min(MAX_ENTRY,remaining,entry["declared"],entry["compressed"]*MAX_RATIO)
    inp=raw[entry["start"]:entry["end"]]
    if entry["method"]==0:
        data=inp
    else:
        dec=zlib.decompressobj(-zlib.MAX_WBITS)
        chunks=[]
        size=0
        # Tiny increments with hard limit on emitted bytes per call; never flush
        # after an over-limit, never loop through unconsumed_tail.
        for start in range(0,len(inp),64):
            chunk=dec.decompress(inp[start:start+64], cap-size+1)
            size+=len(chunk)
            require(size<=cap and not dec.unconsumed_tail,"actual decompressed limit")
            chunks.append(chunk)
            require(not dec.unused_data,"trailing compressed bytes")
        require(dec.eof,"incomplete deflate stream")
        data=b"".join(chunks)
    require(len(data)<=cap and len(data)==entry["declared"],"actual size mismatch")
    require(zlib.crc32(data)==entry["crc"],"CRC mismatch")
    # Scan only the already bounded payload for known ZIP structural marker
    # bytes anywhere, not just at offset zero. This also refuses an appended
    # ZIP and may conservatively reject coincidental marker bytes.
    require(not any(marker in data for marker in ZIP_MARKERS),"embedded ZIP signature")
    return data


def inventory(raw):
    entries=preflight(raw)
    members=[]
    used=0
    for entry in entries:
        data=bounded_payload(raw,entry,MAX_TOTAL-used)
        used+=len(data)
        # Admission category only. This probe cannot approve image decoding or
        # conversion; the prior separately verified fixed image-engine receipt
        # is the only actual conversion evidence.
        candidate=(entry["name"].lower().endswith(".png") and data.startswith(b"\x89PNG\r\n\x1a\n"))
        members.append({"name":entry["name"],"bytes":len(data),"method":entry["method"],
                        "payload_sha256":sha256(data).hexdigest(),
                        "eligibility":"synthetic-png-candidate" if candidate else "not-offered"})
    return {"source_sha256":sha256(raw).hexdigest(),"members":members,"delivery":"separate-only: plan, no conversion"}


def select(raw, source_sha, names, mode):
    report=inventory(raw)
    require(source_sha==report["source_sha256"],"stale source")
    require(mode=="separate","explicit merge not supported")
    require(isinstance(names,list) and 0<len(names)<=MAX_COUNT and len(set(names))==len(names),"selection count/duplicates")
    candidates={m["name"] for m in report["members"] if m["eligibility"]=="synthetic-png-candidate"}
    require(all(x in candidates for x in names),"unknown or unsupported selection")
    require(len({x.rsplit(".",1)[0].lower() for x in names})==len(names),"output basename collision")
    return {"ordered_members":names,"planned_outputs":[x.rsplit(".",1)[0]+".pdf" for x in names]}


def independent_verify(raw, rows, report):
    # Independent standard library ZIP reader, only valid invented positives.
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        assert archive.testzip() is None
        assert archive.namelist()==[name for name,_ in rows]
        for (name,data),entry in zip(rows,report["members"]):
            independent_bytes=archive.read(name)
            assert independent_bytes==data
            assert entry["payload_sha256"]==sha256(independent_bytes).hexdigest()
            assert entry["bytes"]==len(independent_bytes)
            if name.endswith(".png"):
                with Image.open(io.BytesIO(independent_bytes)) as im:
                    assert im.size==(4,3) and im.mode=="RGB"
                    assert im.getpixel((0,0)) == ((0,100,200) if name=="Beta.png" else (200,100,0))


def main():
    report={"scope":"synthetic-only bounded raw DEFLATE inventory and ordering plan; no PDF outputs","positive":{},"refusals":{}}
    rows=basic_rows()
    for mode,method in (("stored",zipfile.ZIP_STORED),("deflate",zipfile.ZIP_DEFLATED)):
        raw=authored_archive(rows,method)
        inv=inventory(raw)
        independent_verify(raw,rows,inv)
        selected=select(raw,inv["source_sha256"],["Alpha.png","Beta.png"],"separate")
        assert selected["planned_outputs"]==["Alpha.pdf","Beta.pdf"]
        assert [x["eligibility"] for x in inv["members"]]==["synthetic-png-candidate","not-offered","synthetic-png-candidate"]
        report["positive"][mode]={"inventory":inv,"selection":selected,"independent_payloads_and_pixels":True}
    compressed=authored_archive([("small.txt",bytes(range(256))*10)])
    mismatch=bytearray(compressed)
    struct.pack_into("<I",mismatch,22,100) # local size only
    offset=bytearray(authored_archive(rows))
    end=len(offset)-EOCD.size
    cd=EOCD.unpack_from(offset,end)[6]
    second=cd+CL.size+len(rows[0][0])
    struct.pack_into("<I",offset,second+42,0) # duplicate local reference
    directory=bytearray(authored_archive([("odd.png",png((1,2,3)))]))
    cd=EOCD.unpack_from(directory,len(directory)-EOCD.size)[6]
    ext=struct.unpack_from("<I",directory,cd+38)[0]
    struct.pack_into("<I",directory,cd+38,ext|0x10)
    # A true benign PNG followed by a valid tiny authored ZIP is independently
    # recognizable as both formats; no recursive read or extraction is needed.
    appended=png((8,9,10))+authored_archive([("inside.txt",b"inert")])
    assert zipfile.is_zipfile(io.BytesIO(appended))
    with Image.open(io.BytesIO(appended)) as im:
        assert im.getpixel((0,0))==(8,9,10)
    signature_only=authored_archive([("misnamed.png",b"not an image"),("data.txt",png((8,9,10)))])
    excluded=inventory(signature_only)
    assert all(x["eligibility"]=="not-offered" for x in excluded["members"])
    report["nonoffered_type_controls"]=excluded
    bad={
        "count":authored_archive([(f"x{i}.txt",b"x") for i in range(17)]),
        "input_limit":b"x"*(MAX_ARCHIVE+1),
        "member_limit":authored_archive([("large.txt",b"x"*(MAX_ENTRY+1))]),
        "aggregate":authored_archive([(f"x{i}.txt",bytes(range(256))*128) for i in range(4)],zipfile.ZIP_STORED),
        "ratio":authored_archive([("ratio.txt",b"x"*4096)]),
        "traversal":authored_archive([("../x.png",b"x")]),
        "absolute":authored_archive([("/x.png",b"x")]),
        "nested_path":authored_archive([("dir/x.png",b"x")]),
        "duplicate":authored_archive([("x.png",b"x"),("x.png",b"y")]),
        "case_collision":authored_archive([("x.png",b"x"),("X.PNG",b"y")]),
        "nested_ext":authored_archive([("inner.zip",b"x")]),
        "nested_signature":authored_archive([("fake.png",authored_archive([("n.txt",b"x")]))]),
        "appended_zip_signature":authored_archive([("appended.png",appended)]),
        "dos_directory_contradiction":bytes(directory),
        "reserved_con":authored_archive([("CON.png",png((1,2,3)))]),
        "reserved_nul":authored_archive([("NUL.png",png((1,2,3)))]),
        "reserved_aux":authored_archive([("AUX.png",png((1,2,3)))]),
        "reserved_lpt1":authored_archive([("LPT1.png",png((1,2,3)))]),
        "reserved_prn_multi_extension":authored_archive([("prn.extra.png",png((1,2,3)))]),
        "reserved_com9_casefold":authored_archive([("cOm9.png",png((1,2,3)))]),
        "reserved_com0_app_policy":authored_archive([("COM0.png",png((1,2,3)))]),
        "reserved_lpt0_app_policy":authored_archive([("LPT0.png",png((1,2,3)))]),
        "forged_size":patch_sizes(compressed,declared=100),
        "forged_larger_size":patch_sizes(compressed,declared=3000),
        "local_size_mismatch":bytes(mismatch),
        "duplicate_local_offset":bytes(offset),
        "crc":patch_sizes(compressed,crc=0),
        "compression":patch_sizes(compressed,method=99),
        "encryption_flag":patch_sizes(compressed,flags=1),
        "truncated":compressed[:-1],
    }
    for case,raw in bad.items():
        try:
            inventory(raw)
        except (ValueError,zlib.error) as exc:
            report["refusals"][case]=str(exc)
        else:
            raise AssertionError(f"unexpected admission {case}")
    raw=authored_archive(rows)
    sha=sha256(raw).hexdigest()
    for case,src,chosen,mode in (("stale","0"*64,["Alpha.png"],"separate"),
                                  ("merge",sha,["Alpha.png"],"merge"),
                                  ("unsupported",sha,["notes.txt"],"separate"),
                                  ("unknown",sha,["unknown.png"],"separate"),
                                  ("duplicate_selection",sha,["Alpha.png","Alpha.png"],"separate")):
        try:
            select(raw,src,chosen,mode)
        except ValueError as exc:
            report["refusals"][case]=str(exc)
        else:
            raise AssertionError(case)
    print(json.dumps(report,indent=2,sort_keys=True))


if __name__=="__main__":
    main()
