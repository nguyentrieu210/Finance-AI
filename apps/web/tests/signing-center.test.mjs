import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=name=>readFile(new URL('../src/product/'+name,import.meta.url),'utf8');
test('Signing Center uses the existing authenticated workspace and approval component',async()=>{
 const [workspace,routes,center]=await Promise.all(['Workspace.tsx','routes.ts','SigningCenter.tsx'].map(source));
 assert.match(routes,/path==='\/signing'/);
 assert.match(workspace,/\['\/signing','Trình ký'/);
 assert.match(workspace,/path==='\/signing'\?<SigningCenter key=\{auth.user\}/);
 assert.ok(workspace.indexOf('if(auth.checking)return')<workspace.indexOf('<SigningCenter key='));
 assert.match(center,/<ApprovalQueue\/>/);
 assert.doesNotMatch(center,/fetch\(|sessionApi\(|localStorage/);
});
test('unconnected signing views expose unavailable state, not mock records or fake success',async()=>{
 const center=await source('SigningCenter.tsx');
 for(const view of ['inbox','sent','drafts','circulating','returned','blocked','completed','archive'])assert.ok(center.includes("key:'"+view+"'"));
 assert.match(center,/Chưa có số liệu xác thực/);
 assert.match(center,/không phải chữ ký điện tử hoặc chữ ký số/);
 assert.doesNotMatch(center,/mockItems|demoRows|setTimeout\(/);
});
