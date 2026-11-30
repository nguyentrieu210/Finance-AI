// Isolated browser contract: synthetic session is confined to this local test server.
import {createServer} from 'node:http';
import {readFileSync,existsSync,statSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'@playwright/test');
const root=resolve('dist');
let writes=0;
const server=createServer((req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(req.method!=='GET'&&req.method!=='HEAD'){writes++;res.writeHead(405).end();return;}
 if(path==='/auth/userinfo'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({email:'ui-fixture@example.invalid',name:'UI fixture'}));return;}
 if(path==='/health/ready'){res.writeHead(200).end();return;}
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
 await page.getByText('Nam Việt UI Kit · v3').waitFor();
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
 assert.equal(await dg.locator('tbody tr').first().locator('td').first().innerText(),'HS04.2');
 await page.getByText('Chưa có tài liệu',{exact:true}).waitFor();
 assert.equal(await page.locator('.nv-kit-viewer iframe').count(),0);
 await page.setViewportSize({width:390,height:844});
 assert.equal(await height(primary),40);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth);
 if(overflow) console.log(await page.evaluate(()=>[...document.querySelectorAll(".nv-shell *")].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,18).map(e=>({tag:e.tagName,cls:e.className,width:Math.round(e.getBoundingClientRect().width),right:Math.round(e.getBoundingClientRect().right)}))));
 assert.equal(overflow,false);
 await page.getByRole('button',{name:'Mở menu',exact:true}).click();
 assert.equal(await page.locator('#nv-workspace-sidebar').isVisible(),true);
 await page.keyboard.press('Escape');
 assert.equal(await page.locator('#nv-workspace-sidebar').isVisible(),false);
 assert.deepEqual(errors,[]);assert.equal(writes,0);
 console.log('PASS: real Chromium; desktop/mobile, dark theme, forms, pagination, dialog, atomic Excel paste, tree, date filter, file validation, keyboard tabs, menu, sorted/filtered DataGrid, safe viewer, mobile sidebar; no API mutations');
}finally{await browser?.close();server.close()}
