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
const docs=[],files=new Map(),requests=[],errors=[],createAttempts=[];
const context=await browser.newContext({viewport:{width:1366,height:900}});
try{
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname,m=req.method(),body=()=>req.postDataJSON();
  const json=(obj,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'v'+d.version},body:JSON.stringify(obj)});
  if(u.hostname==='storage.synthetic.invalid'){
   const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'PUT,OPTIONS','Access-Control-Allow-Headers':'content-type,if-none-match,x-amz-checksum-sha256'};
   if(m==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const docId=p.slice(1);files.set(docId,req.postDataBuffer());return route.fulfill({status:200,headers:cors,body:''});
  }
  if(u.origin!==origin)return route.abort();
  if(p==='/auth/userinfo')return json({name:'Nhân viên thử nghiệm',email:'synthetic@example.invalid'});
  if(p==='/v1/session/scope')return json({actor_id:'00000000-0000-0000-0000-000000000001',company_id:company,company_name:'Synthetic Company',can_create_dossier:true,roles:['REQUESTER']});
  if(p==='/product-api/dossier-types/runtime')return json({items:[]});
  if(p==='/v1/dossiers'&&m==='POST'){assert.equal(body().kind,'PAYMENT');createAttempts.push(req.headers()['idempotency-key']);if(createAttempts.length===1)return json({message:'Synthetic temporary failure'},503);requests.push('create');return json(d,201)}
  const base='/v1/dossiers/'+id;
  if(p===base)return json(d);
  if(p===base+'/revision-form')return json(null);
  if(p===base+'/documents'&&m==='GET')return json({items:docs});
  if(p===base+'/documents'&&m==='POST'){
   const b=body(),docId='00000000-0000-0000-0000-'+String(1000+docs.length).padStart(12,'0');
   docs.push({id:docId,dossier_id:id,kind:b.kind,file_name:b.file_name,sha256:b.sha256,state:'PENDING_UPLOAD',revision:d.revision,mime:b.mime,bytes:b.bytes});d.version++;requests.push(b.kind);
   return json({document_id:docId,required_sha256:b.sha256},201)
  }
  const match=p.match(/\/documents\/([0-9a-f-]+)\/(upload-grants|finalize|download|content)$/);
  if(match){
   const doc=docs.find(x=>x.id===match[1]);assert(doc);
   if(match[2]==='upload-grants'){d.version++;return json({document_id:doc.id,upload_url:'https://storage.synthetic.invalid/'+doc.id,content_type:doc.mime,checksum_sha256_base64:Buffer.from(doc.sha256,'hex').toString('base64'),generation:1,expires_at:new Date(Date.now()+600000).toISOString()},201)}
   if(match[2]==='finalize'){const b=files.get(doc.id);assert(b);assert.equal(createHash('sha256').update(b).digest('hex'),doc.sha256);doc.state='CLEAN';d.version++;return json({id:doc.id,state:'SUCCEEDED',progress:100},202)}
   if(match[2]==='download')return json({url:base+'/documents/'+doc.id+'/content?grant=synthetic',sha256:doc.sha256,expires_at:new Date(Date.now()+600000).toISOString()});
   if(match[2]==='content')return route.fulfill({status:200,contentType:doc.mime,body:files.get(doc.id)});
  }
  if(p.startsWith('/v1/jobs/'))return json({id:p.split('/').pop(),state:'SUCCEEDED',progress:100});
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')||p.startsWith('/profile-api/'))return json({items:[]});
  return route.continue();
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 await page.goto(origin+'/dossiers/new');
 const labels=['Chọn nghiệp vụ','Nhập thông tin','Tải chứng từ','Kiểm tra & hoàn tất'];
 const stage=(n)=>page.locator('.nv-accordion-step[data-wizard-step="'+n+'"]');
 const progress=()=>page.getByRole('complementary',{name:'Tiến độ hồ sơ',exact:true});
 const step=async(n)=>{
  await expect(progress()).toBeVisible();await expect(progress()).toHaveCount(1);
  await expect(page.getByRole('heading',{name:'Tiến độ hồ sơ',exact:true})).toHaveCount(1);
  await expect(page.locator('.nv-nv-summary:visible')).toHaveCount(0);
  await expect(progress().getByRole('button',{name:'Mở bước '+n+': '+labels[n-1],exact:true})).toHaveAttribute('aria-current','step');
  if(page.viewportSize().width>=1000){const [main,rail]=await Promise.all([page.locator('.nv-dossier-primary').boundingBox(),progress().boundingBox()]);assert(main&&rail&&rail.x>=main.x+main.width+4,'progress must remain to the right of the central column');}

  await expect(page.locator('.nv-accordion-toggle[aria-expanded="true"]:visible')).toHaveCount(1);
  await expect(stage(n).getByRole('button',{name:'Bước '+n+': '+labels[n-1],exact:true})).toHaveAttribute('aria-expanded','true');
  await expect(page.locator('.nv-accordion-content:visible')).toHaveCount(1);
  await expect(page.locator('.nv-accordion-step:visible')).toHaveCount(n);
  for(let i=1;i<n;i++){await expect(stage(i).locator('.nv-accordion-toggle')).toHaveAttribute('aria-expanded','false');await expect(stage(i).locator('.nv-accordion-content')).toBeHidden();}
 };
 await step(1);
 await expect(page.getByRole('button',{name:'Tiếp tục lập hồ sơ'})).toBeDisabled();
 await expect(page.locator('.nv-business-category-toggle')).toHaveText(['Tạm ứng','Quyết toán','Thanh toán']);
 await expect(page.locator('.nv-business-category-toggle[aria-expanded="true"]')).toHaveCount(0);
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
 await page.getByRole('region',{name:'Thanh toán nhà cung cấp trong nước',exact:true}).getByRole('button',{name:/^Thanh toán trước khi giao hàng /}).click();
 await expect(progress().getByText('Trong nước – Thanh toán trước khi giao hàng',{exact:true})).toBeVisible();
 await expect(progress().getByText('Chưa xác nhận kết quả tạo',{exact:true})).toBeVisible();
 await expect(page.locator('.nv-business-category-toggle:enabled')).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeInViewport();
 await expect(page.getByRole('button',{name:'Bước 2: Nhập thông tin',exact:true})).toHaveCount(0);
 await page.screenshot({path:'wizard-step-1.png',fullPage:true});
 await expect(page.getByRole('button',{name:'Thử lại',exact:true})).toBeEnabled();
 await step(1);
 await expect(page.getByRole('button',{name:'Bước 2: Nhập thông tin',exact:true})).toHaveCount(0);
 await page.getByRole('button',{name:'Thử lại',exact:true}).click();
 await page.waitForURL('**/dossiers/'+id+'?reference=*');
 const originalUrl=page.url();
 await step(2);
 await expect(stage(1).locator('.nv-accordion-summary')).toContainText('Thanh toán trước khi giao hàng');
 await expect(stage(1).locator('.nv-accordion-summary')).toContainText('SYNTHETIC-001');
 assert.equal(createAttempts.length,2);assert.equal(new Set(createAttempts).size,1,'uncertain create must reuse idempotency key');
 await expect(page.getByLabel('Người đề nghị')).toHaveValue('Nhân viên thử nghiệm');
 await expect(page.getByText('Danh sách chứng từ kèm theo',{exact:true})).toHaveCount(0);
 await expect(page.getByText('Nâng cao',{exact:true})).toHaveCount(0);
 await page.getByLabel('Nội dung / lý do').fill('Chi phí thử nghiệm');
 await page.getByLabel('Số tiền đề nghị').fill('12000');
 await page.getByLabel('Hình thức thanh toán').selectOption('Chuyển khoản');
 await page.getByLabel('Số tài khoản').fill('00123');
 await stage(1).locator('.nv-accordion-toggle').click();
 await step(1);
 await expect(stage(2)).toBeHidden();
 await stage(1).getByRole('button',{name:'Tiếp tục',exact:true}).click();
 await step(2);
 await expect(page.getByLabel('Nội dung / lý do')).toHaveValue('Chi phí thử nghiệm');
 await expect(page.getByLabel('Số tài khoản')).toHaveValue('00123');
 assert.deepEqual(requests,['create'],'returning to step one must not create another dossier');
 await page.screenshot({path:'wizard-step-2.png',fullPage:true});
 await page.getByRole('button',{name:'Lưu và tiếp tục',exact:true}).click();
 await step(3);
 await expect(stage(2).locator('.nv-accordion-summary')).toContainText('Chi phí thử nghiệm');
 await expect(stage(2).locator('.nv-accordion-summary')).toContainText('12000 VND');
 await expect(stage(3).locator('.nv-accordion-toggle')).toBeFocused();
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
 const [mobileMain,mobileProgress]=await Promise.all([page.locator('.nv-dossier-primary').boundingBox(),progress().boundingBox()]);assert(mobileMain&&mobileProgress&&mobileProgress.y+mobileProgress.height<=mobileMain.y,'mobile progress must stack above the form');
 assert(await progress().locator('button').evaluateAll(nodes=>nodes.every(node=>node.getBoundingClientRect().height>=40)),'mobile progress controls must retain touch targets');
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+2),'mobile page overflows');
 await expect(page.getByLabel('Đính kèm Đề nghị thanh toán của NCC',{exact:true})).toHaveCSS('opacity','0');
 assert(await page.locator('.nv-nv-checklist tbody tr').evaluateAll(rows=>rows.every(row=>{
  const box=row.getBoundingClientRect();
  return [...row.querySelectorAll('td,.nv-control')].filter(el=>el.getClientRects().length).every(el=>{const rect=el.getBoundingClientRect();return rect.bottom<=box.bottom+2&&rect.top>=box.top-2});
 })),'mobile document controls overflow their card');
 await page.screenshot({path:'wizard-mobile.png',fullPage:true});
 assert.deepEqual(errors,[]);
 console.log('PASS: Chromium synthetic three-category flow and persistent progress columns: sequential reveal, one expanded step, collapsed summaries, keyboard return, failed-create retry, preserved unsaved/saved data and attachments, no duplicate dossier, mobile no viewport overflow');
}finally{await context.close();await browser.close();if(server.listening)await new Promise(r=>server.close(r))}
