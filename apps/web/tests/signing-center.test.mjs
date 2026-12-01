import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=name=>readFile(new URL('../src/product/'+name,import.meta.url),'utf8');
test('Signing Center uses the existing authenticated workspace and approval component',async()=>{
 const [workspace,routes,center,navigation]=await Promise.all(['Workspace.tsx','routes.ts','SigningCenter.tsx','navigation.ts'].map(source));
 assert.match(routes,/path==='\/signing'/);
 assert.match(navigation,/\['\/signing','Trình ký'/);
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
test('signing inbox uses the generated contract and only the authenticated read route',async()=>{
 const [center,inbox,api,router,gateway]=await Promise.all([
  source('SigningCenter.tsx'),source('SigningInbox.tsx'),
  readFile(new URL('../src/generated/api.d.ts',import.meta.url),'utf8'),
  readFile(new URL('../../api/src/organizations.rs',import.meta.url),'utf8'),
  readFile(new URL('../../../deploy/finance-pilot/organization-gateway.conf',import.meta.url),'utf8'),
 ]);
 assert.match(center,/<SigningInbox\/>/);
 assert.match(inbox,/sessionApi<Page>\(query\('\/v1\/signing\/inbox'/);
 assert.match(inbox,/page\.items\.length===0/);
 assert.match(inbox,/Chưa mở thao tác ký hoặc phát hành/);
 assert.match(api,/"\/v1\/signing\/inbox":/);
 assert.match(router,/\.route\("\/v1\/signing\/inbox", get\(signing::list\)\)/);
 assert.match(gateway,/review\/queue\|signing\/inbox\|jobs/);
});
