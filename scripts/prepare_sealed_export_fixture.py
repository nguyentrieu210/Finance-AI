"""Generate a disposable synthetic SQL fixture with a real DOCX template."""
import io
import sys
import zipfile
from pathlib import Path

out = io.BytesIO()
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>SYNTHETIC FINANCE REQUEST - NOT FOR PAYMENT</w:t></w:r></w:p><w:p><w:r><w:t>Amount: {{form.amount}}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>')
s = Path("tests/sql/wave5_payment_advance_binding.sql").read_text()
a = s.index("  INSERT INTO finance.template_version(")
b = s.index("  PERFORM set_config", a)
s = s[:a] + f"""  doc:=gen_random_uuid(); payload:=decode('{out.getvalue().hex()}','hex');
  PERFORM set_config('finance.actor_id',maker::text,true);
  INSERT INTO finance.upload_intent(tenant_id,company_id,id,dossier_id,revision_id,actor_id,filename,declared_bytes,declared_sha256,declared_mime,state,generation,document_kind)
  VALUES(t,c,doc,source_d,source_rev,maker,'synthetic.docx',octet_length(payload),sha256(payload),'application/vnd.openxmlformats-officedocument.wordprocessingml.document','FINALIZED',1,'TEMPLATE_SOURCE');
  INSERT INTO finance.upload_grant(tenant_id,company_id,intent_id,generation,staging_key,issued_at,expires_at)
  VALUES(t,c,doc,1,'staging/'||doc||'/1',statement_timestamp(),statement_timestamp()+interval '5 minutes');
  INSERT INTO finance.document_blob(tenant_id,company_id,id,generation,byte_count,sha256_digest,mime,synthetic_bytes,scan_state,scan_engine,scan_engine_digest,scanned_at)
  VALUES(t,c,doc,1,octet_length(payload),sha256(payload),'application/vnd.openxmlformats-officedocument.wordprocessingml.document',payload,'CLEAN','CLAMAV',decode(repeat('44',32),'hex'),clock_timestamp());
  INSERT INTO finance.document_ref(tenant_id,company_id,id,dossier_id,revision_id) VALUES(t,c,doc,source_d,source_rev);
  INSERT INTO finance.template_version(tenant_id,company_id,id,template_id,policy_id,name,version,state,format,source_digest,document_id,author_id,checker_id,published_at)
  VALUES(t,c,tmpl,tmpl,p,'W5 template '||k,1,'PUBLISHED','DOCX',sha256(payload),doc,maker,approver,clock_timestamp());
""" + s[b:]
Path(sys.argv[1]).write_text(s)
