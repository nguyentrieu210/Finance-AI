// Synthetic UI/authorization-boundary regression. Does not exercise a live API or mutate business data.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {resolve,extname} from 'node:path';
import {chromium,expect} from '@playwright/test';
const dist=resolve('dist');
const server=createServer(async(req,res)=>{
 try{
  const pathname=new URL(req.url,'http://localhost').pathname;
  const file=extname(pathname)?resolve(dist,'.'+pathname):resolve(dist,'index.html');
  if(!file.startsWith(dist+'/'))throw Error('path');
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.html':'text/html','.png':'image/png','.ico':'image/x-icon'}[extname(file)]??'application/octet-stream'));
  res.end(await readFile(file));
 }catch{res.writeHead(404);res.end()}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({headless:true,...(process.env.FINANCE_WORKSPACE_CHROMIUM?{executablePath:process.env.FINANCE_WORKSPACE_CHROMIUM}:{})});
const id='00000000-0000-0000-0000-0000000000ab',company='00000000-0000-0000-0000-00000000000a';
const dossier={id,company_id:company,kind:'PAYMENT',status:'NEEDS_INPUT',code:'SYNTHETIC-001',revision:1,version:3,updated_at:'2026-11-30T05:00:00Z'};
async function scenario(role){
 const calls=[],errors=[];let largePage=false;
 const context=await browser.newContext({viewport:{width:1366,height:900}});
 await context.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),p=u.pathname;
  if(u.origin!==origin)return route.abort();
  const json=(value,status=200)=>route.fulfill({status,contentType:'application/json',headers:{'Finance-Version':'"v1:dossier:'+id+':3"'},body:JSON.stringify(value)});
  if(p==='/auth/userinfo')return json({name:'Người thử nghiệm',email:'synthetic@example.invalid'});
  if(p==='/health/ready')return json({ready:true});
  if(p==='/v1/session/scope')return json({actor_id:id,company_id:company,company_name:'Synthetic',can_create_dossier:role==='REQUESTER',roles:[role]});
  if(p.startsWith('/v1/')||p.startsWith('/product-api/')){
   assert.equal(req.method(),'GET','dashboard must remain read-only');calls.push(p+u.search);
   if(p==='/v1/dashboard')return json({items:[
    {name:'dossiers.total',value:'9',unit:'case',as_of:dossier.updated_at},
    {name:'dossiers.needs_input',value:'3',unit:'case',as_of:dossier.updated_at},
    {name:'dossiers.draft',value:'0',unit:'case',as_of:dossier.updated_at},
    {name:'dossiers.returned_current',value:'25',unit:'VND',as_of:dossier.updated_at}
   ]});
   if(p==='/v1/dossiers')return json({items:largePage?Array.from({length:150},(_,i)=>({...dossier,id:'00000000-0000-0000-0000-'+String(i+100).padStart(12,'0'),code:'SYN-LARGE-'+String(i+1).padStart(3,'0')})):[dossier],next_cursor:'next'});
   if(p==='/v1/review/queue')return json({items:[{...dossier,status:'ACCOUNTING_REVIEW'}]});
   if(p==='/product-api/approvals')return json({items:[{dossier_id:id,code:'SYNTHETIC-APPROVAL',type_name:'Thanh toán',amount:'12000',currency:'VND',stage_name:'Cấp kiểm tra'}],next_after:'next'});
   if(p==='/v1/dossiers/'+id)return json(dossier);
   if(p==='/v1/dossiers/'+id+'/revision-form')return json(null);
   if(p==='/v1/dossiers/'+id+'/documents')return json({items:[]});
   return json({items:[]});
  }
  return route.continue();
 });
 const page=await context.newPage();page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));
 await page.goto(origin+'/');
 await expect(page.getByLabel('Thao tác công việc')).toBeVisible();
 await expect(page.locator('.nv-dash-hero')).toHaveCount(0);
 if(role==='REQUESTER'){
  await expect(page.getByRole('link',{name:'Cần bổ sung: 3 hồ sơ',exact:true})).toHaveAttribute('href','/dossiers?status=NEEDS_INPUT');
  await expect(page.getByRole('link',{name:'Bị trả lại: Chưa có số liệu',exact:true})).toContainText('—');
  await expect(page.getByRole('link',{name:'Đang lập: 0 hồ sơ',exact:true})).toHaveAttribute('href','/dossiers?status=DRAFT');
  await expect(page.locator('.nv-dashboard').getByRole('button',{name:'Tạo hồ sơ',exact:true})).toBeVisible();
  assert(!calls.some(p=>p.startsWith('/v1/review/queue')||p.startsWith('/product-api/approvals')));
  // Fixed-order dock group, unique routes and guarded native history.
  const nav=page.getByRole('navigation',{name:'Điều hướng',exact:true});
  const tabs=page.locator('.nv-dock-title');
  await expect(tabs).toHaveText(['Tổng quan']);
  await nav.getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();
  await page.waitForURL(origin+'/dossiers');
  await expect(tabs).toHaveText(['Tổng quan','Hồ sơ của tôi']);
  await nav.getByRole('link',{name:'Hồ sơ của tôi',exact:true}).click();
  await expect(tabs).toHaveCount(2);
  await nav.getByRole('link',{name:'Trình ký',exact:true}).click();
  await page.waitForURL(origin+'/signing');
  await expect(tabs).toHaveText(['Tổng quan','Hồ sơ của tôi','Trình ký']);
  await tabs.filter({hasText:/^Hồ sơ của tôi$/}).click();
  await page.waitForURL(origin+'/dossiers');
  await expect(tabs).toHaveCount(3);
  await page.getByRole('button',{name:'Đóng Trình ký',exact:true}).click();
  await expect(tabs).toHaveText(['Tổng quan','Hồ sơ của tôi']);
  assert.equal(page.url(),origin+'/dossiers');
  await page.getByRole('button',{name:'Đóng Hồ sơ của tôi',exact:true}).click();
  await page.waitForURL(origin+'/');
  await expect(tabs).toHaveText(['Tổng quan']);
  await expect(page.getByLabel('Thao tác công việc')).toBeVisible();
  await page.screenshot({path:'/tmp/finance-simple-dashboard-desktop.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'mobile dashboard must not overflow viewport');
  for(const button of await page.locator('.nv-dashboard button:visible').all()){
   const box=await button.boundingBox();assert(box&&box.height>=40,'mobile dashboard controls need 40px targets');
  }
  await page.screenshot({path:'/tmp/finance-simple-dashboard-mobile.png',fullPage:true});
  await page.goto(origin+'/dossiers/'+id+'/documents');
  await expect(page.getByRole('navigation',{name:'Điều hướng hồ sơ'})).toBeVisible();
  await expect(page.getByRole('link',{name:'Nội dung hồ sơ',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:/^Thao tác khác/})).toBeVisible();
  await expect(page.getByRole('button',{name:'Nâng cao',exact:true})).toHaveCount(0);
  // TanStack sorting/windowing must never change server records or selection totals.
  largePage=true;await page.setViewportSize({width:1366,height:900});await page.goto(origin+'/dossiers');
  const grid=page.locator('.nv-kit-datagrid');const table=grid.locator('table');
  await expect(table).toHaveAttribute('aria-rowcount','151');
  await expect(grid.getByText(/150\/150 dòng trên trang/)).toBeVisible();
  const scroll=grid.locator('.nv-grid-virtualized');await expect(scroll).toBeVisible();
  assert((await grid.locator('tbody tr[data-index]').count())<150,'large grid must window rows');
  await grid.getByRole('checkbox',{name:'Chọn mọi dòng đang hiển thị'}).check();
  await expect(grid.getByText(/Đã chọn 150/)).toBeVisible();
  await scroll.evaluate(el=>{el.scrollTop=el.scrollHeight});
  await expect(grid.getByRole('link',{name:'SYN-LARGE-150',exact:true})).toBeVisible();
  await grid.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('SYN-LARGE-010');
  await expect(table).toHaveAttribute('aria-rowcount','2');
  await expect(grid.getByText(/Đã chọn 0/)).toBeVisible();
  await expect(grid.getByRole('link',{name:'SYN-LARGE-010',exact:true})).toBeVisible();

 }else{
  await expect(page.locator('.nv-dashboard-tasks')).toHaveCount(0);
  await expect(page.locator('.nv-dashboard').getByRole('button',{name:'Tạo hồ sơ',exact:true})).toHaveCount(0);
  assert(!calls.some(p=>p.startsWith('/v1/dashboard')||p.startsWith('/v1/dossiers?')));
  if(role==='ACCOUNTANT'){
   await expect(page.locator('.nv-dashboard').getByRole('button',{name:'Kiểm soát',exact:true})).toBeVisible();
   assert(calls.some(p=>p.startsWith('/v1/review/queue')));
   assert(!calls.some(p=>p.startsWith('/product-api/approvals')));
  }
  if(role==='FINANCE_APPROVER'){
   await expect(page.locator('.nv-dashboard').getByText('SYNTHETIC-APPROVAL',{exact:true})).toBeVisible();
   await expect(page.locator('.nv-dashboard').getByText('12000 VND',{exact:true})).toBeVisible();
   assert(calls.some(p=>p.startsWith('/product-api/approvals')));
   assert(!calls.some(p=>p.startsWith('/v1/review/queue')));
  }
 }
 if(role==='POLICY_ADMIN'){
  await page.goto(origin+'/admin/ui-kit');
  await expect(page.getByText('Nam Việt UI Kit · v5')).toBeVisible();
  const tablist=page.getByRole('tablist',{name:'Tab minh họa'});
  await tablist.getByRole('tab',{name:'Thông tin',exact:true}).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tablist.getByRole('tab',{name:'Chi tiết',exact:true})).toHaveAttribute('aria-selected','true');
  await page.keyboard.press('ArrowRight');
  await expect(tablist.getByRole('tab',{name:'Thông tin',exact:true})).toHaveAttribute('aria-selected','true');
  assert.equal(await page.locator('.nv-shell').evaluate(el=>getComputedStyle(el).getPropertyValue('--nv-brand-color').trim()),'#cf1322');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).getPropertyValue('--primary-6').replace(/\s/g,'')),'207,19,34');
  await page.getByRole('button',{name:'Chuyển nền tối'}).click();
  await expect(page.locator('body')).toHaveAttribute('arco-theme','dark');
  assert.equal(await page.evaluate(()=>getComputedStyle(document.body).getPropertyValue('--primary-6').replace(/\s/g,'')),'255,130,146');
 }
 assert.deepEqual(errors,[]);
 await context.close();
}
try{
 await scenario('REQUESTER');await scenario('ACCOUNTANT');await scenario('FINANCE_APPROVER');await scenario('POLICY_ADMIN');
 console.log('PASS dashboard: real metric units, unknown versus zero, role-specific reads/actions, compact responsive layout and contextual dossier navigation');
}finally{await browser.close();await new Promise(r=>server.close(r))}
