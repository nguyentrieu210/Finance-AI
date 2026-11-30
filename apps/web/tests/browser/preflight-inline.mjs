// Synthetic browser contract only: no real credentials, financial data or mutations.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,expect} from '@playwright/test';
const dist=resolve('dist');
const server=createServer(async(req,res)=>{
 try{
  const u=new URL(req.url,'http://localhost');
  const p=extname(u.pathname)?resolve(dist,'.'+u.pathname):resolve(dist,'index.html');
  if(!p.startsWith(dist+'/'))throw Error('path');
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.ico':'image/x-icon'}[extname(p)]??'application/octet-stream'));
  res.end(await readFile(p));
 }catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const id='00000000-0000-0000-0000-0000000000ab',company='00000000-0000-0000-0000-00000000000a',revision='00000000-0000-0000-0000-0000000000cd',runId='00000000-0000-0000-0000-0000000000ef',jobId='00000000-0000-0000-0000-000000000011';
const d={id,company_id:company,kind:'PAYMENT',status:'DRAFT',code:'SYNTHETIC-CHECK',revision:1,version:1,owner_id:revision,updated_at:new Date().toISOString()};
const pin={revision_id:revision,policy_id:company,form_version_id:revision,schema_hash:'a'.repeat(64),schema:{version:1,fields:[]},origin:'PINNED',bound_on:'2026-11-30',policy_current:true};
const warning={id:'00000000-0000-0000-0000-000000000022',rule_id:'warning.test',rule_version:1,outcome:'FAIL',severity:'WARNING',reason_code:'SYNTHETIC_WARNING',evidence_ids:[],input_hash:'a'.repeat(64),explanation:'Cần đối chiếu thời hạn chứng từ.'};
let run=null,rows=[],polls=0,checks=0,acks=0,ready=0,neverFinish=false;
const commands=[],errors=[],context=await browser.newContext({viewport:{width:1366,height:900}});
try{
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  const json=(value,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'"v1:dossier:'+id+':'+d.version+'"'},body:JSON.stringify(value)});
  if(p==='/auth/userinfo')return json({name:'Người thử nghiệm',email:'synthetic@example.invalid'});
  if(p==='/v1/session/scope')return json({actor_id:revision,company_id:company,company_name:'Synthetic',can_create_dossier:true,roles:['REQUESTER']});
  const base='/v1/dossiers/'+id;
  if(p===base)return json(d);
  if(p===base+'/revision-form')return json(pin);
  if(p===base+'/check-run')return json(run);
  if(p===base+'/checks'&&m==='GET')return json({items:rows});
  if(p===base+'/checks'&&m==='POST'){
   checks++;commands.push({key:req.headers()['idempotency-key'],version:req.headers()['if-finance-version'],body:req.postData()});
   assert.deepEqual(req.postDataJSON(),{policy_version_id:company});
   assert.equal(req.headers()['if-finance-version'],'"v1:dossier:'+id+':'+d.version+'"');
   if(checks===1)return json({message:'Synthetic temporary failure'},503);
   return json({id:jobId,state:'QUEUED',attempt:0,progress:0},202);
  }
  if(p==='/v1/jobs/'+jobId){
   polls++;
   if(neverFinish||polls===1)return json({id:jobId,state:'RUNNING',attempt:1,progress:50});
   d.status='REVIEWABLE';d.version=2;
   run={id:runId,dossier_version:d.version,policy_id:company,blocked:false,input_hash:'a'.repeat(64)};
   rows=[warning];
   return json({id:jobId,state:'SUCCEEDED',attempt:1,progress:100});
  }
  if(p===base+'/acknowledge'&&m==='POST'){
   acks++;assert.equal(req.headers()['if-finance-version'],'"v1:dossier:'+id+':2"');assert.ok(req.headers()['idempotency-key']);
   assert.deepEqual(req.postDataJSON(),{result_id:warning.id,reason:'Đã đối chiếu chứng từ gốc.'});
   return json(warning);
  }
  if(p===base+'/ready'&&m==='POST'){
   ready++;assert.equal(req.headers()['if-finance-version'],'"v1:dossier:'+id+':2"');assert.ok(req.headers()['idempotency-key']);
   assert.deepEqual(req.postDataJSON(),{check_run_id:runId});assert.equal(acks,1);
   d.status='READY';d.version=3;run=null;rows=[];
   return json(d);
  }
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
  return route.continue();
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 const region=()=>page.getByRole('region',{name:'Kiểm tra điều kiện hồ sơ',exact:true});
 const onlyPrimary=async label=>{await expect(region().locator('.nv-btn')).toHaveCount(1);await expect(region().getByRole('button',{name:label,exact:true})).toBeEnabled()};
 await page.goto(origin+'/dossiers/'+id+'/checks');
 await onlyPrimary('Kiểm tra hồ sơ');
 await region().getByRole('button',{name:'Kiểm tra hồ sơ',exact:true}).click();
 await onlyPrimary('Thử lại đúng yêu cầu');
 page.once('dialog',dialog=>dialog.dismiss());
 await page.getByRole('navigation',{name:'Điều hướng',exact:true}).getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();
 assert.equal(new URL(page.url()).pathname,'/dossiers/'+id+'/checks','declining route exit preserves the unresolved command');
 await onlyPrimary('Thử lại đúng yêu cầu');
 await region().getByRole('button',{name:'Thử lại đúng yêu cầu',exact:true}).click();
 await expect(region().getByText('Đang chờ kiểm tra',{exact:true})).toBeVisible();
 await expect(region().getByText('Đã kiểm tra xong',{exact:true})).toBeVisible({timeout:12000});
 await onlyPrimary('Xác nhận hồ sơ sẵn sàng');
 assert.equal(checks,2);assert.deepEqual(commands[1],commands[0],'uncertain retry changes neither key, version nor body');
 await expect(region().getByText('Cần xử lý',{exact:true})).toBeVisible();
 await expect(region().getByText('Cảnh báo',{exact:true})).toBeVisible();
 await region().getByRole('button',{name:'Xác nhận đã đọc',exact:true}).click();
 await region().getByLabel('Lý do ghi nhận').fill('Đã đối chiếu chứng từ gốc.');
 await region().getByRole('button',{name:'Lưu xác nhận',exact:true}).click();
 await expect(region().getByText('Đã ghi nhận đọc cảnh báo',{exact:true})).toBeVisible();
 await expect(region().getByText('Cần xử lý',{exact:true})).toBeVisible();
 await region().getByRole('button',{name:'Xác nhận hồ sơ sẵn sàng',exact:true}).click();
 await onlyPrimary('Tạo gói hồ sơ');
 await expect(region()).toContainText('ghi nhận bàn giao cho kế toán');
 await expect(region().getByText('Đã gửi duyệt',{exact:true})).toHaveCount(0);
 assert.equal(ready,1);const terminalPolls=polls;
 await page.waitForTimeout(2500);assert.equal(polls,terminalPolls,'terminal job must stop polling');
 d.status='REVIEWABLE';d.version=4;run={id:runId,dossier_version:3,policy_id:company,blocked:false,input_hash:'a'.repeat(64)};rows=[warning];
 await page.reload();
 await expect(region()).toContainText('Kết quả kiểm tra chưa khớp hồ sơ hiện tại');
 await expect(region().getByRole('button',{name:'Xác nhận hồ sơ sẵn sàng',exact:true})).toHaveCount(0);
 await expect(region().getByRole('button',{name:'Xác nhận đã đọc',exact:true})).toBeDisabled();
 d.version=5;run={...run,dossier_version:5,blocked:true};rows=[{...warning,outcome:'UNKNOWN',severity:'BLOCK'}];
 await page.reload();
 await expect(region().getByText('Chưa đủ căn cứ',{exact:true})).toBeVisible();
 await expect(region().getByText('Bắt buộc',{exact:true})).toBeVisible();
 await expect(region().getByRole('button',{name:'Xác nhận hồ sơ sẵn sàng',exact:true})).toHaveCount(0);
 await expect(region().getByRole('button',{name:'Xác nhận đã đọc',exact:true})).toHaveCount(0);
 d.status='DRAFT';d.version=6;run=null;rows=[];neverFinish=true;
 await page.reload();await onlyPrimary('Kiểm tra hồ sơ');
 await region().getByRole('button',{name:'Kiểm tra hồ sơ',exact:true}).click();
 await expect(region().getByText('Đang kiểm tra',{exact:true})).toBeVisible();
 await page.goto(origin+'/dossiers');
 const beforeLeave=polls;await page.waitForTimeout(2500);assert.equal(polls,beforeLeave,'unmounted preflight must stop polling');
 assert.deepEqual(errors,[]);
 console.log('PASS synthetic preflight: single primary, guarded unresolved route exit, exact uncertain retry, bounded lifecycle polling, translated checks, warning acknowledgment preserves FAIL, stale/unknown fail closed, READY is preparation for export/handoff, polling cleanup');
}finally{await context.close();await browser.close();await new Promise(r=>server.close(r))}
