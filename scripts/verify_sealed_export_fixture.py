"""Independent verification of real exported bundle bytes in a local probe."""
import sys, hashlib, zipfile, json, io
from pathlib import Path
root = Path(sys.argv[1])
lines = (root / "bundles").read_text().splitlines()
assert len(lines) == 2, lines
for line in lines:
    job, fence, sha, size = line.split("|")
    p = root / "artifacts" / "00000000-0000-0000-0000-000000000001" / "00000000-0000-0000-0000-000000000022" / job / fence / "bundle.zip"
    data = p.read_bytes()
    assert len(data) == int(size) and hashlib.sha256(data).hexdigest() == sha
    with zipfile.ZipFile(p) as z:
        assert z.testzip() is None
        assert {"request.docx","request.pdf","evidence-manifest.json","originals-index.json"} <= set(z.namelist())
        assert z.read("request.pdf").startswith(b"%PDF-")
        with zipfile.ZipFile(io.BytesIO(z.read("request.docx"))) as doc:
            xml = doc.read("word/document.xml")
            assert b"{{form.amount}}" not in xml and b"40" in xml
        for item in json.loads(z.read("originals-index.json"))["documents"]:
            assert hashlib.sha256(z.read(item["name"])).hexdigest() == item["sha256"]
print("PASS: two actual sealed DOCX/PDF/ZIP packages with DB-pinned checksums")
