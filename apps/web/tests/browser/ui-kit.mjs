// Isolated browser contract: synthetic session is confined to this local test server.
import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const root=resolve('dist');
let writes=0;let fixtureRoles=["REQUESTER","ACCOUNTANT","POLICY_ADMIN","ORG_ADMIN","FINANCE_APPROVER","AUDITOR"];
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(req.method!=='GET'&&req.method!=='HEAD'){writes++;res.writeHead(405).end();return;}
 if(path==='/auth/userinfo'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({email:'ui-fixture@example.invalid',name:'UI fixture'}));return;}
 if(path==='/health/ready'){res.writeHead(200).end();return;}
 if(path==='/v1/session/scope'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({company_name:'Nam Việt',roles:fixtureRoles,actor_id:'fixture-user',company_id:'fixture-company',can_create_dossier:fixtureRoles.includes('REQUESTER')}));return;}
 if(path==='/v1/dashboard'){res.setHeader('Content-Type','application/json');const states=['draft','processing','needs_input','reviewable','ready','exported','handed_off','accounting_review','accepted_current','returned_current','cancelled'];res.end(JSON.stringify({items:[['dossiers.total','2'],['queue.pending_cases','2'],...states.map(k=>['dossiers.'+k,k==='draft'?'2':'0'])].map(([name,value])=>({name,value,unit:'case',as_of:'2026-11-30T05:00:00Z'}))}));return;}
 if(path==='/v1/review/queue'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[]}));return;}
 if(path==='/v1/dossiers'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'fixture-1',code:'SYN-example-long-identifier-001',kind:'PAYMENT',status:'DRAFT',revision:0,updated_at:'2026-11-30T03:52:29Z'},{id:'fixture-2',code:'SYN-example-long-identifier-002',kind:'PAYMENT',status:'DRAFT',revision:0,updated_at:'2026-11-30T03:55:52Z'}]}));return;}
 if(path==='/product-api/dossier-types/runtime'&&new URL(req.url,'http://127.0.0.1').searchParams.has('checker')){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'fixture-checker',code:'HS01',name:'Tạm ứng nhân viên',kind:'ADVANCE',version:1,active:false,compatible:false,configuration:{description:'Thử',policy_id:'policy',form_version_id:null,workflow_version_id:null,template_version_ids:[],document_rules:[],approval_stages:[]}}]}));return;}
 if(path==='/product-api/dossier-types/runtime'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'fixture-hs01',code:'HS01',name:'Tạm ứng nhân viên',kind:'ADVANCE',version:1,active:true,compatible:true},{id:'fixture-hs04-2',code:'HS04.2',name:'Thanh toán nhà cung cấp sau giao hàng',kind:'PAYMENT',version:2,active:true,compatible:true}]}));return;}
 if(path==='/v1/dossiers/fixture-1'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'fixture-1',code:'SYN-example-long-identifier-001',kind:'PAYMENT',status:'DRAFT',revision:0,version:1,updated_at:'2026-11-30T03:52:29Z'}));return;}
 if(path==='/v1/audit'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'fixture-audit',occurred_at:'2026-11-30T05:00:00Z',action:'DOSSIER_CREATED',actor_id:'fixture-actor',resource_id:'fixture-resource',correlation_id:'fixture-correlation',digest:'fixture-digest'}]}));return;}
 if(path==='/v1/policies'||path==='/product-api/policies'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'10000000-0000-4000-8000-000000000001',name:'Chính sách thử giao diện',version:1,state:'DRAFT',effective_from:'2026-01-01T00:00:00Z',effective_to:'2027-01-01T00:00:00Z'}]}));return;}
 if(path==='/v1/policies/10000000-0000-4000-8000-000000000001'){res.setHeader('Content-Type','application/json');res.setHeader('Finance-Version','fixture-version');res.end(JSON.stringify({id:'10000000-0000-4000-8000-000000000001',name:'Chính sách thử giao diện',version:1,state:'DRAFT'}));return;}
 if(path==='/v1/policies/10000000-0000-4000-8000-000000000001/configuration'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({id:'10000000-0000-4000-8000-000000000001',name:'Chính sách thử giao diện',version:1,state:'DRAFT',dossier_kind:'PAYMENT',effective_from:'2026-01-01',effective_to:'2027-01-01',clauses:[{id:'fixture-clause',key:'K1',excerpt:'Căn cứ mẫu',page:1}],checklist:[{clause_key:'K1',document_kind:'INVOICE',mandatory:true}],critical_fields:[],finance_gate:null}));return;}
 if(path==='/product-api/dossier-types'||path==='/product-api/dossier-types/components'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[]}));return;}
 if(path==='/v1/dossiers/fixture-1/documents'||path==='/v1/dossiers/fixture-1/checklist'||path==='/v1/reservable-resources'||path==='/v1/policies'||path==='/v1/forms'||path==='/v1/workflows'||path==='/v1/templates'||path==='/v1/audit'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[]}));return;}
 if(path==='/v1/workspace/dossiers'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({items:[{id:'fixture-1',code:'SYN-b04ab7a2-928b-46c2-86f3-b5cc1993925c',kind:'PAYMENT',status:'DRAFT',can_request:true,can_account:false,can_approve:false},{id:'fixture-2',code:'SYN-f1bf328c-4ed9-47d7-b4b6-e58c5ba5c8f8',kind:'ADVANCE',status:'REVIEWABLE',can_request:false,can_account:true,can_approve:false}]}));return;}
 if(path.startsWith('/profile-api/')||path.startsWith('/v1/')||path.startsWith('/product-api/')){res.writeHead(404).end();return;}
 let f=resolve(root,'.'+path);
 if(!f.startsWith(root+'/')||!existsSync(f)||!statSync(f).isFile())f=resolve(root,'index.html');
 const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'};
 res.setHeader('Content-Type',types[extname(f)]||'application/octet-stream');res.end(readFileSync(f));
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:1366,height:900},colorScheme:'light'});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/ui-kit');
 await page.getByText('Nam Việt UI Kit · v5').waitFor();
 const sidebar=page.locator('#nv-workspace-sidebar');
 assert.equal(await sidebar.locator('.nv-group>small').first().evaluate(e=>getComputedStyle(e).fontSize),'12px');
 assert.equal(await sidebar.locator('.nv-nav').first().evaluate(e=>Math.round(e.getBoundingClientRect().height)),35);
 assert.equal(await sidebar.locator('.nv-nav svg').first().evaluate(e=>Math.round(e.getBoundingClientRect().width)),18);

 const threeColumns=page.locator('.nv-fields.nv-kit-form-3').first();
 assert.equal(await threeColumns.evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),3);

 assert.equal(await page.locator('.nv-nav-label').first().evaluate(e=>getComputedStyle(e).fontSize),'12px');
 assert.equal(await page.locator('.nv-top').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
 const headerAligned=()=>page.locator('.nv-top').evaluate(el=>{
  const visible=[...el.querySelectorAll('.nv-collapse-btn,.nv-search-btn,.nv-theme-btn,.nv-dev,.nv-account-trigger,.nv-mobile')].filter(e=>e.getBoundingClientRect().width>0);
  const center=el.getBoundingClientRect().y+el.getBoundingClientRect().height/2;
  return visible.every(e=>{const r=e.getBoundingClientRect();return Math.abs(r.y+r.height/2-center)<2&&r.right<=innerWidth+1});
 });
 assert.equal(await headerAligned(),true);
 for(const selector of ['.nv-collapse-btn','.nv-theme-btn']){
  const btn=page.locator(selector);
  const colors=()=>btn.evaluate(el=>({fg:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor,stroke:getComputedStyle(el.querySelector('svg')).stroke}));
  const normal=await colors();assert.equal(normal.fg,'rgb(32, 42, 59)');assert.equal(normal.stroke,normal.fg);assert.equal(normal.bg,'rgb(255, 255, 255)');
  await btn.hover();const hover=await colors();assert.equal(hover.fg,normal.fg);assert.equal(hover.stroke,normal.stroke);assert.notEqual(hover.bg,'rgb(255, 255, 255)');assert.notEqual(hover.bg,normal.bg);
 }

 const fullTable=()=>page.locator('.nv-kit-datagrid .nv-table').evaluate(el=>el.querySelector('table').getBoundingClientRect().width>=el.clientWidth-2);
 assert.equal(await fullTable(),true);


 const primary=page.getByRole('button',{name:'Lưu',exact:true});
 const secondary=page.getByRole('button',{name:'Hủy',exact:true}).first();
 const height=el=>el.evaluate(e=>Math.round(e.getBoundingClientRect().height));
 assert.equal(await height(primary),32);assert.equal(await height(secondary),32);
 assert.equal(await page.getByPlaceholder('Nhập nội dung').evaluate(e=>Math.round(e.getBoundingClientRect().height)),32);
 assert.equal(await page.getByRole('button',{name:'Đang xử lý',exact:true}).isDisabled(),true);
 await page.getByPlaceholder('Nhập nội dung').fill('UI test');
 await page.getByRole('button',{name:'Trang tiếp'}).click();
 assert.equal(await page.locator('.nv-kit-table').getByRole('cell',{name:'HS04.2',exact:true}).count(),1);
 await page.getByRole('button',{name:'Mở hộp thoại',exact:true}).first().click();
 await page.getByRole('dialog',{name:'Hộp thoại dùng chung'}).waitFor();
 await page.keyboard.press('Escape');
 assert.equal(await page.getByRole('dialog').count(),0);
 await page.getByRole('button',{name:'Chuyển nền tối'}).click();
 assert.equal(await page.locator('.nv-shell').getAttribute('data-theme'),'dark');
 const dark=await secondary.evaluate(e=>getComputedStyle(e).backgroundColor);assert.equal(dark,'rgb(25, 33, 45)');
 // Excel paste is atomic, preserves strings and rejects read-only/overflow targets.
 const cell=page.getByRole('textbox',{name:'Dòng 1 Mặt hàng',exact:true});
 const paste=async text=>cell.evaluate((el,text)=>{const dt=new DataTransfer();dt.setData('text/plain',text);el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))},text);
 await paste('Bút\t12.50\nGiấy\t003');
 assert.equal(await cell.inputValue(),'Bút');
 assert.equal(await page.getByRole('textbox',{name:'Dòng 2 Số lượng',exact:true}).inputValue(),'003');
 await paste('Không ghi\t9\t500');
 await page.getByText('Vùng dán vượt bảng hoặc có cột chỉ đọc.').waitFor();
 assert.equal(await cell.inputValue(),'Bút');
 await page.getByRole('button',{name:'＋ Thêm dòng',exact:true}).click();
 await page.getByRole('textbox',{name:'Dòng 3 Mặt hàng',exact:true}).waitFor();
 await page.getByRole('button',{name:'Thu gọn Công ty',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Kế toán',exact:true}).count(),0);
 await page.getByRole('button',{name:'Mở Công ty',exact:true}).click();
 await page.getByRole('button',{name:'Kế toán',exact:true}).click();
 await page.getByText('Đơn vị đã chọn: 2').waitFor();
 await page.getByLabel('Ngày lập',{exact:true}).fill('2026-11-30');
 await page.getByRole('button',{name:'Xóa bộ lọc',exact:true}).click();
 assert.equal(await page.getByLabel('Ngày lập',{exact:true}).inputValue(),'');
 await page.locator('input[type=file]').setInputFiles({name:'sample.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.7 sample')});
 await page.getByText('Đã chọn 1 tệp · chưa upload lên máy chủ.').waitFor();
 await page.locator('input[type=file]').setInputFiles({name:'empty.pdf',mimeType:'application/pdf',buffer:Buffer.alloc(0)});
 await page.getByText('Tệp rỗng hoặc vượt giới hạn dung lượng.').waitFor();
 const tabs=page.getByRole('tablist',{name:'Tab minh họa'});
 await tabs.getByRole('tab',{name:'Thông tin',exact:true}).focus();
 await page.keyboard.press('ArrowRight');
 assert.equal(await tabs.getByRole('tab',{name:'Chi tiết',exact:true}).getAttribute('aria-selected'),'true');
 await page.keyboard.press('ArrowRight');
 assert.equal(await tabs.getByRole('tab',{name:'Thông tin',exact:true}).getAttribute('aria-selected'),'true');
 await page.getByRole('button',{name:'Thao tác mẫu ▾',exact:true}).click();
 await page.getByRole('button',{name:'Xem chi tiết mẫu',exact:true}).click();
 await page.getByText('Đã chọn xem chi tiết',{exact:true}).waitFor();
 const dg=page.locator('.nv-kit-datagrid');
 await dg.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('tam ung');
 assert.equal(await dg.getByRole('row').count(),2);
 await dg.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('');
 await dg.getByRole('button',{name:'Mã ↕',exact:true}).click();
 await dg.getByRole('button',{name:'Mã ↑',exact:true}).click();
 assert.equal(await dg.locator('tbody tr').first().locator('td').nth(1).innerText(),'HS04.2');
 await dg.getByRole('checkbox',{name:'Chọn mọi dòng đang hiển thị'}).check();
 assert.equal(await dg.locator('tbody tr[aria-selected=true]').count(),3);
 await dg.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('tam ung');
 assert.equal(await dg.locator('tbody tr[aria-selected=true]').count(),0);
 await dg.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('');
 await dg.getByRole('button',{name:'Cột',exact:true}).click();
 await dg.getByRole('button',{name:'Ghim Nghiệp vụ',exact:true}).click();
 assert.equal(await dg.locator('thead th.nv-grid-pinned').innerText(),'Nghiệp vụ');
 const handle=dg.getByRole('separator',{name:'Độ rộng Nghiệp vụ',exact:true});
 const old=Number(await handle.getAttribute('aria-valuenow'));
 await handle.focus();await page.keyboard.press('ArrowRight');
 assert.equal(Number(await handle.getAttribute('aria-valuenow')),old+10);
 await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox();assert.ok(box);await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+30,box.y+box.height/2,{steps:3});await page.mouse.up();
 assert.equal(Number(await handle.getAttribute('aria-valuenow')),old+40);
 await dg.getByRole('checkbox',{name:'Trạng thái',exact:true}).uncheck();
 assert.equal(await dg.getByRole('columnheader',{name:'Trạng thái',exact:true}).count(),0);
 await page.reload();await page.getByText('Nam Việt UI Kit · v5').waitFor();
 assert.equal(await dg.locator('thead th.nv-grid-pinned').innerText(),'Nghiệp vụ');
 assert.equal(Number(await handle.getAttribute('aria-valuenow')),old+40);
 assert.equal(await dg.getByRole('columnheader',{name:'Trạng thái',exact:true}).count(),0);
 await dg.getByRole('button',{name:'Cột',exact:true}).click();
 await dg.getByRole('button',{name:'Khôi phục mặc định',exact:true}).click();
 assert.equal(await dg.locator('thead th.nv-grid-pinned').count(),0);
 await page.getByText('Chưa có tài liệu',{exact:true}).waitFor();
 assert.equal(await page.locator('.nv-kit-viewer iframe').count(),0);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await threeColumns.evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),1);

 assert.equal(await headerAligned(),true);
 assert.equal(await fullTable(),true);
 assert.equal(await height(primary),40);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
 if(overflow) console.log(await page.evaluate(()=>[...document.querySelectorAll(".nv-shell *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,18).map(e=>({tag:e.tagName,cls:e.className,width:Math.round(e.getBoundingClientRect().width),right:Math.round(e.getBoundingClientRect().right)}))));
 assert.equal(overflow,false);
 await page.getByRole('button',{name:'Mở menu',exact:true}).click();
 assert.equal(await page.locator('#nv-workspace-sidebar').isVisible(),true);
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('#nv-workspace-sidebar').isVisible(),false);
 assert.deepEqual(errors,[]);assert.equal(writes,0);
 await page.setViewportSize({width:1920,height:1080});
 await page.goto('http://127.0.0.1:'+server.address().port+'/dossiers');
 await page.getByText('SYN-example-long-identifier-001',{exact:true}).waitFor();
 const list=page.locator('.nv-kit-datagrid');
 for(const w of [1920,1440,1366]){
  await page.setViewportSize({width:w,height:900});
  await page.waitForTimeout(120);
  const geometry=await list.locator('.nv-grid-scroll').evaluate(el=>({client:el.clientWidth,scroll:el.scrollWidth,table:el.querySelector('table').getBoundingClientRect().width}));
  assert.ok(geometry.scroll<=geometry.client+1,JSON.stringify(geometry));
  assert.ok(Math.abs(geometry.table-geometry.client)<=1,JSON.stringify(geometry));
  const aligned=await list.locator('.nv-grid-toolbar').evaluate(el=>{const r=[...el.querySelectorAll('select,input,button')].map(e=>e.getBoundingClientRect());return r.every(b=>Math.abs(b.y+b.height/2-r[0].y-r[0].height/2)<=1)});
  assert.equal(aligned,true,'filters on one row at '+w);
 }
 const stripe=await list.locator('tbody tr').evaluateAll(rows=>rows.map(r=>getComputedStyle(r.firstElementChild).backgroundColor));
 assert.notEqual(stripe[0],stripe[1]);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.getByRole('button',{name:'Chuyển nền sáng'}).count()&&await page.getByRole('button',{name:'Chuyển nền sáng'}).click();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.locator('.nv-dash-kpi').first().locator('strong').filter({hasText:'2'}).waitFor();
 await page.locator('.nv-dash-donut').waitFor();
 assert.equal(await page.locator('.nv-dash-kpi').count(),4);
 assert.equal(await page.locator('.nv-dash-kpi strong').allTextContents().then(v=>v.join(',')),'2,0,2,0');
 assert.match(await page.locator('.nv-dash-donut').getAttribute('aria-label'),/Nháp: 2/);
 await page.getByText('Không có hồ sơ chờ kiểm soát',{exact:true}).waitFor();
 await page.getByText('SYN-example-long-identifier-001',{exact:true}).waitFor();
 assert.equal(await page.locator('.nv-top').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
 for(const w of [1920,1440,1366,390]){
  await page.setViewportSize({width:w,height:900});await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'dashboard overflow at '+w);
 }
 assert.deepEqual(errors,[]);assert.equal(writes,0);
 await page.getByRole('button',{name:'Xem chi tiết',exact:true}).click();
 const modal=page.getByRole('dialog',{name:'Chi tiết chỉ tiêu hệ thống'});await modal.waitFor();
 assert.ok(await modal.getByRole('row').count()>10);
 await page.keyboard.press('Escape');assert.equal(await modal.count(),0);
 assert.equal(await page.locator('.nv-dash-hero h1').innerText(),'Payment & Advanced NV');
 assert.match(await page.locator('.nv-dash-hero p').innerText(),/Quản lý tập trung hồ sơ/);
 await page.setViewportSize({width:1440,height:900});
 const side=page.locator('#nv-workspace-sidebar');
 for(const [roles,yes,no] of [
  [['REQUESTER'],['Tạo hồ sơ','Hồ sơ của tôi'],['Chờ kiểm soát','Chờ phê duyệt','Cài đặt','Nhật ký kiểm toán']],
  [['ACCOUNTANT'],['Chờ kiểm soát','Hạn mức & giữ chỗ'],['Tạo hồ sơ','Hồ sơ của tôi','Chờ phê duyệt','Cài đặt']],
  [['FINANCE_APPROVER'],['Chờ phê duyệt','Cài đặt'],['Tạo hồ sơ','Chờ kiểm soát','Nhật ký kiểm toán']],
  [['ORG_ADMIN'],['Cài đặt'],['Tạo hồ sơ','Chờ kiểm soát','Chờ phê duyệt']],
  [['AUDITOR'],['Nhật ký kiểm toán'],['Tạo hồ sơ','Cài đặt','Chờ phê duyệt']],
  [[],['Tổng quan'],['Tạo hồ sơ','Cài đặt','Chờ phê duyệt','Hồ sơ được cấp quyền']]
 ]){
  fixtureRoles=roles;await page.goto('http://127.0.0.1:'+server.address().port+'/admin/organization');
  await page.locator('.nv-content').getByText('Tài khoản chưa được cấp quyền truy cập chức năng này.',{exact:true}).waitFor({timeout:1500}).catch(async()=>{if(!roles.includes('ORG_ADMIN'))throw Error('Route gate not enforced: '+roles)});
  for(const label of yes)await side.getByRole('link',{name:label,exact:true}).waitFor();
  for(const label of no)assert.equal(await side.getByRole('link',{name:label,exact:true}).count(),0,label+' '+roles);
 }
 fixtureRoles=['REQUESTER'];await page.goto('http://127.0.0.1:'+server.address().port+'/');
 await page.locator('.nv-dash-kpi strong').first().filter({hasText:'2'}).waitFor();
 await page.keyboard.press('Control+k');
 const search=page.getByRole('combobox',{name:'Tìm phân hệ'});
 await search.fill('Tổ chức');assert.equal(await page.getByRole('option').count(),0);
 await page.keyboard.press('Escape');
 assert.equal(writes,0);
 console.log('PASS role-scoped sidebar, URL gate, quick search, hero and modal');
 console.log('PASS dashboard: scoped API fixture, 4 KPI, actual status distribution, empty queue, recent table, white header, responsive');
 console.log('PASS actual dossier list: full width, no unnecessary horizontal scroll, aligned toolbar, alternating rows');
 await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/dossiers/new');
 const wizard=page.locator('.nv-wizard');
 await wizard.getByRole('button',{name:/HS01 – Tạm ứng nhân viên/}).waitFor();
 assert.equal(await wizard.locator('.nv-wizard-group').count(),3);
 assert.equal(await wizard.locator('.nv-business-choice').count(),5);
 assert.equal(await wizard.locator('[aria-current=step]').count(),1);
 const next=wizard.getByRole('button',{name:'Tiếp tục lập hồ sơ'});
 assert.equal(await next.isDisabled(),true);
 assert.equal(await wizard.getByRole('button',{name:/HS02 –/}).isDisabled(),true);
 await wizard.getByRole('button',{name:/HS01 – Tạm ứng nhân viên/}).click();
 assert.equal(await next.isDisabled(),false);
 await wizard.locator('.nv-wizard-summary').getByText('M06 – Bảng kê dự trù chi phí',{exact:true}).waitFor();
 assert.equal(await wizard.getByRole('button',{name:/HS01 –/}).getAttribute('aria-pressed'),'true');
 await wizard.getByRole('button',{name:/HS04.2 –/}).click();
 await wizard.locator('.nv-wizard-summary').getByText('Hóa đơn GTGT',{exact:false}).waitFor();
 assert.equal(await wizard.getByRole('button',{name:/HS01 –/}).getAttribute('aria-pressed'),'false');
 assert.equal(await wizard.locator('.nv-business-choice[aria-pressed=true]').count(),1);
 assert.equal(await wizard.locator('.nv-wizard-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),2);
 for(const w of [1920,1440,1366,390]){
  await page.setViewportSize({width:w,height:900});await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'wizard overflow at '+w);
 }
 assert.equal(await wizard.locator('.nv-wizard-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),1);
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS dossier creation wizard: 3 groups, 5 types, unavailable options disabled, selection and preview, responsive, no writes');
 fixtureRoles=['REQUESTER','POLICY_ADMIN','ORG_ADMIN','FINANCE_APPROVER','AUDITOR'];await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
 const groupNav=page.getByRole('navigation',{name:'Nhóm cài đặt',exact:true});await groupNav.waitFor();
 assert.equal(await groupNav.getByRole('link').count(),6);
 await groupNav.getByRole('link',{name:'Biểu mẫu',exact:true}).click();
 const subNav=page.getByRole('navigation',{name:'Chức năng cài đặt',exact:true});
 await subNav.getByRole('link',{name:'Thiết kế bảng kê',exact:true}).click();
 assert.match(page.url(),/\/admin\/forms\/table-preview$/);
 assert.equal(await subNav.getByRole('link',{name:'Thiết kế bảng kê',exact:true}).getAttribute('aria-current'),'page');
 assert.equal(await page.locator('.nv-settings-navigation').evaluate(e=>getComputedStyle(e).position),'sticky');
 await page.goBack();await subNav.getByRole('link',{name:'Biểu mẫu',exact:true}).waitFor();
 assert.equal(await subNav.getByRole('link',{name:'Biểu mẫu',exact:true}).getAttribute('aria-current'),'page');
 for(const [role,expected,excluded] of [['ORG_ADMIN','Tổ chức','Biểu mẫu'],['FINANCE_APPROVER','Phê duyệt','Tổ chức'],['POLICY_ADMIN','Biểu mẫu','Tổ chức']]){
  fixtureRoles=[role];await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
  await groupNav.getByRole('link',{name:expected,exact:true}).waitFor();
  assert.equal(await groupNav.getByRole('link',{name:excluded,exact:true}).count(),0);
 }
 fixtureRoles=['REQUESTER'];await page.goto('http://127.0.0.1:'+server.address().port+'/dossiers/fixture-1');
 await page.locator('.nv-dossier-header').waitFor();
 const dossierNav=page.getByRole('navigation',{name:'Các phân hệ hồ sơ'});
 assert.equal(await dossierNav.getByRole('link').count(),12);
 await dossierNav.getByRole('link',{name:'Chứng từ',exact:true}).click();
 await page.getByText('Thêm chứng từ mới',{exact:true}).waitFor();
 assert.equal(await dossierNav.getByRole('link',{name:'Chứng từ',exact:true}).getAttribute('aria-current'),'page');
 await dossierNav.getByRole('link',{name:'Danh mục',exact:true}).click();
 await page.getByText('Không có dữ liệu trong phạm vi được cấp quyền.',{exact:true}).waitFor();
 for(const w of [1440,390]){await page.setViewportSize({width:w,height:900});await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'route tabs overflow '+w)}
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS settings tabs, role visibility, browser back, dossier navigation and resource grid');
 fixtureRoles=['REQUESTER','ACCOUNTANT','POLICY_ADMIN','ORG_ADMIN','FINANCE_APPROVER','AUDITOR'];
 await page.setViewportSize({width:1440,height:900});
 for(const route of ['/audit','/ops','/dossiers','/review','/approvals','/risk','/finance/reservations','/integration/reconciliation','/admin/settings','/admin/forms','/admin/organization','/dossiers/fixture-1/documents']){
  await page.goto('http://127.0.0.1:'+server.address().port+route);
  await page.locator('.nv-content > .nv-panel,.nv-content > .nv-settings-hub,.nv-content > .nv-dossier-detail').first().waitFor();
  assert.equal(await page.locator('.nv-page-heading').count(),0,route);
  assert.equal(await page.locator('.nv-dash-hero').count(),0,route);
 }
 await page.goto('http://127.0.0.1:'+server.address().port+'/audit');
 const audit=page.locator('.nv-kit-datagrid');await audit.locator('tbody').getByText('DOSSIER_CREATED',{exact:true}).waitFor();
 assert.equal(await audit.locator('thead th').count(),6);
 assert.equal(await audit.locator('.nv-grid-toolbar').evaluate(el=>{const r=[...el.querySelectorAll('select,input,button')].map(e=>e.getBoundingClientRect());return r.every(b=>Math.abs(b.y+b.height/2-r[0].y-r[0].height/2)<2)}),true);
 assert.equal(await audit.locator('.nv-grid-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 await audit.getByRole('button',{name:'Chi tiết',exact:true}).click();
 await page.getByRole('dialog',{name:'Biên nhận sự kiện (chỉ đọc)'}).waitFor();
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 for(const route of ['/','/dossiers/new']){
  await page.goto('http://127.0.0.1:'+server.address().port+route);
  await page.locator('.nv-dash-hero p').waitFor();
  assert.ok((await page.locator('.nv-dash-hero p').innerText()).length>20);
 }
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS no redundant page headings, only two hero descriptions, audit grid/filter/modal and responsive layout');
 await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/finance/command-queue');
 const queueGrid=page.locator('.nv-kit-datagrid');
 await queueGrid.getByText('SYN-b04ab7a2…925c',{exact:true}).waitFor();
 assert.equal(await queueGrid.locator('.nv-compact-code').first().getAttribute('title'),'SYN-b04ab7a2-928b-46c2-86f3-b5cc1993925c');
 assert.equal(await queueGrid.locator('.nv-grid-toolbar').evaluate(el=>{const r=[...el.querySelectorAll('select,input,button')].map(e=>e.getBoundingClientRect());return r.every(b=>Math.abs(b.y+b.height/2-r[0].y-r[0].height/2)<2)}),true);
 assert.equal(await queueGrid.locator('.nv-grid-scroll').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
 const searchGeometry=await queueGrid.locator('.nv-grid-search').evaluate(el=>{const input=el.querySelector('input'),icon=el.querySelector('svg');return {textLeft:input.getBoundingClientRect().left+parseFloat(getComputedStyle(input).paddingLeft),iconRight:icon.getBoundingClientRect().right}});assert.ok(searchGeometry.textLeft>=searchGeometry.iconRight+4,JSON.stringify(searchGeometry));
 await queueGrid.getByRole('textbox',{name:'Lọc dữ liệu trang hiện tại'}).fill('b5cc1993925c');
 assert.equal(await queueGrid.locator('tbody .nv-compact-code').count(),1);
 await queueGrid.getByRole('button',{name:'Xóa tìm kiếm'}).click();
 assert.equal(await queueGrid.locator('tbody .nv-compact-code').count(),2);
 await queueGrid.getByRole('button',{name:/Thao tác hồ sơ SYN-f1bf/}).click();
 const actionsDialog=page.getByRole('dialog',{name:'Thao tác hồ sơ'});
 await actionsDialog.waitFor();
 assert.equal(await actionsDialog.getByRole('button',{name:'Chi tiết hồ sơ',exact:true}).count(),0);
 assert.equal(await actionsDialog.getByRole('button',{name:'Thanh toán',exact:true}).count(),0);
 assert.equal(await actionsDialog.getByRole('button',{name:'Kiểm soát',exact:true}).count(),1);
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS compact dossier codes, full-code search, one-row toolbar, scoped actions, mobile');
 fixtureRoles=['REQUESTER','POLICY_ADMIN','FINANCE_APPROVER'];await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/policies');
 await page.getByText('Chính sách thử giao diện',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Chi tiết',exact:true}).click();
 let d=page.getByRole('dialog',{name:'Chi tiết cấu hình'});await d.waitFor();
 await d.getByText('Căn cứ mẫu',{exact:true}).waitFor();assert.equal(await d.getByRole('button',{name:'Ban hành',exact:true}).count(),0);
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:/Tạo mới/}).click();
 d=page.getByRole('dialog',{name:'Tạo mới'});await d.waitFor();
 await d.getByRole('button',{name:/Thêm điều khoản/}).click();
 await d.getByRole('textbox',{name:'Mã điều khoản 1'}).fill('K2');
 await d.getByRole('textbox',{name:'Bằng chứng điều khoản 1'}).fill('10000000-0000-4000-8000-000000000002');
 await d.getByRole('tab',{name:'Chứng từ',exact:true}).click();
 await d.getByRole('button',{name:/Thêm chứng từ/}).click();
 await d.getByRole('combobox',{name:'Điều khoản',exact:true}).selectOption('K2');
 await d.getByRole('combobox',{name:'Loại chứng từ',exact:true}).selectOption('INVOICE');
 await d.getByRole('tab',{name:'Kiểm soát hạn mức'}).click();
 await d.getByRole('checkbox',{name:'Cấu hình cổng kiểm soát tài chính'}).check();
 await d.getByRole('checkbox',{name:'Ngân sách',exact:true}).check();
 await d.getByRole('textbox',{name:'Khóa Ngân sách'}).fill('budget.id');
 await d.getByRole('tab',{name:'Căn cứ quy định',exact:true}).click();
 assert.equal(await d.getByRole('textbox',{name:'Mã điều khoản 1'}).inputValue(),'K2');
 assert.equal(await d.getByRole('button',{name:'Gửi yêu cầu',exact:true}).isDisabled(),true);
 await page.keyboard.press('Escape');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types');
 await page.getByRole('button',{name:/Loại hồ sơ mới/}).click();
 d=page.getByRole('dialog',{name:'Tạo loại hồ sơ'});await d.waitFor();
 await d.getByLabel('Gói nghiệp vụ tham chiếu').selectOption('HS04.2');
 await d.getByRole('button',{name:'Nạp vào nháp mới'}).click();
 await d.getByRole('tab',{name:'Chứng từ',exact:true}).click();
 assert.equal(await d.locator('[data-editor-tab=documents] input').evaluateAll(els=>els.some(e=>e.value==='VAT_INVOICE')),true);
 await d.getByRole('tab',{name:'Quy trình & phê duyệt'}).click();
 await d.getByRole('button',{name:'Tải chức vụ và phòng ban'}).waitFor();
 await d.getByRole('tab',{name:'Thông tin chung'}).click();
 assert.equal(await d.getByLabel('Mã loại hồ sơ').inputValue(),'HS04.2');
 await page.keyboard.press('Escape');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types/activation');
 await page.getByRole('button',{name:'Xem cấu hình'}).click();
 d=page.getByRole('dialog',{name:'Kiểm duyệt cấu hình'});await d.waitFor();
 await d.getByText('Không thể kích hoạt.',{exact:false}).waitFor();
 assert.equal(await d.getByRole('button',{name:'Kích hoạt loại hồ sơ'}).count(),0);
 await page.keyboard.press('Escape');
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS policy visual editor, read-only configuration, reference package tabs, activation guard; no writes');
 fixtureRoles=['REQUESTER','POLICY_ADMIN'];await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types?preset=HS02');
 const presetDialog=page.getByRole('dialog',{name:'Tạo loại hồ sơ'});await presetDialog.waitFor();
 assert.equal(await presetDialog.getByLabel('Mã loại hồ sơ').inputValue(),'HS02');
 await page.keyboard.press('Escape');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
 await page.getByRole('button',{name:'Xem quy trình 2025'}).click();
 const ref=page.getByRole('dialog',{name:'Quy trình Nam Việt · hiệu lực theo văn bản 01/08/2025'});await ref.waitFor();
 assert.equal(await ref.locator('tbody tr').count(),19);
 await ref.getByRole('tab',{name:'Quy định chung'}).click();
 await ref.getByText(/20.000.000 đồng/).waitFor();
 await ref.getByRole('tab',{name:'Luồng phê duyệt'}).click();
 assert.equal(await ref.locator('li').count(),8);
 await ref.getByText(/Kế toán trưởng duyệt hồ sơ/).waitFor();
 await page.keyboard.press('Escape');
 await page.getByRole('button',{name:'Tạo hồ sơ nguồn'}).click();
 const sourceDialog=page.getByRole('dialog',{name:'Tạo hồ sơ lưu tài liệu nguồn'});await sourceDialog.waitFor();
 let createCalls=0;
 await page.route('**/v1/dossiers',async route=>{if(route.request().method()!=='POST'){await route.continue();return}createCalls++;assert.equal(route.request().postDataJSON().kind,'PAYMENT');assert.ok(route.request().headers()['idempotency-key']);await route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({id:'fixture-1',company_id:'fixture-company',status:'DRAFT'})})});
 await sourceDialog.getByRole('button',{name:'Tạo nháp và tải tài liệu'}).click();
 await page.waitForURL('**/dossiers/fixture-1/documents?source=POLICY_SOURCE');
 assert.equal(createCalls,1);
 await page.unroute('**/v1/dossiers');
 await page.route('**/v1/dossiers/fixture-1',async route=>route.fulfill({status:200,contentType:'application/json',headers:{'Finance-Version':'v0'},body:JSON.stringify({id:'fixture-1',code:'fixture',kind:'PAYMENT',status:'DRAFT',revision:0,version:0})}));
 await page.reload();
 await page.getByText('Thêm chứng từ mới',{exact:true}).waitFor();
 const selection=page.getByLabel('Loại chứng từ',{exact:true});assert.equal(await selection.inputValue(),'POLICY_SOURCE');
 const calls=[];const keys=[];let uploadAttempts=0;
 const fileData=Buffer.from('%PDF-1.4 synthetic UI fixture');
 const {createHash}=await import('node:crypto');const hex=createHash('sha256').update(fileData).digest('hex'),b64=createHash('sha256').update(fileData).digest('base64');
 await page.route('**/v1/dossiers/fixture-1/documents',async route=>{
  if(route.request().method()!=='POST'){await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({items:[]})});return}
  calls.push('metadata');assert.equal(route.request().headers()['if-finance-version'],'v0');assert.equal(route.request().postDataJSON().sha256,hex);assert.equal(route.request().postDataJSON().kind,'POLICY_SOURCE');keys.push(route.request().headers()['idempotency-key']);await route.fulfill({status:201,contentType:'application/json',headers:{'Finance-Version':'v1'},body:JSON.stringify({document_id:'fixture-document',required_sha256:hex,state:'PENDING_UPLOAD'})})
 });
 await page.route('**/v1/dossiers/fixture-1/documents/fixture-document/upload-grants',async route=>{
  calls.push('grant');assert.equal(route.request().headers()['if-finance-version'],'v1');keys.push(route.request().headers()['idempotency-key']);await route.fulfill({status:201,contentType:'application/json',headers:{'Finance-Version':'v2'},body:JSON.stringify({document_id:'fixture-document',generation:1,upload_url:'https://storage.fixture.invalid/immutable',expires_at:new Date(Date.now()+60000).toISOString(),content_type:'application/pdf',checksum_sha256_base64:b64})})
 });
 await page.route('https://storage.fixture.invalid/**',async route=>{
  uploadAttempts++;assert.equal(route.request().method(),'PUT');assert.equal(route.request().headers()['if-none-match'],'*');assert.equal(route.request().headers()['x-amz-checksum-sha256'],b64);calls.push('upload');await route.fulfill({status:200,headers:{'Access-Control-Allow-Origin':'*'}})
 });
 await page.route('**/v1/dossiers/fixture-1/documents/fixture-document/finalize',async route=>{
  calls.push('finalize');assert.equal(route.request().headers()['if-finance-version'],'v2');assert.equal(route.request().postDataJSON().sha256,hex);keys.push(route.request().headers()['idempotency-key']);
  if(calls.filter(x=>x==='finalize').length===1){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'TEMPORARY',message:'fixture temporary failure'})});return}
  await route.fulfill({status:202,contentType:'application/json',headers:{'Finance-Version':'v3'},body:JSON.stringify({id:'fixture-job',state:'QUEUED',attempt:0,progress:0})})
 });
 await page.route('**/v1/jobs/fixture-job',async route=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({id:'fixture-job',state:'SUCCEEDED',attempt:1,progress:100})}));
 await page.locator('input[type=file]').setInputFiles({name:'synthetic.pdf',mimeType:'application/pdf',buffer:fileData});
 await page.getByRole('button',{name:'Tải lên & quét an toàn'}).click();
 await page.getByRole('button',{name:'Tiếp tục tải lên'}).waitFor();
 await page.getByRole('button',{name:'Tiếp tục tải lên'}).click();
 await page.getByText('Đã tiếp nhận, đang chờ quét an toàn',{exact:true}).waitFor();
 assert.deepEqual(calls,['metadata','grant','upload','finalize','finalize']);assert.equal(uploadAttempts,1);assert.equal(keys[2],keys[3]);assert.equal(new Set(keys).size,3);
 await page.getByText('Đã xử lý xong — xem trạng thái tài liệu trong bảng.',{exact:true}).waitFor();
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS source intake and one-click signed upload, checksum, phase version, same-key retry, scan polling (isolated mocked endpoints)');
 await page.unrouteAll({behavior:'wait'});
 fixtureRoles=['REQUESTER','POLICY_ADMIN'];await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/policies');
 await page.getByRole('combobox',{name:'Gói chính sách tham chiếu'}).selectOption('ADVANCE');
 await page.getByRole('button',{name:'Nạp nháp 2025'}).click();
 const pd=page.getByRole('dialog',{name:'Tạo mới'});await pd.waitFor();
 assert.equal(await pd.getByRole('textbox',{name:'Mã điều khoản 2'}).inputValue(),'IV.1.4');
 assert.equal(await pd.getByRole('textbox',{name:'Bằng chứng điều khoản 2'}).inputValue(),'');
 await pd.getByText('Hạn mức tạm ứng',{exact:true}).waitFor();
 await pd.getByRole('tab',{name:'Chứng từ',exact:true}).click();
 assert.equal(await pd.getByRole('combobox',{name:'Loại chứng từ',exact:true}).count(),0);
 await pd.getByRole('checkbox',{name:'Tôi xác nhận nội dung và căn cứ.'}).check();
 await pd.getByRole('button',{name:'Gửi yêu cầu',exact:true}).click();
 assert.equal(writes,0);
 await page.keyboard.press('Escape');
 console.log('PASS Nam Viet 2025 prefilled policy clauses, unbound evidence and checklist, no automatic writes');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types?preset=NV-III.1');
 let pl=page.getByRole('dialog',{name:'Tạo loại hồ sơ'});await pl.waitFor();
 assert.equal(await pl.getByRole('combobox',{name:'Trường hợp PL01'}).locator('option').count(),20);
 assert.equal(await pl.getByLabel('Mã loại hồ sơ').inputValue(),'NV-III.1');
 await pl.getByRole('tab',{name:'Chứng từ',exact:true}).click();
 assert.ok(await pl.locator('[data-editor-tab=documents] input').evaluateAll(els=>els.some(e=>e.value==='TRAVEL_PAPER')));
 assert.ok(await pl.locator('[data-editor-tab=documents] input').evaluateAll(els=>els.some(e=>e.value==='TRAVEL_DECISION')));
 assert.equal(await pl.getByRole('button',{name:'Lưu phiên bản nháp'}).isDisabled(),true);
 await page.keyboard.press('Escape');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types?preset=NV-I.1.1.A');
 pl=page.getByRole('dialog',{name:'Tạo loại hồ sơ'});await pl.waitFor();
 await pl.getByRole('tab',{name:'Chứng từ',exact:true}).click();
 assert.ok(await pl.locator('[data-editor-tab=documents] input').evaluateAll(els=>els.some(e=>e.value==='QUOTATION,PURCHASE_ORDER,CONTRACT')));
 assert.equal(await pl.locator('[data-editor-tab=documents] input').evaluateAll(els=>els.some(e=>e.value==='INVOICE,VAT_INVOICE')),false);
 await page.keyboard.press('Escape');assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS 19 PL01 draft options, mandatory travel evidence, OR order alternatives, no premature invoice, no writes');
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/dossier-types');
 await page.getByText('0 phiên bản đã lưu',{exact:true}).waitFor();
 const catalog=page.locator('.nv-kit-datagrid');
 assert.equal(await catalog.locator('tbody tr').count(),19);
 assert.equal(await catalog.locator('tbody').getByText('Mẫu chưa lưu',{exact:true}).count(),19);
 await catalog.getByRole('combobox',{name:'Lọc loại hồ sơ'}).selectOption('ADVANCE');
 assert.equal(await catalog.locator('tbody tr').count(),2);
 await catalog.getByRole('combobox',{name:'Lọc loại hồ sơ'}).selectOption('SETTLEMENT');
 assert.equal(await catalog.locator('tbody tr').count(),3);
 await catalog.locator('tbody tr').filter({hasText:'NV-III.1'}).getByRole('button',{name:'Cấu hình',exact:true}).click();
 const fromCatalog=page.getByRole('dialog',{name:'Tạo loại hồ sơ'});await fromCatalog.waitFor();
 assert.equal(await fromCatalog.getByLabel('Mã loại hồ sơ').inputValue(),'NV-III.1');
 assert.equal(await fromCatalog.getByRole('button',{name:'Lưu phiên bản nháp'}).isDisabled(),true);
 await page.keyboard.press('Escape');
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS empty database displays 19 reference rows, category filters, direct draft editor and no fake saved records');
 fixtureRoles=['REQUESTER','POLICY_ADMIN','FINANCE_APPROVER','ORG_ADMIN'];await page.setViewportSize({width:1440,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
 await page.locator('.nv-setup-metrics').waitFor();
 assert.equal(await page.locator('.nv-setup-metrics>div').count(),3);
 assert.equal(await page.locator('.nv-settings-hub table:visible tbody tr').count(),19);
 await page.getByRole('navigation',{name:'Nhóm cài đặt'}).getByRole('link',{name:'Quy định',exact:true}).click();
 await page.getByRole('button',{name:'Xem quy trình 2025'}).waitFor();
 await page.getByRole('navigation',{name:'Nhóm cài đặt'}).getByRole('link',{name:'Phê duyệt',exact:true}).click();
 await page.getByRole('button',{name:/Tạo mới/}).click();
 const wf=page.getByRole('dialog',{name:'Tạo mới'});await wf.waitFor();
 await wf.getByText('Nạp 11 bước chuẩn',{exact:true}).waitFor();
 assert.ok(await wf.getByText('Gửi kiểm tra',{exact:true}).count()>0);
 assert.ok(await wf.getByText('Xem / chỉnh điều kiện',{exact:true}).count()>0);
 await page.keyboard.press('Escape');
 await page.setViewportSize({width:390,height:844});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings');
 await page.locator('.nv-setup-metrics').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(writes,0);assert.deepEqual(errors,[]);
 console.log('PASS six settings categories, setup status, Vietnamese workflow and mobile; no writes');
 console.log('PASS: real Chromium; desktop/mobile, dark theme, forms, pagination, dialog, atomic Excel paste, tree, date filter, file validation, keyboard tabs, menu, sorted/filtered DataGrid, selection, pin, hide, pointer/keyboard resize, preference reload, safe viewer, mobile sidebar; no API mutations');
}finally{await browser?.close();server.close()}
