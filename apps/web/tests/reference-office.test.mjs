import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {employeeSupplierV1 as packages} from '../src/product/reference-packages/employee-supplier-v1.ts';
import {originalSources,matchOriginal,verifyOriginal} from '../src/product/reference-packages/nam-viet-originals.ts';
test('all blueprint references resolve to byte-pinned original source identities',()=>{
 assert.equal(originalSources.length,10);
 assert.equal(new Set(originalSources.map(s=>s.sha256)).size,10);
 for(const s of originalSources){assert.match(s.sha256,/^[0-9a-f]{64}$/);assert.equal(matchOriginal(s.size,s.sha256),s);assert.equal(matchOriginal(s.size+1,s.sha256),undefined);assert.equal(matchOriginal(s.size,'0'.repeat(64)),undefined)}
 for(const p of packages)for(const t of p.templates)assert.ok(originalSources.find(s=>s.key===t.asset),t.asset);
 assert.equal(originalSources.filter(s=>s.name.endsWith('.dotx')).length,3);
 assert.equal(originalSources.filter(s=>s.name.endsWith('.xlsm')).length,1);
});
test('modified or unrelated bytes are rejected even if renamed to a template',async()=>{
 assert.equal(await verifyOriginal(new Blob(['fake document'])),undefined);
});
test('synthetic Office downloads are removed from the dev source',async()=>{
 const dir=new URL('../public/reference-packages/employee-supplier-v1/',import.meta.url);
 assert.deepEqual((await readdir(dir)).filter(n=>/\.(docx|xlsx)$/i.test(n)),[]);
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(ui,/href=\{.*reference-packages\/employee-supplier-v1/);
 assert.match(ui,/OriginalTemplateCheck keys=/);
});
