import test from 'node:test';
import assert from 'node:assert/strict';
import {prefillOriginalDraft,refreshOriginalDraft} from '../src/product/original-prefill.ts';
const data={values:{requester:'Nhân viên thử',department:'Đơn vị thử',purpose:'Chi phí',requested:'12000',currency:'VND',document_date:'2026-11-30',method:'Chuyển khoản',beneficiary:'Bên nhận',account_number:'00123',bank:'Ngân hàng',deadline:'2026-12-01'},rows:[{description:'Hàng hóa',quantity:'2',unit_price:'6000',amount:'12000'}]};
const slots=Object.fromEntries(['requester','department','purpose','requested','document_date','date_day','date_month','date_year','beneficiary','account_number','bank','deadline','document_number','advance_total','expense_total','refund_proposed','rows.0.item','rows.0.quantity','rows.0.unit_price','rows.0.amount','signature'].map(k=>[k,true]));
test('reuses declared values in equivalent original fields, never invents signature or settlement amounts',()=>{
 const result=prefillOriginalDraft('DNTT',slots,data);
 assert.equal(result.requester,'Nhân viên thử');assert.equal(result.account_number,'00123');assert.equal(result.date_day,'30');assert.equal(result.requested,'12000');assert.equal(result.deadline,'2026-12-01');
 for(const key of ['signature','document_number','advance_total','expense_total','refund_proposed','rows.0.item'])assert.equal(result[key],undefined);
 const cash=prefillOriginalDraft('DNTU',slots,{...data,values:{...data.values,method:'Tiền mặt',currency:'USD'}});assert.equal(cash.account_number,undefined);assert.equal(cash.requested,undefined);assert.equal(cash.deadline,undefined);
 const expenses=prefillOriginalDraft('M06',slots,data);assert.equal(expenses['rows.0.amount'],'12000');assert.equal(expenses['rows.0.item'],'Hàng hóa');
 assert.equal(prefillOriginalDraft('M04',slots,data)['rows.0.item'],undefined);
});

test('refresh clears stale auto-filled amounts and bank fields, preserves manual-only fields',()=>{
 const prior={...prefillOriginalDraft('DNTT',slots,data),document_number:'NV-001'};
 const result=refreshOriginalDraft('DNTT',slots,prior,{...data,values:{...data.values,method:'Tiền mặt',currency:'USD',purpose:'Mới'}});
 assert.equal(result.account_number,undefined);assert.equal(result.requested,undefined);
 assert.equal(result.document_number,'NV-001');assert.equal(result.purpose,'Mới');
});
