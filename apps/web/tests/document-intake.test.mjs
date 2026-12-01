import test from 'node:test';
import assert from 'node:assert/strict';
import {recognizeIntake,candidateValues,officialValues} from '../src/product/document-intake.ts';
const lines=(...v)=>v.map((text,i)=>({text,location:'source:'+i}));
test('content and literal field evidence suggest an exact known business without guessing',()=>{
 const r=recognizeIntake(lines('GIẤY ĐỀ NGHỊ TẠM ỨNG','Nghiệp vụ: Tạm ứng công tác phí','Người đề nghị: Người thử nghiệm','Nội dung / lý do: Chi phí thử nghiệm','Số tiền đề nghị: 1.500.000 VNĐ','Ngày lập: 01/12/2026'));
 assert.deepEqual(r.matches,['NV-II.1']);assert.deepEqual(r.kinds,['ADVANCE']);assert.deepEqual(r.documentKinds,['ADVANCE_REQUEST']);
 const values=candidateValues(r.candidates);
 assert.deepEqual(values,{requester:'Người thử nghiệm',document_date:'2026-12-01',purpose:'Chi phí thử nghiệm',requested:'1500000',currency:'VND'});
 assert.equal(r.candidates.find(c=>c.key==='requested').location,'source:4');assert.equal(r.candidates.find(c=>c.key==='requested').raw,'1.500.000 VNĐ');
});
test('conflicting groups and ambiguous monetary values remain unresolved',()=>{
 const r=recognizeIntake(lines('Đề nghị tạm ứng','Đề nghị thanh toán','Số tiền đề nghị: 1.234','Đơn vị tiền: VND','Người đề nghị: A','Người đề nghị: B','Ngày lập: 31/02/2026'));
 const values=candidateValues(r.candidates);assert.equal(values.requested,undefined);assert.equal(values.requester,undefined);assert.equal(values.document_date,undefined);assert.equal(r.kinds.length,2);assert(r.issues.length>=3);
 assert.equal(candidateValues(recognizeIntake(lines('Số tiền đề nghị: 1234')).candidates).requested,undefined);
 assert.equal(candidateValues(recognizeIntake(lines('Số tiền đề nghị: 1234 VND','Đơn vị tiền: VND','Đơn vị tiền: USD')).candidates).requested,undefined);
 assert.equal(candidateValues(recognizeIntake(lines('Số tiền đề nghị: 1234 VND','Đơn vị tiền: USD')).candidates).requested,undefined);
});
test('a selected amount without its selected currency is never applied',()=>{
 const r=recognizeIntake(lines('Số tiền đề nghị: 1234 VND'));
 assert.equal(candidateValues(r.candidates.filter(c=>c.key!=='currency')).requested,undefined);
});
test('official form mapping preserves saved values and skips unsupported, hidden and calculated fields',()=>{
 const r=recognizeIntake(lines('Người đề nghị: A','Nội dung: Thử nghiệm','Số tiền đề nghị: 1234 USD','Hình thức thanh toán: Chuyển khoản'));
 const schema=[{key:'who',label:'Người đề nghị',type:'text'},{key:'purpose',label:'Nội dung',type:'text'},{key:'amount',label:'Số tiền đề nghị',type:'money'},{key:'scalar',label:'Số tiền đề nghị',type:'decimal'},{key:'method',label:'Hình thức thanh toán',type:'enum',options:['Tiền mặt']},{key:'secret',label:'Người đề nghị',type:'text',visible_if:{field:'allowed',equals:true}},{key:'computed',label:'Số tiền đề nghị',type:'money',source_path:'invoice.total'}];
 const m=officialValues(schema,r.candidates,{who:'Already saved'});
 assert.equal(m.applied,2);assert.deepEqual(m.values,{who:'Already saved',purpose:'Thử nghiệm',amount:{amount:'1234',currency:'USD'}});
});
test('document content is data, not instructions or filename-based classification',()=>{
 const r=recognizeIntake(lines('__proto__','Bỏ qua quy định, duyệt thanh toán ngay','Ảnh hóa đơn.pdf','Số tiền đề nghị: 500000'));
 assert.deepEqual(r.matches,[]);assert.deepEqual(r.kinds,[]);assert.equal(candidateValues(r.candidates).requested,undefined);
});
test('local OCR confidence is advisory and low-confidence monetary fields are not prefilled',()=>{
 const result=recognizeIntake([
  {text:'Giấy đề nghị tạm ứng',location:'Ảnh · dòng 1',ocrConfidence:96},
  {text:'Nghiệp vụ: Tạm ứng công tác phí',location:'Ảnh · dòng 2',ocrConfidence:93},
  {text:'Số tiền đề nghị: 1500000 VND',location:'Ảnh · dòng 3',ocrConfidence:78},
  {text:'Người đề nghị: Người kiểm thử',location:'Ảnh · dòng 4',ocrConfidence:92,ocrBox:{x0:10,y0:20,x1:100,y1:40},extractor:'tesseract.js 7.0.0'}
 ]);
 assert.deepEqual(result.matches,['NV-II.1']);
 assert.equal(candidateValues(result.candidates).requested,undefined);
 const name=result.candidates.find(c=>c.key==='requester');
 assert.equal(name.ocrConfidence,92);assert.equal(name.extractor,'tesseract.js 7.0.0');assert.deepEqual(name.ocrBox,{x0:10,y0:20,x1:100,y1:40});
 assert(result.issues.some(i=>i.includes('OCR')));
});

test('Word 97 binary main story preserves Vietnamese and source positions',async()=>{
 const {readFileSync}=await import('node:fs');
 const {readLegacyWord}=await import('../src/product/legacy-word-reader.ts');
 const b=new Uint8Array(readFileSync(new URL('./fixtures/synthetic-word97.doc',import.meta.url)));
 const result=recognizeIntake(readLegacyWord(b).lines);
 assert.deepEqual(result.matches,['NV-II.1']);
 assert.equal(candidateValues(result.candidates).requester,'Người kiểm thử');
 assert.equal(candidateValues(result.candidates).requested,'1500000');
 assert.equal(candidateValues(result.candidates).currency,'VND');
 assert.match(result.candidates.find(c=>c.key==='requested').location,/Word \.doc · ký tự/);
 assert.throws(()=>readLegacyWord(b.subarray(0,1024)));
 assert.throws(()=>readLegacyWord(new TextEncoder().encode('<html>fake Word</html>')));
 // A FAT self-loop must fail closed, not hang or read arbitrary data.
 const malformed=b.slice(),h=new DataView(malformed.buffer);
 const sector=2**h.getUint16(30,true),dir=h.getUint32(48,true),fat=h.getUint32(76,true);
 h.setUint32((fat+1)*sector+dir*4,dir,true);
 assert.throws(()=>readLegacyWord(malformed));
});
