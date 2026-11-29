import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=(name)=>readFileSync(new URL('../src/product/'+name,import.meta.url),'utf8');

test('invited staff claims only through the verified same-origin session',()=>{
 const claim=read('InvitationClaim.tsx');
 assert.match(claim,/\/v1\/organizations\/onboarding\/claim/);
 assert.match(claim,/credentials:'same-origin'/);
 assert.match(claim,/Tài khoản chỉ được cấp quyền sau khi được phê duyệt/);
 assert.doesNotMatch(claim,/Bearer\s+|localStorage|sessionStorage/);
});

test('organization admins can issue or revoke invitations and decide requests',()=>{
 const staff=read('StaffAdmin.tsx');
 const decisions=read('OnboardingRequests.tsx');
 assert.match(staff,/onboarding\/invitations\/.*\/issue/);
 assert.match(staff,/delivery_status/);
 assert.match(decisions,/onboarding\/requests/);
 assert.match(decisions,/expected_version:row\.version,approve/);
 assert.match(decisions,/Phê duyệt/);
});

test('membership management uses named people, email invitations and versioned role edits',()=>{
 const dialog=read('MembershipDialog.tsx'),admin=read('OrganizationAdmin.tsx');
 assert.doesNotMatch(dialog,/UUID của danh tính|Mã danh tính nội bộ/);
 assert.match(dialog,/Mời qua email/);
 assert.match(dialog,/If-Finance-Version/);
 assert.match(dialog,/Idempotency-Key/);
 assert.match(dialog,/Không thể tự nâng quyền/);
 assert.match(admin,/Thêm thành viên/);
 assert.match(admin,/Sửa quyền/);
});
