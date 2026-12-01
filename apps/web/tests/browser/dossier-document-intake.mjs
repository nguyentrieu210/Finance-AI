// Synthetic browser UX test only. No real user credentials or business data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {zipSync} from 'fflate';
import {chromium,expect as baseExpect} from '@playwright/test';
const expect=baseExpect.configure({timeout:20000});
const dist=resolve('dist'),server=createServer(async(req,res)=>{
 try{const pathname=new URL(req.url,'http://localhost').pathname,p=extname(pathname)?resolve(dist,'.'+pathname):resolve(dist,'index.html');if(!p.startsWith(dist))throw Error('path');const b=await readFile(p);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'}[extname(p)]??'application/octet-stream'));res.end(b)}catch{res.writeHead(404);res.end()}
});
const targetOrigin=process.env.FINANCE_TEST_ORIGIN;
const legacyUpload=process.env.FINANCE_TEST_LEGACY_DOC_ENABLED==='1';
if(targetOrigin)assert.match(targetOrigin,/^http:\/\/127\.0\.0\.1:\d+$/,'UI probes may only target a loopback dev server');
if(!targetOrigin)await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=targetOrigin??'http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const company='00000000-0000-0000-0000-00000000000a',id='00000000-0000-0000-0000-0000000000ab';
const d={id,company_id:company,kind:'PAYMENT',status:'DRAFT',code:'SYNTHETIC-001',revision:1,version:1,updated_at:new Date().toISOString()};
const docs=[],files=new Map(),requests=[],errors=[],createAttempts=[],createBodies=[],createReceipts=new Map(),dossiers=new Map();
const nextId='00000000-0000-0000-0000-0000000000ac',legacyId='00000000-0000-0000-0000-0000000000ad';
const context=await browser.newContext({viewport:{width:1366,height:900}});
try{
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method(),body=()=>req.postDataJSON();
  const record=dossiers.get(p.match(/^\/v1\/dossiers\/([0-9a-f-]+)/)?.[1])??d;
  const json=(obj,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'v'+record.version},body:JSON.stringify(obj)});
  if(u.hostname==='storage.synthetic.invalid'){
   const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'PUT,OPTIONS','Access-Control-Allow-Headers':'content-type,if-none-match,x-amz-checksum-sha256'};
   if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const docId=p.slice(1);files.set(docId,req.postDataBuffer());return route.fulfill({status:200,headers:cors,body:''});
  }
  if(u.origin!==origin)return route.abort();
  if(p==='/auth/userinfo')return json({name:'Nhân viên thử nghiệm',email:'synthetic@example.invalid'});
  if(p==='/v1/session/scope')return json({actor_id:'00000000-0000-0000-0000-000000000001',company_id:company,company_name:'Synthetic Company',can_create_dossier:true,...(legacyUpload?{legacy_word_upload:true}:{}),roles:['REQUESTER']});
  if(p==='/product-api/dossier-types/runtime')return json({items:[]});
  if(p==='/v1/dossiers'&&m==='POST'){
   const key=req.headers()['idempotency-key'];assert(['PAYMENT','ADVANCE'].includes(body().kind));assert(key);
   createAttempts.push(key);createBodies.push(req.postData());
   let receipt=createReceipts.get(key);
   if(!receipt){receipt=createReceipts.size===2?{...d,id:legacyId,kind:'ADVANCE',code:'SYNTHETIC-003',version:1}:createReceipts.size?{...d,id:nextId,code:'SYNTHETIC-002',version:1}:d;assert.equal(receipt.kind,body().kind);createReceipts.set(key,receipt);dossiers.set(receipt.id,receipt);requests.push('create')}
   // The first request commits, then its response is lost. Replays must not create another record.
   if(createAttempts.length===1)return json({message:'Synthetic temporary failure'},503);
   return json(receipt,201);
  }
  if(p==='/v1/dossiers'&&m==='GET')return json({items:[...dossiers.values()]});
  const base='/v1/dossiers/'+record.id;
  if(p===base)return json(record);
  if(p===base+'/revision-form')return json(null);
  if(p===base+'/documents'&&m==='GET')return json({items:docs.filter(doc=>doc.dossier_id===record.id)});
  if(p===base+'/documents'&&m==='POST'){
   const b=body(),docId='00000000-0000-0000-0000-'+String(1000+docs.length).padStart(12,'0');
   docs.push({id:docId,dossier_id:record.id,kind:b.kind,file_name:b.file_name,sha256:b.sha256,state:'PENDING_UPLOAD',revision:record.revision,mime:b.mime,bytes:b.bytes});record.version++;requests.push(b.kind);
   return json({document_id:docId,required_sha256:b.sha256},201)
  }
  const match=p.match(/\/documents\/([0-9a-f-]+)\/(upload-grants|finalize|download|content|ocr)$/);
  if(match){
   const doc=docs.find(x=>x.id===match[1]&&x.dossier_id===record.id);assert(doc);
   if(match[2]==='upload-grants'){record.version++;return json({document_id:doc.id,upload_url:'https://storage.synthetic.invalid/'+doc.id,content_type:doc.mime,checksum_sha256_base64:Buffer.from(doc.sha256,'hex').toString('base64'),generation:1,expires_at:new Date(Date.now()+600000).toISOString()},201)}
   if(match[2]==='finalize'){const b=files.get(doc.id);assert(b);assert.equal(createHash('sha256').update(b).digest('hex'),doc.sha256);doc.state='CLEAN';record.version++;return json({id:doc.id,state:'SUCCEEDED',progress:100},202)}
   if(match[2]==='ocr'){assert.equal(record.id,nextId);assert.equal(doc.kind,'INVOICE');assert.equal(doc.state,'CLEAN');assert.equal(doc.file_name,'scan-test.png');assert(req.headers()['idempotency-key']);assert(req.headers()['if-finance-version']);assert(body().reason);requests.push('ocr');record.version++;doc.state='EXTRACTED';return json({id:doc.id,state:'SUCCEEDED',progress:100},202)}
   if(match[2]==='download')return json({url:base+'/documents/'+doc.id+'/content?grant=synthetic',sha256:doc.sha256,expires_at:new Date(Date.now()+600000).toISOString()});
   if(match[2]==='content')return route.fulfill({status:200,contentType:doc.mime,body:files.get(doc.id)});
  }
  if(p.startsWith('/v1/jobs/'))return json({id:p.split('/').pop(),state:'SUCCEEDED',progress:100});
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
  return route.continue();
 });

 const page=await context.newPage();page.setDefaultTimeout(30000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/dossiers/new',{waitUntil:'domcontentloaded',timeout:40000});
 const panel=page.getByRole('region',{name:'Trợ lý lập hồ sơ từ tài liệu'});
 await expect(panel).toBeVisible();
 const xml=s=>new TextEncoder().encode(s);
 const rows=[['Đề nghị thanh toán của nhà cung cấp'],['Nghiệp vụ','Thanh toán trước khi giao hàng'],['Người đề nghị','Người kiểm thử'],['Đơn vị','Phòng mẫu'],['Nội dung / lý do','Thanh toán thiết bị thử nghiệm'],['Số tiền đề nghị','1500000'],['Đơn vị tiền','VND'],['Ngày lập','01/12/2026']];
 const cells=rows.map((r,i)=>'<row r="'+(i+1)+'">'+r.map((v,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t>'+v+'</t></is></c>').join('')+'</row>').join('');
 const xlsx=Buffer.from(zipSync({'[Content_Types].xml':xml('<Types/>'),'xl/worksheets/sheet1.xml':xml('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'+cells+'<row r="9"><c r="A9"><f>1+1</f><v>2</v></c></row></sheetData></worksheet>')}));
 const docx=Buffer.from(zipSync({'[Content_Types].xml':xml('<Types/>'),'word/document.xml':xml('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+['Giấy đề nghị tạm ứng','Nghiệp vụ: Tạm ứng công tác phí','Người đề nghị: Người thử nghiệm','Nội dung: Chi phí thử nghiệm','Số tiền đề nghị: 1500000 VND'].map(t=>'<w:p><w:r><w:t>'+t+'</w:t></w:r></w:p>').join('')+'</w:body></w:document>')}));
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mMAAQAABQABDQottAAAAABJRU5ErkJggg==','base64');
 const read=async(name,mime,bytes)=>page.evaluate(async({name,mime,bytes})=>{
  const {analyzeDocument}=await import('/src/product/document-intake-reader.ts');
  const r=await analyzeDocument(new File([Uint8Array.from(bytes)],name,{type:mime}));
  return {state:r.state,sha:r.sha256,matches:r.matches,kinds:r.kinds,candidates:r.candidates,issues:r.issues};
 },{name,mime,bytes:Array.from(bytes)});
 const legacy=await readFile(new URL('../fixtures/synthetic-word97.doc',import.meta.url));
 const legacyResult=await read('synthetic.doc','application/msword',legacy);assert.equal(legacyResult.state,'read');assert.deepEqual(legacyResult.matches,['NV-II.1']);assert.equal(legacyResult.candidates.find(c=>c.key==='requested').value,'1500000');assert.equal(legacyResult.sha,createHash('sha256').update(legacy).digest('hex'));
 const w=await read('synthetic.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document',docx);
 assert.deepEqual(w.matches,['NV-II.1']);assert.equal(w.candidates.find(c=>c.key==='requested').value,'1500000');assert.match(w.candidates.find(c=>c.key==='requested').location,/Word/);
 const x=await read('synthetic.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',xlsx);
 assert.deepEqual(x.matches,['NV-I.1.1.A']);assert.equal(x.candidates.find(c=>c.key==='requested').value,'1500000');assert.match(x.candidates.find(c=>c.key==='requested').location,/sheet1.xml!A6:B6/);assert(x.issues.some(i=>i.includes('công thức')));
 const img=await read('invoice.png','image/png',png);assert.equal(img.state,'needs_ocr');assert.equal(img.candidates.length,0);assert.deepEqual(img.kinds,[]);
 // Real Chromium-generated PDF, text layer only; no external source.
 const pdfPage=await context.newPage();await pdfPage.setContent('<meta charset="utf-8"><p>Giấy đề nghị tạm ứng</p><p>Nghiệp vụ: Tạm ứng công tác phí</p><p>Người đề nghị: Người thử nghiệm</p><p>Số tiền đề nghị: 1500000 VND</p>');
 const pdf=await pdfPage.pdf({format:'A4'});await pdfPage.close();
 const p=await read('synthetic.pdf','application/pdf',pdf);assert.equal(p.state,'read');assert.deepEqual(p.matches,['NV-II.1']);assert(p.candidates.some(c=>c.location.startsWith('PDF · trang')));
 assert.equal(createAttempts.length,0,'Reading a file must not issue a create command');
 const picker=panel.getByLabel('Tải tài liệu để nhận diện',{exact:true});
 await picker.setInputFiles({name:'source-test.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:xlsx});
 await expect(panel.getByText('Đã đọc lớp văn bản',{exact:true})).toBeVisible();
 await expect(panel.getByLabel('Xác nhận nghiệp vụ từ tài liệu',{exact:true})).toHaveValue('NV-I.1.1.A');
 await expect(panel.getByText(/sheet1.xml!A6:B6/)).toBeVisible();
 assert.equal(createAttempts.length,0,'Candidate display must not create dossiers');
 await panel.getByRole('button',{name:'Xác nhận và tạo hồ sơ',exact:true}).click();
 await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Thử lại',exact:true}).click();
 await page.waitForURL('**/dossiers/'+id+'?reference=*');
 await expect(page.getByLabel('Người đề nghị')).toHaveValue('Người kiểm thử');
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Thanh toán thiết bị thử nghiệm');
 await expect(page.getByLabel('Số tiền đề nghị')).toHaveValue('1500000');
 await expect(page.getByRole('textbox',{name:'Đơn vị tiền Bắt buộc',exact:true})).toHaveValue('VND');
 assert.equal(createAttempts.length,2);assert.equal(new Set(createAttempts).size,1);assert.equal(createReceipts.size,1);assert.equal(createBodies[0],createBodies[1]);
 assert.equal(docs.length,0,'Prefill does not automatically save financial information or upload original');
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 const original=page.getByRole('region',{name:'Tệp gốc từ bước nhận diện'});
 await expect(original).toBeVisible();
 await expect(original.getByLabel('Loại chứng từ từ tài liệu')).toHaveValue('SUPPLIER_PAYMENT_REQUEST');
 await expect(original.getByRole('button',{name:'Xác nhận loại và tải tệp gốc'})).toBeEnabled();
 await original.getByRole('button',{name:'Xác nhận loại và tải tệp gốc'}).click();
 await expect(original.getByText('Đã tiếp nhận',{exact:true})).toBeVisible();
 const source=docs.find(doc=>doc.file_name==='source-test.xlsx');assert(source);assert.equal(source.sha256,createHash('sha256').update(xlsx).digest('hex'));assert.deepEqual(files.get(source.id),xlsx);
 assert.deepEqual(requests,['create','DRAFT_INTAKE','SUPPLIER_PAYMENT_REQUEST']);
 await expect(page.getByRole('button',{name:'Tiếp tục kiểm tra',exact:true})).toBeEnabled();
 await page.getByRole('button',{name:'Tiếp tục kiểm tra',exact:true}).click();
 await expect(page.getByText(/Tệp gốc đã được tiếp nhận. Cần đối chiếu/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Gửi duyệt',exact:true})).toHaveCount(0);
 // Scan fallback: the file stays staged, the user chooses the business and OCR is requested only after safe upload.
 await page.getByRole('navigation',{name:'Điều hướng',exact:true}).getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 await expect(panel).toBeVisible();
 await panel.getByLabel('Tải tài liệu để nhận diện',{exact:true}).setInputFiles({name:'scan-test.png',mimeType:'image/png',buffer:png});
 await expect(panel.getByText('Cần OCR',{exact:true})).toBeVisible();
 await expect(panel.getByLabel('Xác nhận nghiệp vụ từ tài liệu')).toHaveValue('');
 assert.equal(createReceipts.size,1);
 await panel.getByLabel('Xác nhận nghiệp vụ từ tài liệu').selectOption('NV-I.1.1.A');
 await panel.getByRole('button',{name:'Xác nhận và tạo hồ sơ',exact:true}).click();
 await page.waitForURL('**/dossiers/'+nextId+'?reference=*');
 await page.getByLabel('Người đề nghị').fill('Người kiểm thử');
 await page.getByLabel('Nội dung / lý do').fill('Kiểm tra ảnh tổng hợp');
 await page.getByLabel('Số tiền đề nghị').fill('10000');
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await expect(original).toBeVisible();
 await original.getByLabel('Loại chứng từ từ tài liệu').selectOption('INVOICE');
 await original.getByRole('button',{name:'Xác nhận loại và tải tệp gốc'}).click();
 await expect(original.getByText('Đã tiếp nhận',{exact:true})).toBeVisible();
 const ocr=page.getByRole('region',{name:'Nhận diện OCR tệp gốc'});
 await expect(ocr.getByRole('button',{name:'Yêu cầu OCR',exact:true})).toBeEnabled();
 await ocr.getByRole('button',{name:'Yêu cầu OCR',exact:true}).click();
 await expect(ocr.getByText('OCR đã xử lý',{exact:true})).toBeVisible();
 assert.equal(requests.at(-1),'ocr');
 assert.equal(createReceipts.size,2);
 // Real legacy Word intake must not register unsupported MIME or pretend that
 // a converted file is the exact original. User confirms the replacement.
 const confirmLeave=dialog=>dialog.accept();page.on('dialog',confirmLeave);
 await page.getByRole('navigation',{name:'Điều hướng',exact:true}).getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 await page.waitForURL('**/dossiers/new');page.off('dialog',confirmLeave);
 await expect(panel).toBeVisible();
 await expect(picker).toHaveAttribute('accept',/\.doc,/);
 await picker.setInputFiles({name:'source-word97.doc',mimeType:'application/msword',buffer:legacy});
 await expect(panel.getByText('Đã đọc lớp văn bản',{exact:true})).toBeVisible();
 await expect(panel.getByLabel('Xác nhận nghiệp vụ từ tài liệu')).toHaveValue('NV-II.1');
 await expect(panel.getByText(legacyUpload?/Có thể giữ và tải nguyên bản Word/:/Máy chủ lưu chứng từ chưa nhận định dạng này/)).toBeVisible();
 assert.equal(createReceipts.size,2);
 await panel.getByRole('button',{name:'Xác nhận và tạo hồ sơ',exact:true}).click();
 await page.waitForURL('**/dossiers/'+legacyId+'?reference=*');
 await expect(page.getByLabel('Người đề nghị')).toHaveValue('Người kiểm thử');
 await expect(page.getByLabel('Số tiền đề nghị')).toHaveValue('1500000');
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí công tác');
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await expect(original).toBeVisible();
 await expect(original.getByText('Chưa tải vào hồ sơ',{exact:true})).toBeVisible();
 await original.getByLabel('Loại chứng từ từ tài liệu').selectOption('ADVANCE_REQUEST');
 if(legacyUpload){
  await original.getByRole('button',{name:'Xác nhận loại và tải tệp gốc'}).click();
  await expect(original.getByText('Đã tiếp nhận',{exact:true})).toBeVisible();
  const saved=docs.find(doc=>doc.file_name==='source-word97.doc');assert(saved);assert.equal(saved.mime,'application/msword');assert.equal(saved.sha256,createHash('sha256').update(legacy).digest('hex'));assert.deepEqual(files.get(saved.id),legacy);assert.equal(saved.state,'CLEAN');
  await expect(page.getByRole('button',{name:'Xem source-word97.doc',exact:true})).toHaveCount(0);
 }else{
 await expect(original.getByRole('button',{name:'Xác nhận loại và tải tệp gốc'})).toHaveCount(0);
 const converted=await readFile(new URL('../fixtures/synthetic-word97-converted.docx',import.meta.url));
 page.once('dialog',dialog=>dialog.accept());
 await original.getByLabel('Đính kèm bản Word đã chuyển đổi').setInputFiles({name:'converted-word97.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:converted});
 await expect.poll(()=>docs.find(doc=>doc.file_name==='converted-word97.docx')?.state).toBe('CLEAN');
 assert.equal(docs.find(doc=>doc.file_name==='converted-word97.docx').sha256,createHash('sha256').update(converted).digest('hex'));
 assert(!docs.some(doc=>doc.mime==='application/msword'||doc.file_name==='source-word97.doc'));
 await expect(original.getByText('Chưa tải vào hồ sơ',{exact:true})).toBeVisible();
 }
 assert.equal(createReceipts.size,3);
 assert.deepEqual(errors,[]);
 console.log('Legacy upload capability:',legacyUpload?'enabled, exact original':'absent, converted attachment only');
 console.log('PASS local document intake: DOCX, XLSX, PDF text; image needs OCR; source references; no pre-confirmation writes; exact lost-response retry; editable prefill; original byte/hash preservation; existing checklist/review gate; scanned image manual selection and synthetic authenticated OCR request; real DOC import and separate confirmed DOCX attachment');
}finally{await context.close();await browser.close();if(server.listening)await new Promise(r=>server.close(r))}
