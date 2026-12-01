// Synthetic browser UX test only. No real user credentials or business data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
const dist=resolve('dist'),server=createServer(async(req,res)=>{
 try{const pathname=new URL(req.url,'http://localhost').pathname,p=extname(pathname)?resolve(dist,'.'+pathname):resolve(dist,'index.html');if(!p.startsWith(dist))throw Error('path');const b=await readFile(p);res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp'}[extname(p)]??'application/octet-stream'));res.end(b)}catch{res.writeHead(404);res.end()}
});
const targetOrigin=process.env.FINANCE_TEST_ORIGIN;
if(targetOrigin)assert.match(targetOrigin,/^http:\/\/127\.0\.0\.1:\d+$/,'UI probes may only target a loopback dev server');
if(!targetOrigin)await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=targetOrigin??'http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const company='00000000-0000-0000-0000-00000000000a',id='00000000-0000-0000-0000-0000000000ab';
const d={id,company_id:company,kind:'PAYMENT',status:'DRAFT',code:'SYNTHETIC-001',revision:1,version:1,updated_at:new Date().toISOString()};
const docs=[],files=new Map(),requests=[],errors=[],createAttempts=[],createBodies=[],createReceipts=new Map(),dossiers=new Map();
const nextId='00000000-0000-0000-0000-0000000000ac';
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
  if(p==='/v1/session/scope')return json({actor_id:'00000000-0000-0000-0000-000000000001',company_id:company,company_name:'Synthetic Company',can_create_dossier:true,roles:['REQUESTER']});
  if(p==='/product-api/dossier-types/runtime')return json({items:[]});
  if(p==='/v1/dossiers'&&m==='POST'){
   const key=req.headers()['idempotency-key'];assert.equal(body().kind,'PAYMENT');assert(key);
   createAttempts.push(key);createBodies.push(req.postData());
   let receipt=createReceipts.get(key);
   if(!receipt){receipt=createReceipts.size?{...d,id:nextId,code:'SYNTHETIC-002',version:1}:d;createReceipts.set(key,receipt);dossiers.set(receipt.id,receipt);requests.push('create')}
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
  const match=p.match(/\/documents\/([0-9a-f-]+)\/(upload-grants|finalize|download|content)$/);
  if(match){
   const doc=docs.find(x=>x.id===match[1]&&x.dossier_id===record.id);assert(doc);
   if(match[2]==='upload-grants'){record.version++;return json({document_id:doc.id,upload_url:'https://storage.synthetic.invalid/'+doc.id,content_type:doc.mime,checksum_sha256_base64:Buffer.from(doc.sha256,'hex').toString('base64'),generation:1,expires_at:new Date(Date.now()+600000).toISOString()},201)}
   if(match[2]==='finalize'){const b=files.get(doc.id);assert(b);assert.equal(createHash('sha256').update(b).digest('hex'),doc.sha256);doc.state='CLEAN';record.version++;return json({id:doc.id,state:'SUCCEEDED',progress:100},202)}
   if(match[2]==='download')return json({url:base+'/documents/'+doc.id+'/content?grant=synthetic',sha256:doc.sha256,expires_at:new Date(Date.now()+600000).toISOString()});
   if(match[2]==='content')return route.fulfill({status:200,contentType:doc.mime,body:files.get(doc.id)});
  }
  if(p.startsWith('/v1/jobs/'))return json({id:p.split('/').pop(),state:'SUCCEEDED',progress:100});
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
  return route.continue();
 });
 await context.addInitScript(()=>{
  const probe=window.__financeWizardProbe={documentId:crypto.randomUUID(),scrollCalls:[],motion:[]};
  const trackScroll=(owner,name)=>{const original=owner[name];owner[name]=function(...args){probe.scrollCalls.push(name);return original.apply(this,args)}};
  trackScroll(Element.prototype,'scrollIntoView');for(const name of ['scroll','scrollTo','scrollBy'])trackScroll(window,name);
  for(const name of ['transitionrun','transitionend','animationstart','animationend'])document.addEventListener(name,event=>{
   const target=event.target;if(!(target instanceof Element)||!target.closest('.nv-dossier-columns'))return;
   const property=event.propertyName??event.animationName??'';
   if(name.startsWith('transition')&&!['height','max-height','grid-template-rows','opacity','transform'].includes(property))return;
   probe.motion.push({event:name,property,step:target.closest('[data-wizard-step]')?.getAttribute('data-wizard-step'),duration:event.elapsedTime??0});
  },true);
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 let documentRequests=0;page.on('request',request=>{if(request.isNavigationRequest()&&request.frame()===page.mainFrame())documentRequests++});
 await page.goto(origin+'/dossiers');
 await page.getByRole('navigation',{name:'Điều hướng',exact:true}).getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 await page.waitForURL(origin+'/dossiers/new');
 const labels=['Chọn nghiệp vụ','Nhập thông tin','Tải chứng từ','Kiểm tra & hoàn tất'];
 const stage=(n)=>page.locator('.nv-accordion-step[data-wizard-step="'+n+'"]');
 const progress=()=>page.getByRole('complementary',{name:'Tiến độ hồ sơ',exact:true});
 const step=async(n)=>{
  await expect(progress()).toBeVisible();await expect(progress()).toHaveCount(1);
  const menu=page.locator('#nv-workspace-sidebar');
  await expect(menu.locator('a[href="/dossiers/new"]')).toHaveAttribute('aria-current','page');
  await expect(menu.locator('a[href="/dossiers"]')).not.toHaveAttribute('aria-current','page');
  await expect(page.locator('.nv-breadcrumb [aria-current=page]')).toHaveText('Tạo hồ sơ');
  await expect(page.getByRole('heading',{name:'Tiến độ hồ sơ',exact:true})).toHaveCount(1);
  await expect.poll(async()=>{const confirmed=await progress().locator('[data-progress-step][data-complete=true]').count();return (await progress().getByRole('progressbar',{name:'Số bước hồ sơ đã hoàn tất'}).getAttribute('aria-valuenow'))===String(confirmed)}).toBe(true);
  await expect(progress().locator('.nv-dossier-progress-steps')).toHaveAttribute('data-indicator-ready','true');
  await expect(page.locator('.nv-nv-summary:visible')).toHaveCount(0);
  await expect(progress().getByRole('button',{name:'Mở bước '+n+': '+labels[n-1],exact:true})).toHaveAttribute('aria-current','step');
  if(page.viewportSize().width>=1000){const [main,rail]=await Promise.all([page.locator('.nv-dossier-primary').boundingBox(),progress().boundingBox()]);assert(main&&rail&&rail.x>=main.x+main.width+4,'progress must remain to the right of the central column');assert(rail.width>=272&&rail.width/(main.width+rail.width)>=0.31,'progress rail should occupy approximately one third of the working area');const split=await page.locator('.nv-workbench-divider').boundingBox();assert(split&&Math.abs(main.height-rail.height)<2&&Math.abs(split.height-main.height)<2,'Full-height workbench should align all three panes');assert(Math.abs(main.y+main.height-(page.viewportSize().height-8))<4,'Workbench must reach the bottom of the viewport');}

  await expect(page.locator('.nv-accordion-toggle[aria-expanded="true"]:visible')).toHaveCount(1);
  await expect(stage(n).getByRole('button',{name:'Bước '+n+': '+labels[n-1],exact:true})).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('.nv-accordion-content:visible')).toHaveCount(1);
  await expect(page.locator('.nv-accordion-step:visible')).toHaveCount(4);
  await expect(page.getByRole('heading',{name:'Hướng dẫn tạo hồ sơ',exact:true})).toBeVisible();
  for(let i=1;i<=4;i++){if(i===n)continue;await expect(stage(i).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','false');await expect(stage(i).locator('.nv-accordion-content')).toBeHidden();}
 };

 const settleMotion=async()=>{
  await page.evaluate(async()=>{
   const animations=document.querySelector('.nv-dossier-columns')?.getAnimations({subtree:true}).filter(animation=>animation.effect?.getComputedTiming().iterations!==Infinity)??[];
   await Promise.race([Promise.all(animations.map(animation=>animation.finished.catch(()=>{}))),new Promise((_,reject)=>setTimeout(()=>reject(Error('Wizard motion did not settle')),1500))]);
  });
  await expect.poll(()=>page.locator('.nv-dossier-columns').evaluate(node=>node.style.minHeight),{message:'temporary height reservation must be released before measuring the final viewport'}).toBe('');
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await expect.poll(()=>progress().locator('.nv-dossier-progress-steps').evaluate(rail=>{const active=rail.querySelector('[aria-current=step]');if(!active)return false;const r=rail.getBoundingClientRect(),a=active.getBoundingClientRect(),pseudo=getComputedStyle(rail,'::before');const m=new DOMMatrixReadOnly(pseudo.transform==='none'?undefined:pseudo.transform);return Math.abs(m.m41-(a.left-r.left-rail.clientLeft))<2&&Math.abs(m.m42-(a.top-r.top-rail.clientTop))<2&&Math.abs(parseFloat(pseudo.width)-a.width)<2&&Math.abs(parseFloat(pseudo.height)-a.height)<2;}),{message:'gliding indicator must settle on the actual current step'}).toBe(true);
 };
 const transitionSnapshot=()=>page.evaluate(()=>{
  const columns=document.querySelector('.nv-dossier-columns'),probe=window.__financeWizardProbe;
  return {documentId:probe.documentId,scrollX:scrollX,scrollY:scrollY,maxY:Math.max(0,document.documentElement.scrollHeight-innerHeight),mainTop:columns.getBoundingClientRect().top+scrollY,historyLength:history.length,historyKey:history.state?.financeWizardKey};
 });
 const inPlace=async(control,nextStep,{expectMotion=false,reduced=false}={})=>{
  // Include Playwright's click positioning in setup, before measuring app motion.
  await settleMotion();await control.click({trial:true});await settleMotion();
  const columns=await page.locator('.nv-dossier-columns').elementHandle(),before=await transitionSnapshot(),beforeRequests=documentRequests;
  await page.evaluate(()=>{window.__financeWizardProbe.scrollCalls=[];window.__financeWizardProbe.motion=[]});
  await control.click();await step(nextStep);await settleMotion();
  const after=await transitionSnapshot(),probe=await page.evaluate(()=>window.__financeWizardProbe);
  assert.equal(after.documentId,before.documentId,'changing wizard steps must not replace the document');
  assert.equal(documentRequests,beforeRequests,'changing wizard steps must not issue a document navigation');
  assert(await columns.evaluate(node=>node.isConnected),'the wizard columns must remain mounted');
  assert.deepEqual(probe.scrollCalls,[],'wizard transitions must not call a forced scroll API');
  assert(Math.abs(after.mainTop-before.mainTop)<=2,'the wizard top must stay anchored in the page');
  assert(Math.abs(after.scrollX-before.scrollX)<=2,'wizard transitions must not scroll horizontally');
  assert(Math.abs(after.scrollY-Math.min(before.scrollY,after.maxY))<=2,'wizard transition moved the viewport beyond natural document-height clamping');
  if(expectMotion)assert(probe.motion.some(event=>(event.event==='transitionend'||event.event==='animationend')&&event.duration>0.01),'the step change must complete an actual visual transition');
  if(reduced)assert(!probe.motion.some(event=>event.duration>0.01),'reduced-motion must avoid a visible transition');
  await columns.dispose();return {before,after};
 };
 const expandCategory=async(title)=>{const button=page.getByRole('button',{name:title,exact:true});if(await button.getAttribute('aria-expanded')!=='true')await button.click()};
 const currentCase=()=>page.getByRole('region',{name:'Thanh toán nhà cung cấp trong nước',exact:true}).getByRole('button',{name:/^Thanh toán trước khi giao hàng /});
 const differentCase=()=>page.getByRole('region',{name:'Thanh toán nhà cung cấp trong nước',exact:true}).getByRole('button',{name:/^Thanh toán trước khi hoàn thành dịch vụ /});
 await step(1);
 const colors=()=>page.evaluate(()=>{const shell=document.querySelector('.nv-shell');const side=document.querySelector('.nv-sidebar'),head=document.querySelector('.nv-top'),hero=document.querySelector('.nv-dossier-guide .nv-dash-hero');return {theme:shell.dataset.theme,sidebar:getComputedStyle(side).backgroundColor,header:getComputedStyle(head).backgroundColor,hero:getComputedStyle(hero).backgroundImage}});
 const light=await colors();await page.getByRole('button',{name:light.theme==='dark'?'Chuyển nền sáng':'Chuyển nền tối',exact:true}).click();const changedColors=await colors();assert.notEqual(changedColors.sidebar,light.sidebar);assert.notEqual(changedColors.header,light.header);assert.notEqual(changedColors.hero,light.hero);
 await page.getByRole('button',{name:changedColors.theme==='dark'?'Chuyển nền sáng':'Chuyển nền tối',exact:true}).click();await step(1);
 for(let n=2;n<=4;n++){await expect(stage(n)).toHaveAttribute('data-step-state','pending');await expect(stage(n).locator('.nv-accordion-status')).toHaveText('Chưa thực hiện');await expect(stage(n).locator('.nv-accordion-toggle')).toBeDisabled();}
 const initialHeading=stage(1).locator('.nv-accordion-toggle');await initialHeading.click();await expect(initialHeading).toHaveAttribute('aria-expanded','false');await expect(page.locator('.nv-accordion-content:visible')).toHaveCount(0);await initialHeading.click();await step(1);assert.equal(createAttempts.length,0,'Toggling an empty wizard must never create a dossier');
 await expect(page.getByRole('button',{name:'Tiếp tục lập hồ sơ'})).toBeDisabled();
 await expect(page.locator('.nv-business-category-toggle')).toHaveText(['Tạm ứng','Quyết toán','Thanh toán']);
 await expect(page.locator('.nv-business-category-toggle[aria-expanded="true"]')).toHaveCount(0);
 await page.screenshot({path:'wizard-initial-three-groups.png',fullPage:true});
 for(const title of ['Tạm ứng','Quyết toán']){
  await page.getByRole('button',{name:title,exact:true}).click();
  await expect(page.getByRole('region',{name:title,exact:true})).toBeVisible();
  await expect(page.locator('.nv-business-category-toggle[aria-expanded="true"]')).toHaveCount(1);
  assert.equal(createAttempts.length,0,'opening a top-level category must not create a dossier');
 }
 await page.getByRole('button',{name:'Thanh toán',exact:true}).focus();await page.keyboard.press('Enter');
 await expect(page.getByRole('region',{name:'Thanh toán',exact:true})).toBeVisible();
 assert.equal(createAttempts.length,0);
 await expect(progress().locator('[data-progress-step="1"]')).toHaveAttribute('data-complete','false');
 await expect(progress().getByRole('button',{name:'Mở bước 2: Nhập thông tin',exact:true})).toBeDisabled();
 const firstColumns=await page.locator('.nv-dossier-columns').elementHandle(),firstHeading=await stage(1).locator('.nv-accordion-toggle').elementHandle();
 const initialNavigation=await transitionSnapshot(),initialDocumentRequests=documentRequests;
 await currentCase().click();
 await expect(progress().getByText('Trong nước – Thanh toán trước khi giao hàng',{exact:true})).toBeVisible();
 await expect(progress().getByText('Chưa xác nhận kết quả tạo',{exact:true})).toBeVisible();
 await expect(page.locator('.nv-business-category-toggle:enabled')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeInViewport();
 await expect(page.getByRole('button',{name:'Bước 2: Nhập thông tin',exact:true})).toBeDisabled();
 await page.screenshot({path:'wizard-step-1.png',fullPage:true});
 await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeEnabled();
 await step(1);
 await expect(page.getByRole('button',{name:'Bước 2: Nhập thông tin',exact:true})).toBeDisabled();
 const handoff=await inPlace(page.getByRole('button',{name:'Thử lại',exact:true}),2,{expectMotion:true});
 assert.equal(handoff.after.historyLength,handoff.before.historyLength,'new-to-dossier handoff should replace the current history entry');
 assert.equal(handoff.after.historyKey,handoff.before.historyKey,'the same wizard history key must survive creation');
 assert(await firstColumns.evaluate(node=>node.isConnected),'creating a dossier must not remount the wizard columns');
 assert(await firstHeading.evaluate(node=>node.isConnected),'creating a dossier must retain the step-one heading');
 assert.equal((await transitionSnapshot()).documentId,initialNavigation.documentId);
 assert.equal(documentRequests,initialDocumentRequests);
 await firstColumns.dispose();await firstHeading.dispose();
 await page.waitForURL('**/dossiers/'+id+'?reference=*');
 const originalUrl=page.url();
 await step(2);
 await expect(stage(1).locator('.nv-accordion-summary')).toContainText('Thanh toán trước khi giao hàng');
 await expect(stage(1).locator('.nv-accordion-summary')).toContainText('SYNTHETIC-001');
 await expect(stage(1).locator('.nv-wizard-dossier-code')).toContainText('SYNTHETIC-001');
 await expect(stage(1).locator('.nv-wizard-selected-business')).toContainText('Thanh toán trước khi giao hàng');
 await expect(stage(1).locator('.nv-wizard-reselect')).toHaveText('Chọn lại');
 assert(await stage(1).evaluate(el=>getComputedStyle(el).backgroundImage.includes('linear-gradient')),'Completed selection should use the colored background');
 assert.equal(createAttempts.length,2);assert.equal(new Set(createAttempts).size,1,'uncertain create must reuse idempotency key');
 assert.equal(createBodies[0],createBodies[1],'uncertain create must replay the exact serialized body');assert.equal(createReceipts.size,1,'the lost-response retry must resolve one server record');
 await expect(page.getByLabel('Người đề nghị')).toHaveValue('Nhân viên thử nghiệm');
 const compactGeometry=await page.locator('.nv-intake-compact:visible').evaluate(panel=>{
  const rect=k=>{const r=panel.querySelector('.nv-intake-field-'+k).getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}};
  return {width:panel.clientWidth,grid:panel.querySelector('.nv-intake-grid').getBoundingClientRect().height,requester:rect('requester'),department:rect('department'),date:rect('document_date'),purpose:rect('purpose'),amount:rect('requested'),currency:rect('currency'),method:rect('method'),supplementOpen:panel.querySelector('.nv-intake-disclosure').open};
 });
 assert.equal(compactGeometry.supplementOpen,false,'Optional information must be collapsed by default');
 if(compactGeometry.width>=660){
  assert(Math.abs(compactGeometry.requester.y-compactGeometry.department.y)<2&&Math.abs(compactGeometry.requester.y-compactGeometry.date.y)<2,'Name, department and date must share one compact desktop row');
  assert(Math.abs(compactGeometry.amount.y-compactGeometry.currency.y)<2&&Math.abs(compactGeometry.amount.y-compactGeometry.method.y)<2,'Amount, currency and method must share one row');
  assert(compactGeometry.currency.width<compactGeometry.amount.width,'Short currency field should not consume half the form');
  assert(compactGeometry.grid<340,'Initial compact desktop form should remain within 340px');
 }
 console.log('Compact intake geometry:',JSON.stringify(compactGeometry));

 await expect(page.getByText('Danh sách chứng từ kèm theo',{exact:true})).toHaveCount(0);
 await expect(page.getByText('Nâng cao',{exact:true})).toHaveCount(0);
 await page.getByLabel('Nội dung / lý do').fill('Chi phí thử nghiệm');
 await page.getByLabel('Số tiền đề nghị').fill('12000');
 await page.getByLabel('Hình thức thanh toán').selectOption('Chuyển khoản');
 await page.getByLabel('Số tài khoản').fill('00123');
 const purposeNode=await page.getByLabel('Nội dung / lý do').elementHandle(),accountNode=await page.getByLabel('Số tài khoản').elementHandle();
 const formHeading=stage(2).locator('.nv-accordion-toggle');
 await expect(stage(1)).toHaveAttribute('data-step-state','complete');await expect(stage(1).locator('.nv-accordion-status')).toHaveText('Hoàn tất');
 await formHeading.click();await expect(formHeading).toHaveAttribute('aria-expanded','false');await expect(page.locator('.nv-accordion-content:visible')).toHaveCount(0);
 assert(await purposeNode.evaluate(node=>node.isConnected&&node.value==='Chi phí thử nghiệm'),'Collapsing must preserve the original dirty input');
 await formHeading.click();await step(2);await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 assert(await purposeNode.evaluate(node=>node.isConnected),'Reopening cannot remount the form');

 const splitter=page.getByRole('separator',{name:'Điều chỉnh độ rộng cột tiến độ'});
 await expect(splitter).toBeVisible();await expect(splitter).toHaveAttribute('aria-valuenow','34');
 const initialRail=(await progress().boundingBox()).width;
 const handle=await splitter.boundingBox();assert(handle);
 await page.mouse.move(handle.x+handle.width/2,handle.y+Math.min(30,handle.height/2));
 await page.mouse.down();await page.mouse.move(handle.x-75,handle.y+Math.min(30,handle.height/2),{steps:8});await page.mouse.up();
 await expect.poll(async()=>(await progress().boundingBox()).width).toBeGreaterThan(initialRail+30);
 assert(await purposeNode.evaluate(node=>node.isConnected&&node.value==='Chi phí thử nghiệm'),'dragging workbench must not remount or clear fields');
 assert.equal(createAttempts.length,2,'resize must not issue a create request');
 await splitter.focus();await page.keyboard.press('End');await expect(splitter).toHaveAttribute('aria-valuenow','46');
 await page.getByRole('button',{name:'Đặt lại độ rộng Workbench'}).click();await expect(splitter).toHaveAttribute('aria-valuenow','34');
 await expect.poll(async()=>Math.abs((await progress().boundingBox()).width-initialRail)).toBeLessThan(2);

 const beforeBack=await transitionSnapshot();let backNotice='';
 page.once('dialog',async dialog=>{backNotice=dialog.message();await dialog.dismiss()});
 await page.goBack();await page.waitForURL(originalUrl);
 assert.match(backNotice,/chưa được lưu|chưa lưu/,'browser Back must ask before leaving dirty information');
 assert.equal((await transitionSnapshot()).historyKey,beforeBack.historyKey,'cancelled Back must restore the wizard history state');
 await page.getByRole('button',{name:'Thu gọn menu',exact:true}).click();
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 assert(await page.getByLabel('Nội dung / lý do').evaluate((node,prior)=>node===prior,purposeNode),'an unrelated workspace rerender after cancelled Back must preserve the exact dirty input node');
 assert(await page.getByLabel('Số tài khoản').evaluate((node,prior)=>node===prior,accountNode),'cancelled Back must preserve the bank input node');
 assert.equal(page.url(),originalUrl);assert.equal(createAttempts.length,2);
 await page.getByRole('button',{name:'Mở rộng menu',exact:true}).click();
 const beforeChooseAgain=createAttempts.length;
 await inPlace(page.getByRole('button',{name:'Chọn lại',exact:true}),1);
 await expect(stage(2)).toBeVisible();await expect(stage(2).locator('.nv-accordion-content')).toBeHidden();
 await expect(page.locator('.nv-business-category-toggle')).toHaveText(['Tạm ứng','Quyết toán','Thanh toán']);
 await page.screenshot({path:'wizard-choose-again.png',fullPage:true});
 for(const title of ['Tạm ứng','Quyết toán','Thanh toán'])await expandCategory(title);
 assert.equal(createAttempts.length,beforeChooseAgain,'Chọn lại and category toggles must not POST');
 await inPlace(currentCase(),2,{expectMotion:true});
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 assert(await page.getByLabel('Nội dung / lý do').evaluate((node,prior)=>node===prior,purposeNode),'current-case resume must retain the actual input node');
 assert(await page.getByLabel('Số tài khoản').evaluate((node,prior)=>node===prior,accountNode),'current-case resume must retain the bank input node');
 assert.equal(createAttempts.length,beforeChooseAgain,'choosing the current case must reuse the same dossier');
 await inPlace(page.getByRole('button',{name:'Chọn lại',exact:true}),1);
 await inPlace(stage(1).getByRole('button',{name:'Tiếp tục hồ sơ này',exact:true}),2,{expectMotion:true});
 assert(await purposeNode.evaluate(node=>node.isConnected),'returning from the chooser must not remount dirty inputs');
 await purposeNode.dispose();await accountNode.dispose();
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 await expect(page.getByLabel('Số tài khoản')).toHaveValue('00123');
 assert.deepEqual(requests,['create'],'returning to step one must not create another dossier');
 await page.screenshot({path:'wizard-step-2.png',fullPage:true});
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await step(3);
 await expect(stage(2).locator('.nv-accordion-summary')).toContainText('Chi phí thử nghiệm');
 await expect(stage(2).locator('.nv-accordion-summary')).toContainText('12000 VND');

 await expect(page.getByText('Danh sách chứng từ kèm theo',{exact:true})).toBeVisible();
 await expect(progress().getByRole('navigation').getByText('0 / 5 mục bắt buộc đã bổ sung',{exact:true})).toBeVisible();
 await expect(page.getByRole('row',{name:'Đề nghị thanh toán của NCC',exact:true}).getByText('Thiếu – cần bổ sung',{exact:true})).toBeVisible();
 await expect(page.getByRole('row',{name:'Tài liệu giải trình bổ sung',exact:true}).getByText('Chưa bổ sung (tùy chọn)',{exact:true})).toBeVisible();
 await page.getByLabel('Đính kèm Đề nghị thanh toán của NCC',{exact:true}).setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nsynthetic test\n%%EOF')});
 await expect(page.getByText('synthetic.pdf',{exact:true})).toBeVisible({timeout:20000});
 await expect(progress().getByRole('navigation').getByText('1 / 5 mục bắt buộc đã bổ sung',{exact:true})).toBeVisible();
 await page.screenshot({path:'wizard-step-3.png',fullPage:true});
 await page.getByRole('button',{name:'Tiếp tục kiểm tra'}).click();
 await step(4);
 await expect(stage(3).locator('.nv-accordion-summary')).toContainText('1 / 5');
 await expect(page.locator('.nv-review-fields dd').getByText('Chi phí thử nghiệm',{exact:true})).toBeVisible();
 await expect(page.getByText(/Hồ sơ đã lưu để tiếp tục chuẩn bị/)).toBeVisible();
 await expect(page.getByRole('button',{name:'Gửi duyệt',exact:true})).toHaveCount(0);
 await expect(progress().getByText('Còn 4 mục cần hoàn thiện',{exact:true})).toBeVisible();
 await expect(progress().locator('[data-progress-step="3"]')).toHaveAttribute('data-complete','false');
 await expect(progress().locator('[data-progress-step="4"]')).toHaveAttribute('data-complete','false');
 await page.screenshot({path:'wizard-step-4.png',fullPage:true});
 await page.getByRole('button',{name:'Quay lại',exact:true}).click();
 await step(3);
 await expect(page.getByText('synthetic.pdf',{exact:true})).toBeVisible();
 await stage(2).locator('.nv-accordion-toggle').focus();
 await page.keyboard.press('Enter');
 await step(2);
 await expect(page.getByLabel('Số tài khoản')).toHaveValue('00123');
 assert.equal(page.url(),originalUrl);
 assert.deepEqual(requests,['create','DRAFT_INTAKE','SUPPLIER_PAYMENT_REQUEST']);
 await page.reload();
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await step(3);
 await expect(page.getByText('synthetic.pdf',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});
 await expect(progress()).toBeVisible();
 await expect(page.locator('.nv-workbench-divider')).toBeHidden();
 const [mobileMain,mobileProgress]=await Promise.all([page.locator('.nv-dossier-primary').boundingBox(),progress().boundingBox()]);assert(mobileMain&&mobileProgress&&mobileProgress.y+mobileProgress.height<=mobileMain.y,'mobile progress must stack above the form');
 assert(await progress().locator('button:visible').evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().height>=40)),'mobile progress controls must retain touch targets');
 await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),{message:'mobile layout must settle without horizontal overflow'}).toBe(true);
 await expect(page.getByLabel('Đính kèm Đề nghị thanh toán của NCC',{exact:true})).toHaveCSS('opacity','0');
 assert(await page.locator('.nv-nv-checklist tbody tr').evaluateAll(rows=>rows.every(row=>{
  const box=row.getBoundingClientRect();
  return [...row.querySelectorAll('td,.nv-control')].filter(el=>el.getClientRects().length).every(el=>{const rect=el.getBoundingClientRect();return rect.bottom<=box.bottom+2&&rect.top>=box.top-2});
 })),'mobile document controls overflow their card');
 await page.screenshot({path:'wizard-mobile.png',fullPage:true});

 // Re-selecting a different business is explicit, guarded, and creates a separate record.
 await stage(2).locator('.nv-accordion-toggle').click();await step(2);
 await page.getByLabel('Nội dung / lý do').fill('Nội dung chưa lưu cần được giữ');
 const dirtyNode=await page.getByLabel('Nội dung / lý do').elementHandle();
 await inPlace(page.getByRole('button',{name:'Chọn lại',exact:true}),1);
 await expandCategory('Thanh toán');
 const beforeChange=createAttempts.length,oldUrl=page.url(),oldDossierCount=dossiers.size;
 let confirmation='';
 page.once('dialog',async dialog=>{confirmation=dialog.message();assert.equal(createAttempts.length,beforeChange,'confirmation must precede any POST');await dialog.dismiss()});
 await differentCase().click();
 assert.equal(confirmation,'Đổi nghiệp vụ sẽ mở hồ sơ mới. Thông tin chưa lưu trong hồ sơ hiện tại sẽ không được chuyển sang. Bạn có muốn tiếp tục?');
 assert.equal(createAttempts.length,beforeChange,'cancelling a business change must not POST');
 assert.equal(dossiers.size,oldDossierCount);assert.equal(page.url(),oldUrl);
 assert(await dirtyNode.evaluate(node=>node.isConnected&&node.value==='Nội dung chưa lưu cần được giữ'),'cancelling must preserve the dirty input node and value');
 await inPlace(stage(1).getByRole('button',{name:'Tiếp tục hồ sơ này',exact:true}),2);
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Nội dung chưa lưu cần được giữ');

 await page.emulateMedia({reducedMotion:'reduce'});
 await inPlace(page.getByRole('button',{name:'Chọn lại',exact:true}),1,{reduced:true});
 await inPlace(stage(1).getByRole('button',{name:'Tiếp tục hồ sơ này',exact:true}),2,{reduced:true});
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Nội dung chưa lưu cần được giữ');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await inPlace(page.getByRole('button',{name:'Chọn lại',exact:true}),1);
 await expandCategory('Thanh toán');
 confirmation='';
 page.once('dialog',async dialog=>{confirmation=dialog.message();assert.equal(createAttempts.length,beforeChange,'confirmation must precede the new POST');await dialog.accept()});
 await inPlace(differentCase(),2,{expectMotion:true});
 await page.waitForURL('**/dossiers/'+nextId+'?reference=*');
 assert.equal(confirmation,'Đổi nghiệp vụ sẽ mở hồ sơ mới. Thông tin chưa lưu trong hồ sơ hiện tại sẽ không được chuyển sang. Bạn có muốn tiếp tục?');
 assert.equal(createAttempts.length,beforeChange+1);assert.equal(createReceipts.size,2);
 assert.notEqual(createAttempts.at(-1),createAttempts[0],'an explicit new dossier needs its own idempotency key');
 assert.equal(dossiers.get(id),d,'the previous dossier must remain available unchanged');
 assert.equal(dossiers.get(nextId).id,nextId);assert(docs.some(doc=>doc.dossier_id===id),'previous attachments must remain on the previous dossier');
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('');
 await expect(progress().locator('.nv-dossier-progress-facts').getByText('SYNTHETIC-002',{exact:true})).toBeVisible();
 await dirtyNode.dispose();
 // Explicitly starting another wizard gets its own history identity; the same URL stays a no-op.
 await page.setViewportSize({width:1366,height:900});
 const sidebar=()=>page.getByRole('navigation',{name:'Điều hướng',exact:true});
 const priorWizard=await transitionSnapshot(),beforeFreshPosts=createAttempts.length,beforeFreshDocumentRequests=documentRequests;
 await sidebar().getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 await page.waitForURL(origin+'/dossiers/new');await step(1);
 await expect(page.locator('.nv-business-category-toggle')).toHaveText(['Tạm ứng','Quyết toán','Thanh toán']);
 await expect(page.locator('.nv-business-category-toggle[aria-expanded="true"]')).toHaveCount(0);
 await expect(progress().locator('.nv-dossier-progress-facts').getByText('Chưa tạo hồ sơ',{exact:true})).toBeVisible();
 await expect(page.getByLabel('Nội dung / lý do')).toHaveCount(0);
 const freshWizard=await transitionSnapshot(),freshColumns=await page.locator('.nv-dossier-columns').elementHandle();
 assert.notEqual(freshWizard.historyKey,priorWizard.historyKey,'explicit new wizard must get a new history identity');
 await sidebar().getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 const sameWizard=await transitionSnapshot();
 assert.equal(sameWizard.historyKey,freshWizard.historyKey,'same-URL create must not reset the current wizard key');
 assert.equal(sameWizard.historyLength,freshWizard.historyLength,'same-URL create must not add another history entry');
 assert(await freshColumns.evaluate(node=>node.isConnected),'same-URL create must not remount the chooser');
 await freshColumns.dispose();
 await sidebar().getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();
 await page.waitForURL(origin+'/dossiers');
 await expect(page.getByRole('link',{name:'SYNTHETIC-001',exact:true})).toBeVisible();
 await expect(page.getByRole('link',{name:'SYNTHETIC-002',exact:true})).toBeVisible();
 await sidebar().getByRole('link',{name:'Tạo hồ sơ',exact:true}).click();
 await page.waitForURL(origin+'/dossiers/new');await step(1);
 assert.notEqual((await transitionSnapshot()).historyKey,freshWizard.historyKey,'another explicit new flow needs a fresh key');
 await page.goBack();await page.waitForURL(origin+'/dossiers');
 await page.goBack();await page.waitForURL(origin+'/dossiers/new');await step(1);
 assert.equal((await transitionSnapshot()).historyKey,freshWizard.historyKey,'browser back must restore the matching fresh-wizard entry');
 await expect(progress().locator('.nv-dossier-progress-facts').getByText('Chưa tạo hồ sơ',{exact:true})).toBeVisible();
 await expect(page.locator('.nv-business-category-toggle[aria-expanded="true"]')).toHaveCount(0);
 assert.equal(createAttempts.length,beforeFreshPosts,'fresh chooser, list and browser back must not create records');
 assert.equal(documentRequests,beforeFreshDocumentRequests,'wizard/list history must remain same-document navigation');
 assert.equal((await transitionSnapshot()).documentId,priorWizard.documentId);
 // The created ID is still in the creation navigation context on history traversal and refresh.
 await page.goBack();await page.waitForURL('**/dossiers/'+nextId+'?reference=*');await step(2);
 await page.reload();await step(2);
 await sidebar().getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();await page.waitForURL(origin+'/dossiers');
 await page.getByRole('link',{name:'SYNTHETIC-002',exact:true}).click();await page.waitForURL(origin+'/dossiers/'+nextId);
 await expect(sidebar().getByRole('link',{name:'Hồ sơ của tôi',exact:true})).toHaveAttribute('aria-current','page');
 await expect(sidebar().getByRole('link',{name:'Tạo hồ sơ',exact:true})).not.toHaveAttribute('aria-current','page');
 await expect(page.getByRole('navigation',{name:'Đường dẫn điều hướng',exact:true}).locator('[aria-current=page]')).toHaveText('Chi tiết hồ sơ');
 await page.reload();
 await expect(sidebar().getByRole('link',{name:'Hồ sơ của tôi',exact:true})).toHaveAttribute('aria-current','page');
 assert.equal(createAttempts.length,beforeFreshPosts,'navigation context must not create records');
 assert.deepEqual(errors,[]);
 console.log('PASS: Chromium in-place wizard: same document and wizard nodes, anchored scroll, actual/reduced motion, Chọn lại/current-case resume, dirty cancel/confirmed new dossier, exact uncertain retry, preserved saved data, document upload, persistent progress, mobile geometry and isolated new-wizard history');
}finally{await context.close();await browser.close();if(server.listening)await new Promise(r=>server.close(r))}
