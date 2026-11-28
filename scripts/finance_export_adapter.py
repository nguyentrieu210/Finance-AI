#!/usr/bin/python3
"""Fenced local export adapter. Requires a private artifact root and isolated service.
No database credentials, network requests, or untrusted command arguments.
"""
import argparse
import copy
import datetime
import decimal
import shutil
import hashlib
import io
import json
import os
import pathlib
import posixpath
import re
import stat
import subprocess
import sys
import tempfile
import uuid
import zipfile
import xml.etree.ElementTree as ET

LIMIT = 100 * 1024 * 1024
PLACEHOLDER = re.compile(r"\{\{([A-Za-z][A-Za-z0-9_.]{0,127})(?:\|(decimal_vi|date_vi|money_vnd))?\}\}")
def require(ok):
    if not ok:
        raise ValueError("invalid render material or template")

def private(path):
    st = path.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_mode & 0o077 == 0)

def put(path, data):
    require(0 < len(data) <= LIMIT)
    with path.open("xb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())

def xml_root(data):
    # Reject UTF-16/32, non-UTF-8 declarations, NUL and DTD/entity syntax before parsing.
    # Otherwise a byte-pattern filter could miss encoded entity declarations.
    text = data.decode("utf-8-sig", errors="strict")
    require("\x00" not in text and "<!DOCTYPE" not in text.upper() and "<!ENTITY" not in text.upper())
    declaration = re.match(r"^\s*<\?xml[^?]*encoding\s*=\s*['\"]([^'\"]+)['\"]", text, re.IGNORECASE)
    require(declaration is None or declaration.group(1).lower() in ("utf-8", "utf8"))
    return ET.fromstring(text)


def relationship_target(name, target, members):
    require(isinstance(target, str) and target and len(target) <= 1024)
    require(not any(ch in target for ch in ("\\", ":", "%", "?", "#", "\x00")))
    if target.startswith("/"):
        resolved = posixpath.normpath(target.lstrip("/"))
    else:
        # _rels/.rels is rooted at package root; sibling part relationship
        # files are rooted at the directory containing the source part.
        parent = posixpath.dirname(posixpath.dirname(name))
        resolved = posixpath.normpath(posixpath.join(parent, target))
    require(not resolved.startswith("../") and resolved != ".." and resolved in members)


def deterministic_entry(name, data, archive, compression=zipfile.ZIP_DEFLATED):
    entry = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
    entry.compress_type = compression
    entry.create_system = 3
    entry.external_attr = 0o600 << 16
    archive.writestr(entry, data)


def formatted(value, mode):
    require(isinstance(value,str) and len(value)<=16384)
    if mode is None:
        return value
    if mode=="date_vi":
        require(re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}",value) is not None)
        return datetime.date.fromisoformat(value).strftime("%d/%m/%Y")
    require(mode in ("decimal_vi","money_vnd"))
    # Decimal string only; no float conversion, implicit rounding, currency
    # conversion or scientific notation. Preserve all significant fraction digits.
    require(re.fullmatch(r"-?(?:0|[1-9][0-9]{0,19})(?:\.[0-9]{1,8})?",value) is not None)
    number=decimal.Decimal(value)
    if mode=="money_vnd":
        require(number==number.to_integral_value())
        return format(number.quantize(decimal.Decimal(1)),",f").replace(",",".")+" VND"
    return format(number,",f").replace(",","_").replace(".",",").replace("_",".")


def replace_text(text, values):
    def replace(m):
        key=m.group(1)
        require(key in values)
        if m.group(2)=="money_vnd":
            require(values.get(key+".currency")=="VND")
        return formatted(values[key],m.group(2))
    result=PLACEHOLDER.sub(replace,text)
    require("{{" not in result and "}}" not in result)
    return result


def mapping_values(material):
    values={}
    ambiguous=set()
    for field in material["fields"]:
        key,value=field["path"],field["value"]
        require(isinstance(key,str) and isinstance(value,str) and len(value)<=16384 and field["evidence"])
        require(not key.startswith(("form.","declared.","document.")))
        if key in values:
            ambiguous.add(key)
        else:
            values[key]=value
    for key in ambiguous:
        values.pop(key,None)
    # A form key may alias only an unambiguous verified source path in the
    # sealed schema. Never use a declaration as a substitute for evidence.
    form=material.get("form",{})
    fields=form.get("fields",[])
    require(isinstance(fields,list) and len(fields)<=256)
    keys=set()
    for field in fields:
        key=field["key"]
        require(isinstance(key,str) and re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}",key) is not None and key not in keys)
        keys.add(key)
        path=field.get("source_path")
        if path in values:
            values["form."+key]=values[path]
            if path+".currency" in values:
                values["form."+key+".currency"]=values[path+".currency"]
    # Declaration rendering uses a visibly marked namespace and never
    # supplies formatting directives that could remove the qualification.
    assertions=material.get("form_assertions")
    if assertions is not None:
        require(assertions["verified"] is False and isinstance(assertions["values"],dict))
        for key,value in assertions["values"].items():
            require(key in keys)
            if isinstance(value,str):
                label=value
            elif isinstance(value,bool):
                label="Có" if value else "Không"
            elif isinstance(value,dict) and set(value)=={"amount","currency"}:
                require(isinstance(value["amount"],str) and isinstance(value["currency"],str))
                label=value["amount"]+" "+value["currency"]
            else:
                raise ValueError("invalid declared value")
            require(len(label)<=16384)
            values["declared."+key]="[Chưa xác minh] "+label
    return values


WORD="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
def word(name):
    return "{"+WORD+"}"+name


def document_rows(material):
    docs=material["documents"]
    require(isinstance(docs,list) and len(docs)<=64)
    seen=set()
    rows=[]
    for doc in sorted(docs,key=lambda x:x["id"]):
        key=str(uuid.UUID(doc["id"]))
        require(key not in seen and type(doc["bytes"]) is int and doc["bytes"]>0)
        require(re.fullmatch(r"[0-9a-f]{64}",doc["sha256"]) is not None)
        seen.add(key)
        rows.append({"document.number":str(len(rows)+1),"document.id":key,
                     "document.kind":doc["kind"],"document.sha256":doc["sha256"],
                     "document.bytes":str(doc["bytes"]),"document.mime":doc["mime"]})
    return rows


def expand_document_tables(node, rows):
    # Explicit repeat-row convention in DOCX only. The first row is a
    # static header and repeats across pages. Prevent nested expansion.
    for table in list(node.iter(word("tbl"))):
        direct=table.findall(word("tr"))
        repeat=[row for row in direct if any("{{document." in (e.text or "") for e in row.iter())]
        if not repeat:
            continue
        require(len(repeat)==1 and len(direct)>=2 and repeat[0] is not direct[0])
        row=repeat[0]
        require(not any(True for _ in row.iter(word("tbl"))))
        require(0<len(rows)<=64)
        header=direct[0].find(word("trPr"))
        if header is None:
            header=ET.Element(word("trPr"))
            direct[0].insert(0,header)
        if header.find(word("tblHeader")) is None:
            ET.SubElement(header,word("tblHeader"))
        props=row.find(word("trPr"))
        if props is not None:
            require(props.find(word("tblHeader")) is None)
        at=list(table).index(row)
        table.remove(row)
        for item in rows:
            clone=copy.deepcopy(row)
            for e in clone.iter(word("t")):
                if e.text:
                    # Substitute only document row keys now; scalar placeholders
                    # are resolved by the normal strict mapping pass.
                    def substitute(match):
                        key=match.group(1)
                        if not key.startswith("document."):
                            return match.group(0)
                        require(key in item)
                        require(match.group(2)!="money_vnd")
                        require("{{" not in item[key] and "}}" not in item[key])
                        return formatted(item[key],match.group(2))
                    e.text=PLACEHOLDER.sub(substitute,e.text)
            table.insert(at,clone)
            at+=1


def check_fonts(node, approved):
    # Reject embedded/remote/theme font references that cannot be proven to
    # select a configured local family. Explicit family names are casefolded.
    for e in node.iter():
        tag=e.tag.rsplit("}",1)[-1].lower()
        require(tag not in ("embedregular","embedbold","embeditalic","embedbolditalic"))
        if tag=="rfonts":
            for key,value in e.attrib.items():
                local=key.rsplit("}",1)[-1].lower()
                if local in ("ascii","hansi","eastasia","cs"):
                    require(value.casefold() in approved)
                elif local.endswith("theme"):
                    raise ValueError("theme font requires explicit family")
        if tag in ("font","name","rfont","latin","ea","cs") and (
            "spreadsheetml" in e.tag or "drawingml" in e.tag or tag=="font"
        ):
            for key,value in e.attrib.items():
                local=key.rsplit("}",1)[-1].lower()
                if local in ("name","val","typeface") and value:
                    require(value.casefold() in approved)


def font_settings(settings):
    families=settings.get("approved_fonts")
    require(isinstance(families,list) and 0<len(families)<=32)
    require(all(isinstance(x,str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}",x) for x in families))
    approved={x.casefold() for x in families}
    require(len(approved)==len(families))
    for family in families:
        # fc-match can substitute missing fonts. Compare the returned family
        # exactly, rather than treating a successful process as proof.
        result=subprocess.run(["/usr/bin/fc-match","-f","%{family}",family],check=True,timeout=5,
            stdin=subprocess.DEVNULL,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            env={"PATH":"/usr/bin:/bin"},text=True)
        require(family.casefold() in {v.strip().casefold() for v in result.stdout.split(",")})
    return approved


def render_ooxml(source, values, fmt, rows=(), approved_fonts=None):
    result = io.BytesIO()
    total = 0
    with zipfile.ZipFile(io.BytesIO(source)) as zin, zipfile.ZipFile(result, "w", zipfile.ZIP_DEFLATED) as zout:
        entries = zin.infolist()
        require(0 < len(entries) <= 4096 and len({x.filename.lower() for x in entries}) == len(entries))
        members = set(zin.namelist())
        require("[Content_Types].xml" in zin.namelist())
        required = "word/document.xml" if fmt == "DOCX" else "xl/workbook.xml"
        require(required in zin.namelist())
        for entry in entries:
            name = entry.filename
            parts = pathlib.PurePosixPath(name).parts
            require(not name.startswith("/") and "\\" not in name and ".." not in parts and ":" not in name)
            require(name.rstrip("/") == posixpath.normpath(name.rstrip("/")) and all(ord(ch) >= 32 for ch in name))
            lower = name.lower()
            require(not any(x in lower for x in ("vbaproject", "activex", "/embeddings/", "externallinks", "oleobject", "customui")))
            require(not entry.flag_bits & 1 and not stat.S_ISLNK(entry.external_attr >> 16))
            total += entry.file_size
            require(total <= LIMIT and entry.file_size <= 25*1024*1024)
            if entry.is_dir():
                continue
            data = zin.read(entry)
            if lower.endswith((".xml", ".rels")):
                node = xml_root(data)
                if approved_fonts is not None:
                    check_fonts(node,approved_fonts)
                if lower.endswith(".rels"):
                    for relation in node:
                        require(relation.attrib.get("TargetMode","Internal").lower()=="internal")
                        relationship_target(name, relation.attrib.get("Target"), members)
                require(not any("macroenabled" in str(e.attrib).lower() for e in node.iter()))
                if fmt=="DOCX" and lower=="word/document.xml":
                    expand_document_tables(node,rows)
                # Only complete placeholders in text nodes. Do not substitute code,
                # formulas, attributes, relationships or executable structures.
                for e in node.iter():
                    tag = e.tag.rsplit("}",1)[-1]
                    # Supported safe subset: no active content, field execution,
                    # external data connections, spreadsheet formulas or DDE.
                    require(tag.lower() not in ("instrtext", "fldsimple", "fldchar", "object", "oleobject", "f", "formula", "connection", "querytable", "externalreference"))
                    require(not any("{{" in v or "}}" in v for v in e.attrib.values()))
                    if e.text and ("{{" in e.text or "}}" in e.text):
                        require(tag in ("t","text"))
                        e.text=replace_text(e.text,values)
                data = ET.tostring(node,encoding="utf-8",xml_declaration=True)
            deterministic_entry(name,data,zout)
    return result.getvalue()

MIME_SUFFIX = {
    "application/pdf":"pdf", "image/jpeg":"jpg", "image/png":"png",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document":"docx",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"xlsx",
}


def write_originals(directory, material, originals):
    docs = material["documents"]
    require(isinstance(docs,list) and isinstance(originals,list) and len(docs)==len(originals)<=64)
    expected = {}
    total = 0
    for doc in docs:
        key = str(uuid.UUID(doc["id"]))
        require(key not in expected and doc["mime"] in MIME_SUFFIX and type(doc["bytes"]) is int)
        require(0 < doc["bytes"] <= 24*1024*1024 and re.fullmatch(r"[0-9a-f]{64}",doc["sha256"]) is not None)
        expected[key]=doc
        total += doc["bytes"]
    require(total <= 24*1024*1024)
    index = []
    for item in originals:
        key=str(uuid.UUID(item["id"]))
        require(key in expected)
        doc=expected.pop(key)
        name="original-"+key+"."+MIME_SUFFIX[doc["mime"]]
        require(item["name"]==name and item["sha256"]==doc["sha256"] and item["bytes"]==doc["bytes"])
        require(isinstance(item["content_hex"],str) and len(item["content_hex"])==2*doc["bytes"])
        data=bytes.fromhex(item["content_hex"])
        require(len(data)==doc["bytes"] and hashlib.sha256(data).hexdigest()==doc["sha256"])
        put(directory/name,data)
        index.append({"document_id":key,"name":name,"kind":doc["kind"],"mime":doc["mime"],
                      "bytes":doc["bytes"],"sha256":doc["sha256"]})
    require(not expected)
    index.sort(key=lambda row:row["document_id"])
    put(directory/"originals-index.json",json.dumps({"schema":"finance.export.originals.v1",
        "snapshot":material["snapshot"],"documents":index},ensure_ascii=False,sort_keys=True,separators=(",",":")).encode())


def read_exact(stream, count):
    data=stream.read(count)
    require(len(data)==count)
    return data


def receive_frame(stream, directory):
    require(read_exact(stream,4)==b"FEX2")
    length=int.from_bytes(read_exact(stream,4),"big")
    require(0<length<=4*1024*1024)
    payload=json.loads(read_exact(stream,length))
    m=payload["material"]
    require(m["schema"]=="finance.export.material.v1")
    require(type(payload["template_bytes"]) is int and 0<payload["template_bytes"]<=25*1024*1024)
    source=read_exact(stream,payload["template_bytes"])
    require(hashlib.sha256(source).hexdigest()==payload["template_sha256"]==m["template_digest"])
    docs=m["documents"]
    originals=payload["originals"]
    require(isinstance(docs,list) and isinstance(originals,list) and len(docs)==len(originals)<=64)
    expected={}
    total=0
    for doc in docs:
        key=str(uuid.UUID(doc["id"]))
        require(key not in expected and doc["mime"] in MIME_SUFFIX and type(doc["bytes"]) is int)
        require(0<doc["bytes"]<=24*1024*1024 and re.fullmatch(r"[0-9a-f]{64}",doc["sha256"]) is not None)
        expected[key]=doc
        total+=doc["bytes"]
    require(total<=24*1024*1024)
    index=[]
    for item in originals:
        key=str(uuid.UUID(item["id"]))
        require(key in expected)
        doc=expected.pop(key)
        name="original-"+key+"."+MIME_SUFFIX[doc["mime"]]
        require(item["name"]==name and item["bytes"]==doc["bytes"] and item["sha256"]==doc["sha256"])
        sha=hashlib.sha256()
        remaining=doc["bytes"]
        with (directory/name).open("xb") as out:
            while remaining:
                data=read_exact(stream,min(remaining,65536))
                sha.update(data)
                out.write(data)
                remaining-=len(data)
            require(sha.hexdigest()==doc["sha256"])
            out.flush()
            os.fsync(out.fileno())
        index.append({"document_id":key,"name":name,"kind":doc["kind"],"mime":doc["mime"],
                      "bytes":doc["bytes"],"sha256":doc["sha256"]})
    require(not expected and read_exact(stream,4)==b"DONE" and stream.read(1)==b"")
    index.sort(key=lambda row:row["document_id"])
    put(directory/"originals-index.json",json.dumps({"schema":"finance.export.originals.v1",
        "snapshot":m["snapshot"],"documents":index},ensure_ascii=False,sort_keys=True,separators=(",",":")).encode())
    return payload,source


def main():
    p=argparse.ArgumentParser()
    for k in ("schema","job-id","tenant-id","company-id","fence"):
        p.add_argument("--"+k,required=True)
    a=p.parse_args()
    require(a.schema=="finance.export.request.v1" and 0<int(a.fence)<2**63)
    parts=[str(uuid.UUID(x)) for x in (a.tenant_id,a.company_id,a.job_id)]
    root=pathlib.Path(os.environ["FINANCE_EXPORT_ARTIFACT_ROOT"])
    require(root.is_absolute() and root.resolve()==root)
    private(root)
    directory=root
    for part in parts:
        directory=directory/part
        directory.mkdir(mode=0o700,exist_ok=True)
        private(directory)
    directory=directory/str(int(a.fence))
    directory.mkdir(mode=0o700)
    try:
        payload,source=receive_frame(sys.stdin.buffer,directory)
        m=payload["material"]
        values=mapping_values(m)
        fmt=payload["format"]
        require(fmt in ("DOCX","XLSX","PDF"))
        name="request."+fmt.lower()
        if fmt=="PDF":
            # A static PDF is an attachment, not a fillable template.
            require(source.startswith(b"%PDF-") and not values)
            output=source
        else:
            config=pathlib.Path(os.environ["FINANCE_EXPORT_ADAPTER_CONFIG"])
            require(config.is_absolute() and config.is_file() and config.stat().st_size<=65536)
            settings=json.loads(config.read_text())
            approved=font_settings(settings)
            output=render_ooxml(source,values,fmt,document_rows(m),approved)
        os.umask(0o077)
        put(directory/name,output)
        if fmt!="PDF":
            converter=pathlib.Path(settings["libreoffice"])
            require(converter.is_absolute() and converter.is_file())
            with tempfile.TemporaryDirectory(prefix="finance-render-") as tmp:
                profile=pathlib.Path(tmp)/"profile"
                subprocess.run([str(converter),"-env:UserInstallation="+profile.as_uri(),"--headless","--convert-to","pdf","--outdir",tmp,str(directory/name)],check=True,timeout=90,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,env={"PATH":"/usr/bin:/bin","HOME":tmp})
                pdf=pathlib.Path(tmp)/"request.pdf"
                require(pdf.stat().st_size<=LIMIT)
                pdfbytes=pdf.read_bytes()
                require(pdfbytes.startswith(b"%PDF-"))
                put(directory/"request.pdf",pdfbytes)
        put(directory/"evidence-manifest.json",json.dumps(m,ensure_ascii=False,sort_keys=True,separators=(",",":")).encode())
        names=sorted(x.name for x in directory.iterdir())
        with zipfile.ZipFile(directory/"bundle.zip","x",zipfile.ZIP_STORED,allowZip64=False) as z:
            for filename in names:
                entry=zipfile.ZipInfo(filename,date_time=(1980,1,1,0,0,0))
                entry.compress_type=zipfile.ZIP_STORED
                entry.create_system=3
                entry.external_attr=0o600<<16
                entry.file_size=(directory/filename).stat().st_size
                require(0<entry.file_size<=LIMIT)
                with (directory/filename).open("rb") as src,z.open(entry,"w",force_zip64=False) as dst:
                    shutil.copyfileobj(src,dst,65536)
        names.append("bundle.zip")
        artifacts=[]
        for filename in sorted(names):
            size=0
            sha=hashlib.sha256()
            with (directory/filename).open("rb") as artifact:
                while chunk:=artifact.read(65536):
                    size+=len(chunk)
                    require(size<=LIMIT)
                    sha.update(chunk)
            require(size>0)
            digest=sha.hexdigest()
            artifacts.append({"name":filename,"expected_sha256":digest,"observed_sha256":digest,"bytes":size})
        print(json.dumps({"schema":"finance.export.receipt.v1","job_id":parts[2],"fence":int(a.fence),"artifacts":artifacts},separators=(",",":")))
    except Exception:
        # Remove only the newly created fence directory on render failure.
        # A pre-existing fence directory never enters this block.
        shutil.rmtree(directory)
        raise


if __name__=="__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError,KeyError,TypeError,OSError,UnicodeError,zipfile.BadZipFile,ET.ParseError,subprocess.SubprocessError):
        sys.exit(65)
