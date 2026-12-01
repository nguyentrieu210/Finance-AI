// Real browser OCR with synthetic text only; no financial API or external service.
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
const origin=process.env.FINANCE_TEST_ORIGIN;
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/);
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{}),args:['--disable-dev-shm-usage','--disable-gpu']});
const context=await browser.newContext({viewport:{width:1366,height:900}});
const blocked=[],errors=[];
try{
 // The QA page is served on loopback, whereas the active DEV HMR socket
 // requires the user's authenticated public origin. Stub only the unrelated
 // development-control socket; OCR assets and recognition remain real.
 await context.routeWebSocket(/.*/,socket=>{
  const u=new URL(socket.url());
  if(u.pathname==='/__finance_hmr'){socket.send(JSON.stringify({type:'connected'}));return}
  blocked.push(u.origin+u.pathname);socket.close();
 });
 const page=await context.newPage();
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')console.log('Browser error:',m.text().slice(0,300))});
 page.on('request',r=>{if(!r.url().startsWith(origin+'/')&&!/^(blob:|data:)/.test(r.url()))blocked.push(r.url().split('?')[0])});
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());
  if(u.origin!==origin)return route.abort();
  if(u.pathname==='/auth/userinfo')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({email:'ocr-test@example.invalid',name:'Synthetic'})});
  if(u.pathname==='/v1/session/scope')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({actor_id:'00000000-0000-0000-0000-000000000001',company_id:'00000000-0000-0000-0000-00000000000a',company_name:'Synthetic',can_create_dossier:true,roles:['REQUESTER']})});
  if(u.pathname.startsWith('/v1/')||u.pathname.startsWith('/product-api/')||u.pathname.startsWith('/profile-api/')){
   assert.equal(req.method(),'GET','OCR before create cannot mutate data');
   return route.fulfill({status:200,contentType:'application/json',body:'{"items":[]}'});
  }
  return route.continue();
 });
 await page.route(origin+'/ocr-qa-fixture',route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html lang="vi"><meta charset="utf-8"><title>Synthetic OCR</title></html>'}));
 await page.goto(origin+'/ocr-qa-fixture');
 const data=await page.evaluate(async()=>{
  const canvas=document.createElement('canvas');canvas.width=1800;canvas.height=800;
  const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,1800,800);ctx.fillStyle='#000';ctx.font='42px Arial';
  ['GIẤY ĐỀ NGHỊ TẠM ỨNG','Nghiệp vụ: Tạm ứng công tác phí','Người đề nghị: Nguyen Van A','Nội dung: Chi phí công tác','Số tiền đề nghị: 1500000 VND','Ngày lập: 01/12/2026'].forEach((line,i)=>ctx.fillText(line,65,100+i*102));
  return canvas.toDataURL('image/png').split(',')[1];
 });
 const result=await page.evaluate(async b64=>{
  const {analyzeDocument}=await import('/src/product/document-intake-reader.ts');
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const progress=[];
  const r=await analyzeDocument(new File([bytes],'synthetic-ocr.png',{type:'image/png'}),s=>progress.push(s));
  return {state:r.state,method:r.method,kinds:r.kinds,matches:r.matches,candidates:r.candidates,issues:r.issues,progress:progress.slice(-5)};
 },data);
 console.log('Synthetic PNG OCR',JSON.stringify({state:result.state,matches:result.matches,fields:result.candidates.length,amount:result.candidates.find(c=>c.key==='requested')?.value,amountConfidence:result.candidates.find(c=>c.key==='requested')?.ocrConfidence}));
 assert.equal(result.state,'read');assert.equal(result.method,'ocr');assert(result.kinds.includes('ADVANCE'));assert(result.matches.includes('NV-II.1'));
 assert.equal(result.candidates.find(c=>c.key==='requested')?.value,'1500000');
 assert(result.candidates.find(c=>c.key==='requested')?.ocrConfidence>=85);
 assert(result.candidates.find(c=>c.key==='requested')?.ocrBox);
 assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
 // Chromium PDF containing only the synthetic image; verify the scan path and page-level provenance.
 const pdfPage=await context.newPage();await pdfPage.setContent('<html><body style="margin:0"><img style="width:100%" src="data:image/png;base64,'+data+'"></body></html>');
 const pdf=await pdfPage.pdf({format:'A4'});await pdfPage.close();
 const scan=await page.evaluate(async bytes=>{
  const {analyzeDocument}=await import('/src/product/document-intake-reader.ts');
  const r=await analyzeDocument(new File([Uint8Array.from(bytes)],'synthetic-scan.pdf',{type:'application/pdf'}));
  return {state:r.state,method:r.method,kinds:r.kinds,candidates:r.candidates,issues:r.issues};
 },Array.from(pdf));
 console.log('Synthetic PDF scan OCR',JSON.stringify({state:scan.state,kinds:scan.kinds,fields:scan.candidates.length,amount:scan.candidates.find(c=>c.key==='requested')?.value}));
 assert.equal(scan.state,'read');assert.equal(scan.method,'ocr');assert(scan.kinds.includes('ADVANCE'));assert(scan.candidates.some(c=>c.location.startsWith('PDF scan · trang 1')));
 assert.deepEqual(blocked,[]);assert.deepEqual(errors,[]);
 console.log('PASS real local OCR PNG and image-only PDF, Vietnamese, source boxes, no external network, no create');
}finally{await context.close();await browser.close()}
