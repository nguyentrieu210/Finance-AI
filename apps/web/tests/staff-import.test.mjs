import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseStaffImport} from '../src/product/staff-import.ts';
test('source columns map without automatic grants and normalize duplicates',()=>{
 const text='STT\tMã\tHọ và tên\tPhòng ban\tLogin\tEmail\r\n1\tN1\tA\tD1\ta\t A@example.test \r\n2\tN2\tB\tD2\tb\ta@EXAMPLE.test\r\n3\tN3\tC\tD3\tc\tbad\r\n4\tN4\tD\tD4\td\td@example.test';
 const rows=parseStaffImport(text,5,2,3,['d@example.test']);
 assert.equal(rows.length,4);assert.equal(rows[0].email,'a@example.test');assert.equal(rows[0].name,'A');assert.equal(rows[0].department,'D1');assert.equal(rows[0].issue,'');
 assert.equal(rows[1].issue,'Trùng trong bảng');assert.equal(rows[2].issue,'Email không hợp lệ');assert.equal(rows[3].issue,'Đã có trong danh mục');
 assert.throws(()=>parseStaffImport('x',-1,2,3,[]));
});
