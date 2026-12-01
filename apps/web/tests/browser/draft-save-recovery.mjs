// Synthetic browser regression: no live credentials, real business data, or remote APIs.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {makeIntakeWorkbook,intakeMime,intakeFilename,intakeDocumentKind} from '../../src/product/draft-intake-document.ts';

const dist=resolve('dist'),server=createServer(async(req,res)=>{
 try{const u=new URL(req.url,'http://localhost'),p=extname(u.pathname)?resolve(dist,'.'+u.pathname):resolve(dist,'index.html');if(!p.startsWith(dist))throw Error('path');res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.ico':'image/x-icon'}[extname(p)]??'application/octet-stream'));res.end(await readFile(p))}catch{res.writeHead(404);res.end()}
});
const targetOrigin=process.env.FINANCE_TEST_ORIGIN;
if(targetOrigin)assert.match(targetOrigin,/^http:\/\/127\.0\.0\.1:\d+$/,'UI probes may only target a loopback dev server');
if(!targetOrigin)await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin=targetOrigin??'http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const id='00000000-0000-0000-0000-0000000000ab',company='00000000-0000-0000-0000-00000000000a',reference='NV-I.1.1.A';
const hash=b=>createHash('sha256').update(b).digest('hex');

async function scenario(mode){
 const context=await browser.newContext({viewport:{width:1366,height:900}});
 const dossier={id,company_id:company,kind:'PAYMENT',status:'DRAFT',code:'RECOVERY-SYNTHETIC',revision:1,version:5,updated_at:new Date().toISOString()};
 const docs=[],files=new Map(),requests=[],grants=[],finalizes=[],replays=new Map(),errors=[];
 let intents=0,grantCalls=0,finalizeCalls=0;
 const base='/v1/dossiers/'+id,token=()=>'"v1:dossier:'+id+':'+dossier.version+'"';
 if(mode==='failed'||mode==='corrupt'){
  const data={format:'NV_DRAFT_INTAKE_V1',dossier_id:id,revision:1,version:1,kind:'PAYMENT',case_code:reference,values:{requester:'Người thử nghiệm',purpose:'Nội dung bản trước',requested:'1000',currency:'VND'},rows:[]};
  const bytes=makeIntakeWorkbook(data),docId='00000000-0000-0000-0000-000000009999';
  docs.push({id:docId,dossier_id:id,kind:intakeDocumentKind,file_name:intakeFilename(1,1),sha256:hash(bytes),state:'CLEAN',revision:1,mime:intakeMime,bytes:bytes.length});files.set(docId,bytes);
 }
 try{
  await context.route('**/*',async route=>{
   const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
   const json=(data,status=200,version=token())=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':version},body:JSON.stringify(data)});
   if(u.hostname==='storage.synthetic.invalid'){
    const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'PUT,OPTIONS','Access-Control-Allow-Headers':'content-type,if-none-match,x-amz-checksum-sha256'};
    if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const docId=p.split('/')[1];files.set(docId,req.postDataBuffer());return route.fulfill({status:200,headers:cors,body:''});
   }
   if(u.origin!==origin)return route.abort();
   if(p==='/auth/userinfo')return json({name:'Người thử nghiệm',email:'synthetic@example.invalid'});
   if(p==='/v1/session/scope')return json({actor_id:company,company_id:company,company_name:'Synthetic',can_create_dossier:true,roles:['REQUESTER']});
   if(p===base)return json(dossier);
   if(p===base+'/revision-form')return json(null);
   if(p===base+'/documents'&&m==='GET')return json({items:docs});
   if(p===base+'/documents'&&m==='POST'){
    const body=req.postDataJSON();intents++;assert.equal(req.headers()['if-finance-version'],token());
    const docId='00000000-0000-0000-0000-'+String(1000+intents).padStart(12,'0');
    docs.push({id:docId,dossier_id:id,kind:body.kind,file_name:body.file_name,sha256:body.sha256,state:'PENDING_UPLOAD',revision:1,mime:body.mime,bytes:body.bytes});dossier.version++;
    requests.push({path:p,key:req.headers()['idempotency-key'],version:req.headers()['if-finance-version'],body});
    return json({document_id:docId,required_sha256:body.sha256},201);
   }
   const match=p.match(/\/documents\/([0-9a-f-]+)\/(upload-grants|finalize|download|content)$/);
   if(match){
    const doc=docs.find(d=>d.id===match[1]);assert(doc);
    if(match[2]==='upload-grants'){
     grantCalls++;assert.equal(req.headers()['if-finance-version'],token());dossier.version++;
     grants.push({key:req.headers()['idempotency-key'],version:req.headers()['if-finance-version'],document:doc.id});
     return json({document_id:doc.id,upload_url:'https://storage.synthetic.invalid/'+doc.id+'/'+grantCalls,content_type:doc.mime,checksum_sha256_base64:Buffer.from(doc.sha256,'hex').toString('base64'),generation:grantCalls,expires_at:new Date(Date.now()+(mode==='expired'&&grantCalls===1?-1000:600000)).toISOString()},201);
    }
    if(match[2]==='finalize'){
     finalizeCalls++;const body=req.postDataJSON(),entry={key:req.headers()['idempotency-key'],version:req.headers()['if-finance-version'],body};finalizes.push(entry);
     const replay=replays.get(entry.key);if(replay)return json(replay.body,202,replay.version);
     assert.equal(entry.version,token());assert.equal(hash(files.get(doc.id)),doc.sha256);
     if(mode==='conflict'&&finalizeCalls===1){dossier.version++;return json({message:'Synthetic conflict'},409)}
     dossier.version++;doc.state=mode==='failed'?'QUARANTINED':'CLEAN';
     const result={id:doc.id,state:'QUEUED',progress:0},version=token();replays.set(entry.key,{body:result,version});
     if(mode==='unknown'&&finalizeCalls===1)return json({message:'Synthetic lost response'},503,version);
     return json(result,202,version);
    }
    if(match[2]==='download')return json({url:base+'/documents/'+doc.id+'/content?grant=synthetic',sha256:doc.sha256,expires_at:new Date(Date.now()+600000).toISOString()});
    if(match[2]==='content')return route.fulfill({status:200,contentType:intakeMime,body:mode==='corrupt'?Buffer.from('corrupt synthetic content'):Buffer.from(files.get(doc.id))});
   }
   if(p.startsWith('/v1/jobs/'))return json({id:p.split('/').pop(),state:'SUCCEEDED',progress:100});
   if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
   return route.continue();
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.on('dialog',dialog=>dialog.accept());page.setDefaultTimeout(15000);
  await page.goto(origin+base.replace('/v1','')+'?reference='+reference);
  if(mode==='corrupt'){
   await expect(page.getByRole('alert').filter({hasText:'Chưa xác nhận được tệp khai báo đã lưu'})).toBeVisible();
   await expect(page.getByText('Đã lưu thông tin',{exact:true})).toHaveCount(0);
   assert.equal(intents,0);assert.deepEqual(errors,[]);console.log('PASS draft recovery: corrupt prior file is not presented as confirmed saved');return;
  }
  const purpose=page.getByLabel('Nội dung / lý do');
  await expect(purpose).toBeEnabled();await purpose.fill('Nội dung lần mới');
  await page.getByLabel('Số tiền đề nghị').fill('2000');
  await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
  if(mode==='expired'||mode==='conflict'){
   await expect(page.getByRole('button',{name:'Khôi phục lần lưu',exact:true})).toBeVisible();
   await page.getByRole('button',{name:'Khôi phục lần lưu',exact:true}).click();
   await expect(page.locator('[data-wizard-step="3"] .nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
   assert.equal(intents,1,'recovery must reuse the original upload intent');
   assert.equal(grants.length,2);assert.notEqual(grants[0].key,grants[1].key,'confirmed recovery requires a new lease command');
   assert.equal(grants[0].document,grants[1].document);
   if(mode==='conflict'){assert.equal(finalizes.length,2);assert.notEqual(finalizes[0].key,finalizes[1].key)}
  }else if(mode==='unknown'){
   await expect(page.getByRole('button',{name:'Thử lại lưu hồ sơ',exact:true})).toBeEnabled();
   await expect(page.getByRole('button',{name:'Khôi phục lần lưu',exact:true})).toHaveCount(0);
   await page.getByRole('button',{name:'Thử lại lưu hồ sơ',exact:true}).click();
   await expect(page.locator('[data-wizard-step="3"] .nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
   assert.equal(intents,1);assert.equal(grants.length,1);assert.equal(finalizes.length,2);
   assert.deepEqual(finalizes[1],finalizes[0],'unknown result must replay identical key, version and payload');
  }else if(mode==='failed'){
   await expect(page.locator('[data-wizard-step="3"] .nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
   docs.at(-1).state='FAILED';
   await expect(page.locator('[data-wizard-step="2"]').getByRole('alert',{includeHidden:true}).filter({hasText:'Lần lưu mới nhất chưa đạt kiểm tra'})).toBeAttached();
   await page.getByRole('button',{name:'Bước 2: Nhập thông tin',exact:true}).click();
   await expect(purpose).toHaveValue('Nội dung lần mới');
   await expect(page.getByText('Đã lưu thông tin',{exact:true})).toHaveCount(0);
   await page.getByRole('button',{name:'Dùng bản lưu trước',exact:true}).click();
   await expect(purpose).toHaveValue('Nội dung bản trước');
   await expect(page.getByText('Đã đưa bản lưu trước vào biểu mẫu. Kiểm tra và bấm Lưu để tạo lần lưu mới.',{exact:true})).toBeVisible();
   await expect(page.getByRole('button',{name:'Lưu và tiếp tục',exact:true})).toBeEnabled();
   assert.equal(intents,1,'choosing prior input must not silently write anything');
  }
  assert.deepEqual(errors,[]);console.log('PASS draft recovery: '+mode);
 }finally{await context.close()}
}
try{for(const mode of ['expired','conflict','unknown','failed','corrupt'])await scenario(mode)}
finally{await browser.close();if(server.listening)await new Promise(r=>server.close(r))}
