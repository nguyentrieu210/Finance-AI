// Synthetic official form + server-defined supplemental requirements; no real mutations.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,expect} from '@playwright/test';
const dist=resolve('dist'),server=createServer(async(req,res)=>{
 try{const u=new URL(req.url,'http://localhost'),p=extname(u.pathname)?resolve(dist,'.'+u.pathname):resolve(dist,'index.html');if(!p.startsWith(dist))throw Error('path');res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.ico':'image/x-icon'}[extname(p)]??'application/octet-stream'));res.end(await readFile(p))}catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const id='00000000-0000-0000-0000-0000000000ab',company='00000000-0000-0000-0000-00000000000a',revision='00000000-0000-0000-0000-0000000000cd';
const d={id,company_id:company,kind:'PAYMENT',status:'DRAFT',code:'OFFICIAL-SYNTHETIC',revision:1,version:3,updated_at:new Date().toISOString()};
const pin={revision_id:revision,policy_id:company,form_version_id:revision,schema_hash:'a'.repeat(64),schema:{version:1,fields:[{key:'purpose',label:'Nội dung chính thức',type:'text',required:true,required_when_visible:false}]},origin:'PINNED',bound_on:'2026-11-30',policy_current:true};
let saved={id:revision,revision_id:revision,dossier_version:3,schema_hash:pin.schema_hash,values_hash:'b'.repeat(64),values_json:{purpose:'Đã lưu trước đó'}},outcome='FAIL',stale=false;
let saves=0,valid=true;const errors=[];
const context=await browser.newContext({viewport:{width:1366,height:900}});
try{
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method();
  if(u.origin!==origin)return route.abort();
  const json=(obj,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'"v1:dossier:'+id+':'+d.version+'"'},body:JSON.stringify(obj)});
  if(p==='/auth/userinfo')return json({name:'Người thử nghiệm',email:'synthetic@example.invalid'});
  if(p==='/v1/session/scope')return json({actor_id:revision,company_id:company,company_name:'Synthetic',can_create_dossier:true,roles:['REQUESTER']});
  const base='/v1/dossiers/'+id;
  if(p===base)return json(d);
  if(p===base+'/revision-form')return json(pin);
  if(p===base+'/revision-form/values/'+revision)return json(saved);
  if(p===base+'/revision-form/validate')return json({revision_id:revision,schema_hash:pin.schema_hash,preview_only:true,validation:{valid,fields:valid?[]:[{key:'purpose',issue:'Nội dung cần bổ sung'}]}});
  if(p===base+'/revision-form/values'&&m==='POST'){
   assert.equal(req.headers()['if-finance-version'],'"v1:dossier:'+id+':'+d.version+'"');assert.ok(req.headers()['idempotency-key']);
   const b=req.postDataJSON();d.version++;saves++;saved={...saved,dossier_version:d.version,values_json:b.values};return json(saved,201);
  }
  if(p===base+'/documents')return json({items:[]});
  if(p===base+'/check-run')return json(null);
  if(p===base+'/checks')return json({items:[]});
  if(p==='/product-api/dossiers/'+id+'/type-requirements')return json({items:[
   {key:'dossier_doc.A',label:'Chứng từ riêng',categories:['CUSTOM_EVIDENCE'],minimum:1,mode:'any',condition:null,outcome,severity:'BLOCK',detail:'TEST',evidence:[]},
   {key:'dossier_doc.B',label:'Không cần giấy này',categories:['CUSTOM_OTHER'],minimum:1,mode:'any',condition:{field:'x',equals:true},outcome:'NOT_APPLICABLE',severity:'BLOCK',detail:'TEST',evidence:[]}
  ],preview_only:true,revision_id:revision,version:stale?d.version-1:d.version,preflight_matches:false});
  if(p==='/product-api/dossiers/'+id+'/calculation')return json({check_id:null,version:null,blocked:null,same_version:false,point_in_time:true,calculation:null});
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
  return route.continue();
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 const stage=n=>page.locator('.nv-accordion-step[data-wizard-step="'+n+'"]');
 const next=()=>stage(2).getByRole('button',{name:'Tiếp tục',exact:true});
 await page.goto(origin+'/dossiers/'+id);
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Đã lưu trước đó');
 await expect(next()).toBeEnabled();
 await page.getByLabel('Nội dung chính thức').fill('Đã sửa');
 await expect(next()).toHaveCount(0);
 page.once('dialog',dialog=>dialog.dismiss());
 await page.getByRole('navigation',{name:'Điều hướng',exact:true}).getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Đã sửa');
 assert.equal(new URL(page.url()).pathname,'/dossiers/'+id,'cancel leaving must retain the form');
 valid=false;await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await expect(page.getByText('Chưa lưu: hãy sửa các thông tin được đánh dấu.',{exact:true})).toBeVisible();
 assert.equal(saves,0,'server validation rejection must never send a save');
 valid=true;
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await expect(stage(3).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
 await expect(page.getByText('✓ 0 / 1 mục bắt buộc đã bổ sung',{exact:true})).toBeVisible();
 await expect(page.getByRole('row',{name:'Chứng từ riêng',exact:true})).toContainText('Thiếu – cần bổ sung');
 await expect(page.getByLabel('Đính kèm Chứng từ riêng',{exact:true})).toBeEnabled();
 await expect(page.getByRole('row',{name:'Không cần giấy này',exact:true})).toContainText('Không áp dụng');
 await expect(page.getByLabel('Đính kèm Không cần giấy này',{exact:true})).toHaveCount(0);
 const proceed=()=>page.getByRole('button',{name:'Tiếp tục kiểm tra',exact:true});
 await expect(proceed()).toBeEnabled();
 await proceed().click();
 await expect(page.getByRole('button',{name:'Kiểm tra hồ sơ',exact:true})).toBeDisabled();
 await stage(2).locator('.nv-accordion-toggle').click();
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Đã sửa');
 await expect(next()).toBeEnabled();
 await page.getByLabel('Nội dung chính thức').fill('Sửa lần nữa');
 await expect(next()).toHaveCount(0);
 d.version++;
 await page.getByRole('button',{name:'Cập nhật hồ sơ',exact:true}).click();
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Sửa lần nữa');
 await expect(page.getByText(/Hồ sơ vừa được cập nhật. Thông tin đang nhập vẫn được giữ/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Lưu và tiếp tục',exact:true})).toBeDisabled();
 page.once('dialog',dialog=>dialog.dismiss());
 await page.getByRole('button',{name:'Tải biểu mẫu',exact:true}).click();
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Sửa lần nữa');
 page.once('dialog',dialog=>dialog.accept());
 await page.getByRole('button',{name:'Tải biểu mẫu',exact:true}).click();
 await expect(page.getByLabel('Nội dung chính thức')).toHaveValue('Đã sửa');
 await page.getByLabel('Nội dung chính thức').fill('Sửa lần nữa');
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await expect(stage(3).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
 await expect(proceed()).toBeEnabled();
 stale=true;await page.getByRole('button',{name:'Cập nhật',exact:true}).click();
 await expect(page.getByText('Danh mục chứng từ chưa đúng phiên bản hồ sơ.',{exact:true})).toBeVisible();
 await expect(proceed()).toBeDisabled();
 stale=false;outcome='PASS';await page.getByRole('button',{name:'Cập nhật',exact:true}).click();
 await expect(proceed()).toBeEnabled();await proceed().click();
 await expect(page.getByRole('button',{name:'Kiểm tra hồ sơ',exact:true})).toBeEnabled();
 d.status='READY';d.version++;
 await page.goto(origin+'/dossiers/'+id+'?step=review');
 await expect(stage(4).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
 await expect(page.getByRole('button',{name:'Tạo gói hồ sơ',exact:true})).toBeEnabled();
 await expect(stage(2).locator('.nv-accordion-toggle')).toBeDisabled();
 assert.equal(saves,2);assert.deepEqual(errors,[]);
 console.log('PASS official wizard: saved values, dirty gating, versioned save, custom categories, non-applicable, stale response, fail-closed preflight');
}finally{await context.close();await browser.close();await new Promise(r=>server.close(r))}
