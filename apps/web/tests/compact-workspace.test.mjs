import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
const read=name=>readFileSync(new URL('../src/product/'+name,import.meta.url),'utf8');
test('settings consolidates administration without removing existing routes',()=>{
 const s=read('Workspace.tsx'),nav=read('navigation.ts'),main=nav.slice(nav.indexOf('const menu='),nav.indexOf('const advancedMenu='));
 assert.match(main,/\/admin\/settings/);
 assert.doesNotMatch(main,/\/admin\/forms|\/admin\/policies|\/admin\/workflows/);
 assert.match(s,/\[\.\.\.menu,\.\.\.advancedMenu\]/);
 assert.match(read('routes.ts'),/path==='\/admin\/settings'/);
});
test('setup status comes from scoped API and never treats failed requests as empty',()=>{
 const s=read('SettingsHub.tsx');
 assert.match(s,/\/v1\/session\/scope/);assert.match(s,/t.active&&t.compatible/);
 assert.match(s,/st.error\?'Không truy cập được'/);assert.match(s,/Chưa kích hoạt/);
});
test('dossier selector uses only server-confirmed active compatible types; dev preview cannot create',()=>{
 const s=read('DossierPages.tsx');
 assert.match(s,/t.code===p.code&&t.active&&t.compatible/);
 assert.match(s,/VITE_DEV_READONLY==='true'\|\|inflight.current/);
 assert.match(s,/!standard&&!typeId/);
 assert.match(s,/Idempotency-Key/);
});
