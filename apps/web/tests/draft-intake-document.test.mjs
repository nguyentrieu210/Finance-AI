import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync,zipSync} from 'fflate';
import {makeIntakeWorkbook,readIntakeWorkbook,validateDraft,intakeFilename,intakeFileVersion} from '../src/product/draft-intake-document.ts';
const data={format:'NV_DRAFT_INTAKE_V1',dossier_id:'00000000-0000-0000-0000-0000000000ab',revision:0,version:1,kind:'PAYMENT',case_code:'NV-I.1.1.A',values:{requester:'Người thử nghiệm',purpose:'Thử dữ liệu & <text>',requested:'1200',currency:'VND',beneficiary:'=1+1'},rows:[{description:'Dịch vụ',quantity:'2',unit_price:'600',amount:'1200'}]};
test('internal draft round trips exact Unicode and all field data without formula or external links',()=>{
 const bytes=makeIntakeWorkbook(data),members=unzipSync(bytes);
 assert.deepEqual(readIntakeWorkbook(bytes),data);
 assert.match(new TextDecoder().decode(members['xl/worksheets/sheet1.xml']),/Thử dữ liệu &amp; &lt;text&gt;/);
 assert.doesNotMatch(new TextDecoder().decode(members['xl/worksheets/sheet1.xml']),/<f[ >]/);
 assert.equal(Object.keys(members).length,6);
});
test('reject wrong case/kind, fake values, excessive rows, malformed decimal and workbook',()=>{
 for(const d of [{...data,kind:'ADVANCE'},{...data,values:{...data.values,requested:'1,200'}},{...data,values:{...data.values,unknown:'x'}},{...data,rows:Array(31).fill(data.rows[0])}])assert.throws(()=>validateDraft(d));
 assert.throws(()=>readIntakeWorkbook(new Uint8Array([1,2,3])));
 assert.throws(()=>readIntakeWorkbook(zipSync({'xl/worksheets/sheet2.xml':new TextEncoder().encode('not a draft')})));
 assert.deepEqual(intakeFileVersion(intakeFilename(0,1)),{revision:0,version:1});
});
