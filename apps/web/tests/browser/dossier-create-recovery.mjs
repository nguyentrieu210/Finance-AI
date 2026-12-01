// Focused synthetic regressions against the loopback Vite runtime; no real API writes.
import assert from 'node:assert/strict';
import {chromium,expect} from '@playwright/test';

const origin=process.env.FINANCE_TEST_ORIGIN??'http://127.0.0.1:18229';
assert.match(origin,/^http:\/\/127\.0\.0\.1:\d+$/,'This regression may only target a loopback dev server');
assert.equal(process.env.NODE_ENV,'development','Run against the development runtime, without building');
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const company='00000000-0000-0000-0000-00000000000a';
const createdId='00000000-0000-0000-0000-0000000000ab';
const existingId='00000000-0000-0000-0000-0000000000ac';
const revision='00000000-0000-0000-0000-0000000000cd';
const typeId='00000000-0000-0000-0000-0000000000de';
const custom={id:typeId,code:'SYNTHETIC-CUSTOM-RECOVERY',name:'Nghiệp vụ custom kiểm thử',kind:'PAYMENT',version:1,active:true,compatible:true};
const dossier=(id,code,version=0)=>({id,company_id:company,owner_id:revision,code,kind:'PAYMENT',status:'DRAFT',revision:0,version,updated_at:'2026-12-01T00:00:00Z'});
const pin={revision_id:revision,policy_id:company,form_version_id:revision,schema_hash:'a'.repeat(64),schema:{version:1,fields:[{key:'purpose',label:'Nội dung chính thức',type:'text',required:true,required_when_visible:false}]},origin:'PINNED',bound_on:'2026-12-01',policy_current:true};

async function fixture({official=false,failCurrent=false}={}){
 const current=official?dossier(existingId,'RECOVERY-EXISTING',3):dossier(createdId,'RECOVERY-CREATED');
 const saved={id:revision,revision_id:revision,dossier_version:current.version,schema_hash:pin.schema_hash,values_hash:'b'.repeat(64),values_json:{purpose:'Thông tin đã lưu — kiểm thử'}};
 const state={allowCurrent:!failCurrent,currentReads:0,failedReads:0,creates:[],unexpectedWrites:[],errors:[]};
 const context=await browser.newContext({viewport:{width:1366,height:900}});
 await context.route('**/*',async route=>{
  const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
  if(url.origin!==origin)return route.abort();
  const json=(data,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'"v1:dossier:'+current.id+':'+current.version+'"'},body:JSON.stringify(data)});
  if(path==='/auth/userinfo')return json({name:'Người thử nghiệm',email:'synthetic@example.invalid'});
  if(path==='/v1/session/scope')return json({actor_id:revision,company_id:company,company_name:'Synthetic Company',can_create_dossier:true,roles:['REQUESTER']});
  if(path==='/health/ready'||path==='/health/live')return json({status:'ok'});
  if(path==='/product-api/dossier-types/runtime')return json({items:official?[custom]:[]});
  if((path==='/v1/dossiers'||path==='/product-api/dossiers')&&method==='POST'){
   const key=req.headers()['idempotency-key'],body=req.postDataJSON();
   state.creates.push({path,key,body});
   assert.ok(key,'Create must retain an idempotency key');assert.equal(body.kind,'PAYMENT');
   return json(dossier(createdId,'RECOVERY-CREATED'),201);
  }
  if(!['GET','HEAD','OPTIONS'].includes(method)){
   state.unexpectedWrites.push(method+' '+path);
   return json({message:'Unexpected synthetic mutation'},500);
  }
  const base='/v1/dossiers/'+current.id;
  if(path===base){
   state.currentReads++;
   if(!state.allowCurrent){state.failedReads++;return json({message:'Synthetic current dossier read failed'},500);}
   return json(current);
  }
  if(path===base+'/revision-form')return json(official?pin:null);
  if(path===base+'/revision-form/values/'+revision)return json(saved);
  if(path===base+'/documents')return json({items:[]});
  if(path==='/v1/dossiers')return json({items:official?[current]:[]});
  // Deny any unmodelled business endpoint instead of reaching a live backend.
  if(path.startsWith('/v1/')||path.startsWith('/product-api/')||path.startsWith('/profile-api/'))return json({message:'Synthetic endpoint not modelled'},404);
  return route.continue();
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);
 page.on('pageerror',error=>state.errors.push(error.message));
 const stage=n=>page.locator('[data-wizard-step="'+n+'"]');
 const open=async path=>{const response=await page.goto(origin+path);assert(response);assert.match(await response.text(),/\/@vite\/client/,'The regression must use live Vite source, not a built dist');};
 return {context,page,state,stage,open,current};
}

