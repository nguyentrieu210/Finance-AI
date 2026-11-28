"""Synthetic unit fixtures for the actual fenced export adapter. No CI invoked."""
import io
import hashlib
import json
import pathlib
import tempfile
import unittest
import uuid
import zipfile
from finance_export_adapter import render_ooxml, xml_root, write_originals, mapping_values, replace_text, document_rows, receive_frame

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

    def test_exact_vietnamese_format_and_currency(self):
        values={"amount":"12345678901234567890.12345678","whole":"1200000","whole.currency":"VND","day":"2026-11-29"}
        self.assertEqual(replace_text("{{amount|decimal_vi}}",values),"12.345.678.901.234.567.890,12345678")
        self.assertEqual(replace_text("{{whole|money_vnd}}",values),"1.200.000 VND")
        self.assertEqual(replace_text("{{day|date_vi}}",values),"29/11/2026")
        with self.assertRaises(ValueError):
            replace_text("{{whole|money_vnd}}",{"whole":"123"})
        with self.assertRaises(ValueError):
            replace_text("{{whole|money_vnd}}",{"whole":"123.5","whole.currency":"VND"})
        with self.assertRaises(ValueError):
            replace_text("{{amount|decimal_vi}}",{"amount":"1e9"})

    def test_form_alias_never_replaces_verified_fact(self):
        material={"fields":[{"path":"request.amount","value":"123","evidence":["test"]}],
                  "form":{"fields":[{"key":"amount","source_path":"request.amount"}]},
                  "form_assertions":{"verified":False,"values":{"amount":"999"}}}
        values=mapping_values(material)
        self.assertEqual(values["form.amount"],"123")
        self.assertEqual(values["declared.amount"],"[Chưa xác minh] 999")
        material["fields"].append({"path":"request.amount","value":"456","evidence":["test2"]})
        self.assertNotIn("form.amount",mapping_values(material))
        with self.assertRaises(ValueError):
            replace_text("{{declared.amount|decimal_vi}}",values)

    def test_repeat_document_rows_and_headers(self):
        ns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xml=f'<w:document xmlns:w="{ns}"><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Chứng từ</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>{{{{document.number}}}} - {{{{document.kind}}}}</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:document>'
        docs=[{"id":str(uuid.UUID(int=i)),"kind":"INVOICE","sha256":"a"*64,"bytes":12,"mime":"application/pdf"} for i in range(1,41)]
        rendered=render_ooxml(docx(xml),{},"DOCX",document_rows({"documents":docs}))
        with zipfile.ZipFile(io.BytesIO(rendered)) as archive:
            root=xml_root(archive.read("word/document.xml"))
            self.assertEqual(len(list(root.iter("{"+ns+"}tr"))),41)
            self.assertEqual(len(list(root.iter("{"+ns+"}tblHeader"))),1)
            self.assertIn("40 - INVOICE",[e.text for e in root.iter("{"+ns+"}t")])
        with self.assertRaises(ValueError):
            render_ooxml(docx(xml),{},"DOCX")

    def test_unapproved_explicit_font(self):
        ns="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        xml=f'<w:document xmlns:w="{ns}"><w:rFonts w:ascii="Unapproved Font"/></w:document>'
        with self.assertRaises(ValueError):
            render_ooxml(docx(xml),{},"DOCX",approved_fonts={"liberation sans"})

    def test_framed_stream_requires_verified_terminal_marker(self):
        template=b"%PDF-1.7 synthetic"
        original=b"%PDF-1.7 original"
        key=str(uuid.UUID(int=123))
        digest=hashlib.sha256(original).hexdigest()
        doc={"id":key,"kind":"INVOICE","mime":"application/pdf","bytes":len(original),"sha256":digest}
        packet={"id":key,"name":"original-"+key+".pdf","bytes":len(original),"sha256":digest}
        td=hashlib.sha256(template).hexdigest()
        header=json.dumps({"material":{"schema":"finance.export.material.v1","snapshot":str(uuid.UUID(int=456)),
            "template_digest":td,"documents":[doc]},"format":"PDF","template_bytes":len(template),
            "template_sha256":td,"originals":[packet]}).encode()
        prefix=b"FEX2"+len(header).to_bytes(4,"big")+header+template
        with tempfile.TemporaryDirectory() as tmp:
            directory=pathlib.Path(tmp)
            _,result=receive_frame(io.BytesIO(prefix+original+b"DONE"),directory)
            self.assertEqual(result,template)
            self.assertEqual((directory/packet["name"]).read_bytes(),original)
        for tail in (original, original+b"DONEextra", b"x"*len(original)+b"DONE", original[:-1]+b"DONE"):
            with tempfile.TemporaryDirectory() as tmp:
                with self.assertRaises(ValueError):
                    receive_frame(io.BytesIO(prefix+tail),pathlib.Path(tmp))

if __name__=="__main__":
    unittest.main()
