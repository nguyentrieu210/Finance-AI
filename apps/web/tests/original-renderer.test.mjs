import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,zipSync} from 'fflate';
import {sha256,patchOriginalPart,renderOriginalCandidate} from '../src/product/reference-packages/original-renderer.ts';
import {originalMaps} from '../src/product/reference-packages/nam-viet-original-map.ts';
import {readFile} from 'node:fs/promises';
const enc=new TextEncoder(),dec=new TextDecoder();
test('browser map exactly mirrors the private Rust catalog',async()=>{
 const m=JSON.parse(await readFile(new URL('../../../apps/tools/src/namviet_original_map.json',import.meta.url),'utf8'));assert.deepEqual(originalMaps,m)
});
test('exact byte offsets preserve all other XML and package members, escape data and preserve formulas',async()=>{
 const xml=enc.encode('<root>Việt<c r="A1" s="3"/><c r="B1"><f>SUM(A1)</f><v>0</v></c></root>');
 const p=enc.encode('<root>Việt').length,end=p+enc.encode('<c r="A1" s="3"/>').length;
 const untouched=enc.encode('source bytes only');
 const source=zipSync({'xl/worksheets/sheet1.xml':xml,'xl/styles.xml':untouched});
 const map={member:'xl/worksheets/sheet1.xml',sha:await sha256(xml),source_sha:await sha256(source),fields:{a:[p,end,'cell_text']}};
 const out=unzipSync(await renderOriginalCandidate(source,map,{a:'A & B < C'}));
 assert.equal(dec.decode(out[map.member]),'<root>Việt<c r="A1" s="3" t="inlineStr"><is><t xml:space="preserve">A &amp; B &lt; C</t></is></c><c r="B1"><f>SUM(A1)</f><v>0</v></c></root>');
 assert.deepEqual(out['xl/styles.xml'],untouched);
 await assert.rejects(renderOriginalCandidate(source,map,{other:'x'}));
 const wrong=Uint8Array.from(source);wrong[0]^=1;await assert.rejects(renderOriginalCandidate(wrong,map,{a:'x'}));
 await assert.rejects(patchOriginalPart(map,xml,undefined,{a:'x\n'}));
});
test('dates, shared strings and numeric values are strictly validated',async()=>{
 const xml=enc.encode('<r><c r="A1" s="4"/><c r="B1" s="1" t="s"><v>0</v></c></r>');
 const shared=enc.encode('<sst><si><t>Ngày ... tháng ... năm ....</t></si></sst>');
 const a='<c r="A1" s="4"/>',b='<c r="B1" s="1" t="s"><v>0</v></c>',i=3,j=i+a.length;
 const map={member:'x',sha:await sha256(xml),source_sha:'',shared_sha:await sha256(shared),fields:{a:[i,j,'cell_number'],b:[j,j+b.length,'shared_date']}};
 const out=dec.decode(await patchOriginalPart(map,xml,shared,{a:'12.50',b:'2026-11-30'}));assert.match(out,/<v>12.50<\/v>/);assert.match(out,/Ngày 30 tháng 11 năm 2026/);
 await assert.rejects(patchOriginalPart(map,xml,shared,{a:'=1+1'}));await assert.rejects(patchOriginalPart(map,xml,shared,{b:'2026-02-30'}));
});
