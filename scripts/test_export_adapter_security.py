"""Synthetic unit fixtures for the actual fenced export adapter. No CI invoked."""
import io
import hashlib
import json
import pathlib
import tempfile
import unittest
import zipfile
from finance_export_adapter import render_ooxml, xml_root, write_originals

def docx(xml, extra=None):
    stream=io.BytesIO()
    with zipfile.ZipFile(stream,"w") as archive:
        archive.writestr("[Content_Types].xml","<Types/>")
        archive.writestr("word/document.xml",xml)
        for name,value in (extra or {}).items():
            archive.writestr(name,value)
    return stream.getvalue()

class ExportSecurity(unittest.TestCase):
    def test_safe_vietnamese_and_repeatable_zip(self):
        source=docx("<document><t>{{request.purpose}}</t></document>")
        values={"request.purpose":"Đề nghị thanh toán"}
        first=render_ooxml(source,values,"DOCX")
        self.assertEqual(first,render_ooxml(source,values,"DOCX"))
        with zipfile.ZipFile(io.BytesIO(first)) as archive:
            self.assertIn("Đề nghị thanh toán".encode(),archive.read("word/document.xml"))

    def test_reject_unmapped_or_attribute_placeholder(self):
        for text in ("<document><t>{{missing}}</t></document>","<document attr='{{x}}'/>"):
            with self.assertRaises(ValueError):
                render_ooxml(docx(text),{},"DOCX")

    def test_reject_active_fields_and_macros(self):
        with self.assertRaises(ValueError):
            render_ooxml(docx("<document><instrText>DDEAUTO</instrText></document>"),{},"DOCX")
        with self.assertRaises(ValueError):
            render_ooxml(docx("<document/>",{"word/vbaProject.bin":b"not a macro"}),{},"DOCX")

    def test_reject_encoded_dtd_and_entities(self):
        for codec in ("utf-8","utf-16","utf-32"):
            with self.assertRaises((ValueError,UnicodeError)):
                xml_root("<!DOCTYPE root [<!ENTITY x 'unsafe'>]><root>&x;</root>".encode(codec))

    def test_reject_external_and_missing_relationships(self):
        for target,mode in (("https://example.invalid","External"),("../../outside","Internal"),("missing.xml","Internal")):
            with self.assertRaises(ValueError):
                render_ooxml(docx("<document/>",{"word/_rels/document.xml.rels":
                    f'<Relationships><Relationship Target="{target}" TargetMode="{mode}"/></Relationships>'}),{},"DOCX")

    def test_reject_case_collision(self):
        with self.assertRaises(ValueError):
            render_ooxml(docx("<document/>",{"WORD/DOCUMENT.XML":"<document/>"}),{},"DOCX")

    def test_originals_index_and_tamper_rejection(self):
        raw=b"synthetic original"
        key="00000000-0000-0000-0000-000000000123"
        digest=hashlib.sha256(raw).hexdigest()
        doc={"id":key,"kind":"INVOICE","mime":"application/pdf","bytes":len(raw),"sha256":digest}
        m={"snapshot":"00000000-0000-0000-0000-000000000456","documents":[doc]}
        packet={"id":key,"name":"original-"+key+".pdf","bytes":len(raw),"sha256":digest,"content_hex":raw.hex()}
        with tempfile.TemporaryDirectory() as tmp:
            path=pathlib.Path(tmp)
            write_originals(path,m,[packet])
            self.assertEqual((path/packet["name"]).read_bytes(),raw)
            index=json.loads((path/"originals-index.json").read_text())
            self.assertEqual(index["documents"][0]["sha256"],digest)
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                write_originals(pathlib.Path(tmp),m,[dict(packet,content_hex=(b"x"*len(raw)).hex())])
            with self.assertRaises(ValueError):
                write_originals(pathlib.Path(tmp),m,[])

if __name__=="__main__":
    unittest.main()
