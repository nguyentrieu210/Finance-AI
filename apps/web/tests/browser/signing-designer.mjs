// Local-only component integration probe; never included in the product router.
// Uses synthetic PDF bytes, no API, credentials or business documents.
import assert from 'node:assert/strict';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../../',import.meta.url));
const fixtureId='/__signing_component_test__.tsx';
const route='/__signing_component_test__.html';
function syntheticPdf(){
 const stream='0.15 0.25 0.45 rg\n20 30 200 50 re f\n';
 const objects=[
  '<< /Type /Catalog /Pages 2 0 R >>',
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /CropBox [10 20 390 480] /Resources << >> /Contents 5 0 R >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 500] /Rotate 90 /Resources << >> /Contents 5 0 R >>',
  '<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'endstream',
 ];
 let out='%PDF-1.4\n',offsets=[0];
 for(let i=0;i<objects.length;i++){offsets.push(Buffer.byteLength(out));out+=(i+1)+' 0 obj\n'+objects[i]+'\nendobj\n'}
 const xref=Buffer.byteLength(out);
 out+='xref\n0 '+offsets.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+xref+'\n%%EOF\n';
 return [...Buffer.from(out)];
}
const html='<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script type="module" src="'+fixtureId+'"></script></body></html>';
const code=`import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import PdfCanvasViewer from '/src/product/PdfCanvasViewer.tsx';
import '/src/style.css';
import '/src/ui-kit/theme.css';
import '/src/ui-kit/workspace.css';
import '/src/ui-kit/controls.css';
import '/src/ui-kit/kit.css';
import '/src/product/workspace.css';
import '/src/product/components.css';
const bytes=new Uint8Array(${JSON.stringify(syntheticPdf())});
const first=new Blob([bytes],{type:'application/pdf'});
function Harness(){const [blob,setBlob]=useState(first),[allow,setAllow]=useState(true);
return <><button onClick={()=>setBlob(new Blob([bytes],{type:'application/pdf'}))}>Đổi tài liệu</button>
<button onClick={()=>setAllow(false)}>Chỉ đọc</button><PdfCanvasViewer blob={blob} allowLayoutDraft={allow}/></>}
createRoot(document.getElementById('root')!).render(<Harness/>);`;
const server=await createServer({root,configFile:false,plugins:[react(),tailwindcss(),{
 name:'signing-component-probe',
 resolveId(id){if(id===fixtureId)return id},
 load(id){if(id===fixtureId)return code},
 configureServer(s){s.middlewares.use(async(req,res,next)=>{if(req.url!==route)return next();res.setHeader('Content-Type','text/html; charset=utf-8');res.end(await s.transformIndexHtml(route,html))})}
}],server:{host:'127.0.0.1',port:0,strictPort:true,hmr:false}});
let browser;
try{
 await server.listen();
 const addr=server.httpServer.address();
 assert.equal(addr.address,'127.0.0.1');
 browser=await chromium.launch({headless:true,...(process.env.FINANCE_TEST_BROWSER?{executablePath:process.env.FINANCE_TEST_BROWSER}:{})});
 const page=await browser.newPage({viewport:{width:1200,height:1000}});
 const errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 await page.goto('http://127.0.0.1:'+addr.port+route);
 const btn=name=>page.getByRole('button',{name,exact:true});
 const overlay=page.getByLabel('Bố trí vị trí ký nháp trên trang PDF');
 const fields=page.locator('[data-layout-field]');
 const rendered=async n=>{await page.getByRole('img',{name:'Trang PDF '+n,exact:true}).waitFor({state:'visible'});};
 const box=async loc=>{await loc.waitFor({state:'visible'});const b=await loc.boundingBox();assert.ok(b);return b};
 const drag=async(x,y,dx,dy)=>{await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+dx,y+dy,{steps:8});await page.mouse.up()};
 await rendered(1);
 await btn('Bố trí vị trí ký (nháp)').click();
 const p=await box(overlay);
 await drag(p.x+30,p.y+30,120,45);
 await fields.first().waitFor();
 assert.equal(await fields.count(),1);
 const a=await box(fields.first());
 await drag(a.x+20,a.y+15,30,25);
 const moved=await box(fields.first());
 // Compare against the page frame, not document scroll/layout shifts.
 const p2=await box(overlay);
 assert.ok(Math.abs((moved.x-p2.x)-(a.x-p.x)-30)<3);
 assert.ok(Math.abs(moved.width-a.width)<3);
 const handle=await box(page.locator('[data-layout-resize]'));
 await drag(handle.x+5,handle.y+5,25,15);
 const resized=await box(fields.first());
 assert.ok(resized.width>=moved.width+20);
 await btn('Hoàn tác').click();
 assert.ok(Math.abs((await box(fields.first())).width-moved.width)<3);
 await btn('Làm lại').click();
 assert.ok(Math.abs((await box(fields.first())).width-resized.width)<3);
 await btn('Trang sau').click();
 await rendered(2);await box(overlay);
 assert.equal(await fields.count(),0);
 await btn('Thêm giữa trang').click();
 await fields.first().waitFor();
 await btn('Trang trước').click();
 await rendered(1);await fields.first().waitFor();
 assert.equal(await fields.count(),1);
 await btn('Phóng to').click();await rendered(1);await fields.first().waitFor();
 assert.ok(Math.abs((await box(fields.first())).width-resized.width*1.25)<3);
 await btn('Xoay').click();await rendered(1);await fields.first().waitFor();
 assert.ok(Math.abs((await box(fields.first())).width-resized.height*1.25)<3);
 await btn('Đổi tài liệu').click();
 await rendered(1);
 await btn('Bố trí vị trí ký (nháp)').waitFor();
 assert.equal(await fields.count(),0,'draft must not cross source documents');
 await btn('Chỉ đọc').click();
 assert.equal(await btn('Bố trí vị trí ký (nháp)').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS real PDF.js browser: render, draw, move, resize, undo/redo, pages, zoom, rotation, source isolation and read-only');
}finally{await browser?.close();await server.close()}
