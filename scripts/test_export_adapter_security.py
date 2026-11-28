"""Synthetic unit fixtures for the actual fenced export adapter. No CI invoked."""
import io
import unittest
import zipfile
from finance_export_adapter import render_ooxml, xml_root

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

if __name__=="__main__":
    unittest.main()