async function createReadRecovery(){
 const f=await fixture({failCurrent:true}),{page,state,stage,current}=f;
 try{
  await f.open('/dossiers/new');
  await expect(page.getByRole('button',{name:'Thanh toán',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Thanh toán',exact:true}).click();
  const columns=await page.locator('.nv-dossier-columns').elementHandle();assert(columns);
  await page.getByRole('region',{name:'Thanh toán nhà cung cấp trong nước',exact:true}).getByRole('button',{name:/^Thanh toán trước khi giao hàng /}).click();
  await page.waitForURL('**/dossiers/'+current.id+'?reference=*');
  const retry=page.getByRole('button',{name:'Thử tải lại hồ sơ',exact:true});
  await expect(retry).toBeVisible();await expect(retry).toBeEnabled();
  await expect(stage(2)).toBeVisible();
  await expect(stage(2).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
  await expect(stage(1).locator('.nv-accordion-summary')).toContainText(current.code);
  await expect(page.getByRole('complementary',{name:'Tiến độ hồ sơ',exact:true})).toContainText('Chưa xác nhận dữ liệu hiện tại');
  const purpose=page.getByLabel('Nội dung / lý do'),save=page.getByRole('button',{name:'Lưu và tiếp tục',exact:true});
  await expect(purpose).toBeVisible();await expect(purpose).toBeDisabled();
  await expect(save).toBeVisible();await expect(save).toBeDisabled();
  await expect(page.getByRole('button',{name:'Chọn lại',exact:true})).toBeDisabled();
  assert(await columns.evaluate(node=>node.isConnected),'A failed GET must not unmount the seeded wizard');
  assert.equal(state.creates.length,1,'A verified create receipt must be accepted once');
  assert(state.failedReads>0,'The current dossier GET must actually have failed');
  assert.deepEqual(state.unexpectedWrites,[],'Unconfirmed current data must not enable financial writes');
  const field=await purpose.elementHandle(),readsBefore=state.currentReads,urlBefore=page.url();
  state.allowCurrent=true;
  await retry.click();
  await expect(retry).toHaveCount(0);await expect(purpose).toBeEnabled();await expect(save).toBeEnabled();
  await expect(page.getByRole('button',{name:'Chọn lại',exact:true})).toBeEnabled();
  assert(state.currentReads>readsBefore,'Retry must perform a fresh GET');
  assert.equal(state.creates.length,1,'Retrying GET must not send a second create');
  assert.equal(page.url(),urlBefore,'Recovery must retain the created dossier ID and address');
  assert(await columns.evaluate(node=>node.isConnected),'Recovery must keep the original wizard mounted');
  assert(await purpose.evaluate((node,prior)=>node===prior,field),'Recovery must retain the form input');
  assert.deepEqual(state.unexpectedWrites,[]);assert.deepEqual(state.errors,[]);
  await field.dispose();await columns.dispose();
  return {name:'create receipt followed by failed GET and retry',creates:state.creates.length,failedGets:state.failedReads,recovered:true};
 }finally{await f.context.close();}
}

async function unknownCustomType(){
 const f=await fixture({official:true}),{page,state,stage,current}=f;
 try{
  await f.open('/dossiers/'+current.id);
  const purpose=page.getByLabel('Nội dung chính thức');
  await expect(purpose).toHaveValue('Thông tin đã lưu — kiểm thử');
  await expect(stage(2).getByRole('button',{name:'Tiếp tục',exact:true})).toBeEnabled();
  // Reload intentionally removes all in-memory create/type confirmation refs.
  await page.reload();
  await expect(purpose).toHaveValue('Thông tin đã lưu — kiểm thử');
  await expect(stage(2).getByRole('button',{name:'Tiếp tục',exact:true})).toBeEnabled();
  await expect(page.getByRole('button',{name:'Lưu và tiếp tục',exact:true})).toHaveCount(0);
  const field=await purpose.elementHandle(),originalUrl=page.url();
  await page.getByRole('button',{name:'Chọn lại',exact:true}).click();
  await expect(stage(1).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
  const category=page.getByRole('button',{name:'Thanh toán',exact:true});
  if(await category.getAttribute('aria-expanded')!=='true')await category.click();
  let notice='',dialogType='',postsAtConfirmation=-1;
  await Promise.all([
   page.waitForEvent('dialog').then(async dialog=>{notice=dialog.message();dialogType=dialog.type();postsAtConfirmation=state.creates.length;await dialog.dismiss();}),
   page.getByRole('region',{name:'Nghiệp vụ khác',exact:true}).getByRole('button',{name:/^Nghiệp vụ custom kiểm thử /}).click()
  ]);
  assert.equal(dialogType,'confirm','Even a clean existing form must explicitly confirm a new custom dossier');
  assert.match(notice,/Tạo hồ sơ mới/);assert.match(notice,/Hồ sơ hiện tại vẫn được giữ/);
  assert.equal(postsAtConfirmation,0,'Confirmation must occur before any create POST');
  assert.equal(state.creates.length,0,'Cancelling unknown-type selection must not create another dossier');
  assert.equal(page.url(),originalUrl,'Cancelling must retain the existing dossier ID');
  await expect(stage(1)).toContainText(current.code);
  await stage(1).getByRole('button',{name:'Tiếp tục hồ sơ này',exact:true}).click();
  await expect(stage(2).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','true');
  await expect(purpose).toHaveValue('Thông tin đã lưu — kiểm thử');
  assert(await purpose.evaluate((node,prior)=>node===prior,field),'Continue-current must retain the same form');
  assert.equal(page.url(),originalUrl);assert.equal(state.creates.length,0,'Continue-current must not POST');
  assert.deepEqual(state.unexpectedWrites,[]);assert.deepEqual(state.errors,[]);
  await field.dispose();
  return {name:'unknown custom type after reload',confirmationBeforePost:true,creates:state.creates.length,retainedId:true};
 }finally{await f.context.close();}
}

try{
 const results=[await createReadRecovery(),await unknownCustomType()];
 console.log(JSON.stringify({status:'PASS',runtime:'loopback Vite development',results}));
}finally{await browser.close();}
