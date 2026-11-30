import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {originalSources} from '../src/product/reference-packages/nam-viet-originals.ts';
const maps=JSON.parse(await readFile(new URL('../../../apps/tools/src/namviet_original_map.json',import.meta.url),'utf8'));
test('original byte-range maps are pinned to exact full-source digests and nonoverlapping ranges',()=>{
 const totals={DNTU:16,DNTT:32,QTTU:42,M04:45,M05:33,M06:47};
 assert.deepEqual(Object.keys(maps).sort(),Object.keys(totals).sort());
 let count=0;
 for(const [code,map] of Object.entries(maps)){
  const src=originalSources.find(x=>x.key.startsWith(code+'.'));assert.ok(src);assert.equal(map.source_sha,src.sha256);
  assert.match(map.sha,/^[a-f0-9]{64}$/);
  const fields=Object.entries(map.fields);assert.equal(fields.length,totals[code]);count+=fields.length;
  const sorted=fields.sort((a,b)=>a[1][0]-b[1][0]||a[1][1]-b[1][1]);
  for(let i=0;i<sorted.length;i++){const [key,[start,end,kind]]=sorted[i];assert.ok(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end>=start);if(i)assert.ok(sorted[i-1][1][1]<=start);assert.doesNotMatch(key,/signature|approval|seal/);assert.match(kind,/^(text|text_append|run_text|run_text_space|paragraph_text|cell_text|cell_number|cell_date|shared_append|shared_date)$/)}
 }
 assert.equal(count,215);
});
test('fixed original row capacity never silently expands the layout',()=>{
 assert.ok(maps.DNTT.fields['documents.2.name']);assert.equal(maps.DNTT.fields['documents.3.name'],undefined);
 assert.ok(maps.QTTU.fields['advances.1.amount']);assert.equal(maps.QTTU.fields['advances.2.amount'],undefined);
 assert.ok(maps.QTTU.fields['expenses.4.name']);assert.equal(maps.QTTU.fields['expenses.5.name'],undefined);
 for(const code of ['M04','M05','M06']){assert.ok(Object.keys(maps[code].fields).some(k=>k.startsWith('rows.5.')));assert.ok(!Object.keys(maps[code].fields).some(k=>k.startsWith('rows.6.')))}
 assert.equal(maps.BM2025,undefined);
});
test('known employee and supplier presets check the pinned registered source hash, not merely filename or format',async()=>{
 const ui=await readFile(new URL('../src/product/DossierTypeAdmin.tsx',import.meta.url),'utf8');
 assert.match(ui,/sourcePreset=employeeSupplierV1\.find\(p=>p\.code===draft\.code\)/);
 assert.match(ui,/receipt\.version!==chosen\.version/);
 assert.match(ui,/receipt\.sha256\.toLowerCase\(\)!==expected\.sha256/);
});
