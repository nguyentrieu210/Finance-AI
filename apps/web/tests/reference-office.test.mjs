import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';
import {employeeSupplierV1 as packages} from '../src/product/reference-packages/employee-supplier-v1.ts';
const directory=new URL('../public/reference-packages/employee-supplier-v1/',import.meta.url);
function parts(zip){
 const out=new Map();let at=0;
 while(zip.readUInt32LE(at)===0x04034b50){
  assert.equal(zip.readUInt16LE(at+6),0x800);
  const compressed=zip.readUInt32LE(at+18),size=zip.readUInt32LE(at+22),n=zip.readUInt16LE(at+26),extra=zip.readUInt16LE(at+28);
  const name=zip.subarray(at+30,at+30+n).toString();
  const start=at+30+n+extra,end=start+compressed;
  const data=inflateRawSync(zip.subarray(start,end));
  assert.equal(data.length,size);assert.ok(!out.has(name));out.set(name,data.toString());
  at=end;
 }
 assert.equal(zip.readUInt32LE(at),0x02014b50);return out;
}
test('six clean Office packages exist with exact mappings for every applicable dossier type',async()=>{
 const names=(await readdir(directory)).filter(n=>/\.(docx|xlsx)$/.test(n)).sort();
 assert.deepEqual(names,['DNTT.docx','DNTU.docx','M04.xlsx','M05.xlsx','M06.xlsx','QTTU.docx']);
 for(const name of names){
  const entries=parts(await readFile(new URL(name,directory)));
  assert.ok(entries.has('[Content_Types].xml')&&entries.has('_rels/.rels'));
  const main=entries.get(name.endsWith('docx')?'word/document.xml':'xl/worksheets/sheet1.xml');
  assert.ok(main.includes('CHƯA XÁC MINH'));
  for(const [path,source] of entries){
   assert.doesNotMatch(path,/macro|vba|externalLinks|embeddings|activeX/i);
   assert.doesNotMatch(source,/<(?:w:)?(?:instrText|fldSimple|fldChar|f|formula|definedName)(?:\s|>)/i);
   assert.doesNotMatch(source,/TargetMode="External"/i);
  }
  const matches=packages.filter(p=>p.templates.some(t=>t.asset===name));
  assert.ok(matches.length);
  for(const p of matches){
   const markers=[...main.matchAll(/\{\{([A-Za-z][A-Za-z0-9_.]*)\}\}/g)].map(m=>m[1]);
   assert.ok(markers.length);
   for(const m of markers){
    const [prefix,key,scope,column]=m.split('.');
    const field=p.fields.find(f=>f.path===key);assert.ok(field,p.code+' '+m);
    if(prefix==='declared'){assert.ok(!field.table);continue}
    assert.equal(prefix,'declared_table');assert.ok(field.table);
    if(scope==='row'){
     assert.ok(['_id','_number','_status'].includes(column)||field.table.row_schema.fields.some(c=>c.key===column)||field.table.calculations.some(c=>c.target===column),m);
     assert.ok(markers.includes('declared_table.'+key+'.row._status'));
    }else if(scope==='total'){assert.ok(field.table.totals.includes(column));assert.ok(markers.includes('declared_table.'+key+'.total_status'))}
    else assert.equal(scope,'total_status');
   }
  }
 }
});
test('M04 M05 M06 render all-row amount totals and no stale fixed SUM range',async()=>{
 for(const [file,group] of [['M04.xlsx','travel'],['M05.xlsx','purchases'],['M06.xlsx','estimate']]){
  const sheet=parts(await readFile(new URL(file,directory))).get('xl/worksheets/sheet1.xml');
  assert.ok(sheet.includes('{{declared_table.'+group+'.row.amount}}'));
  assert.ok(sheet.includes('{{declared_table.'+group+'.total.amount}}'));
  assert.doesNotMatch(sheet,/SUM\(/);
  assert.match(sheet,/fitToWidth="1"/);
 }
});
