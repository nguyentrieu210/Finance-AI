/** Synthetic Chromium -> React -> real scoped Rust HTTP -> PostgreSQL. */
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

function take(name: string): string {
  const value = process.env[name];
  delete process.env[name];
  assert(value, `missing ${name}`);
  return value;
}
const origin = take('FINANCE_TEST_ORIGIN');
assert(origin.startsWith('http://127.0.0.1:'));
const token = take('FINANCE_TEST_TOKEN');
const auditor = take('FINANCE_TEST_AUDITOR');
const requester = take('FINANCE_TEST_REQUESTER');
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  await page.goto(origin);
  const org = page.getByRole('region', { name: 'Danh sách đơn vị tổ chức', exact: true });
  await expect(org).toBeVisible();
  const orgToken = org.getByLabel('Token sandbox', { exact: true });
  const orgConnect = org.getByRole('button', { name: 'Kết nối', exact: true });
  const orgDisconnect = org.getByRole('button', { name: 'Ngắt kết nối', exact: true });
  await orgToken.fill(token);
  await orgConnect.click();
  await expect(org.getByRole('status')).toContainText('đơn vị từ API');
  assert(await org.locator('tbody tr').count() > 0);
  await expect(orgToken).toHaveValue('');
  await orgDisconnect.click();
  await expect(org.getByRole('status')).toHaveText('Đã ngắt kết nối.');
  await expect(org.locator('tbody tr')).toHaveCount(0);
  await orgToken.fill(auditor);
  await orgConnect.click();
  await expect(org.getByRole('status')).toContainText('(403)');
  await expect(org.locator('tbody tr')).toHaveCount(0);
  await page.getByRole('button', { name: 'E18 Quy trình' }).click();
  const draft = page.getByRole('region', { name: 'Hồ sơ tài chính nháp', exact: true });
  await expect(draft).toBeVisible();
  await draft.locator('#draft-token').fill(requester);
  await draft.locator(':scope > .actions').getByRole('button', { name: 'Kết nối', exact: true }).click();
  const status = draft.locator(':scope > p[role="status"][aria-live="polite"]');
  await expect(status).toContainText('hồ sơ từ API.');
  const rows = draft.getByRole('table', { name: 'Danh sách hồ sơ', exact: true }).locator('tbody tr');
  const initial = await rows.count();
  assert(initial >= 3);
  const created = new Set<string>();
  const next = draft.locator(':scope > .actions').getByRole('button', { name: 'Trang tiếp', exact: true });
  const create = draft.getByRole('button', { name: 'Tạo hồ sơ nháp', exact: true });
  for (const [index, kind] of ['PAYMENT', 'ADVANCE', 'SETTLEMENT'].entries()) {
    await draft.getByLabel('UUID đơn vị sandbox', { exact: true }).fill('00000000-0000-0000-0000-00000000000a');
    await draft.locator('#kind').selectOption(kind);
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url() === origin + '/v1/dossiers' && r.request().method() === 'POST'),
      create.click(),
    ]);
    assert(response.ok(), `create ${kind}: HTTP ${response.status()}`);
    const receipt = await response.json();
    assert.equal(receipt.kind, kind);
    assert.equal(receipt.status, 'DRAFT');
    assert(typeof receipt.id === 'string' && !created.has(receipt.id));
    assert(typeof receipt.code === 'string' && receipt.code.length > 0);
    created.add(receipt.id);
    await expect(draft.getByRole('heading', { name: 'Chi tiết hồ sơ', exact: true })).toBeVisible();
    await expect(draft.getByRole('region', { name: 'Metadata chứng từ', exact: true })).toHaveCount(1);
    await expect(draft.locator('#synthetic-document')).toHaveCount(1);
    await expect(draft.locator('.draft-detail > dl').getByText(receipt.code, { exact: true })).toBeVisible();
    await expect(status).toContainText('hồ sơ từ API.');
    await expect(create).toBeEnabled();
    await expect(rows).toHaveCount(Math.min(10, initial + index + 1));
    const code = rows.getByRole('cell', { name: receipt.code, exact: true });
    const visited = new Set<string>();
    while (await code.count() === 0) {
      const signature = JSON.stringify(await rows.allTextContents());
      assert(!visited.has(signature), `pagination repeated for ${kind}`);
      visited.add(signature);
      assert(visited.size <= 100, 'unexpected synthetic dossier volume');
      await expect(next).toBeEnabled();
      const [listing] = await Promise.all([
        page.waitForResponse(r => r.url().startsWith(origin + '/v1/dossiers?') && r.request().method() === 'GET' && new URL(r.url()).searchParams.has('cursor')),
        next.click(),
      ]);
      assert(listing.ok(), `pagination: HTTP ${listing.status()}`);
      await expect(status).toContainText('hồ sơ từ API.');
      await expect(create).toBeEnabled();
    }
    await expect(code).toBeVisible();
    await expect(code).toHaveCount(1);
  }
  // Anchor to the actual upload input; nested workbenches may expose repeated live regions.
  const docs = draft.locator('#synthetic-document').locator("xpath=ancestor::div[@role='region' and @aria-label='Metadata chứng từ'][1]");
  await expect(docs).toHaveCount(1);
  const documentStatus = docs.locator(':scope > p.document-status');
  await docs.getByLabel('File tổng hợp').setInputFiles({ name: 'browser-synthetic.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 synthetic browser metadata') });
  await expect(documentStatus).toContainText('Đã tính SHA-256');
  await docs.getByRole('button', { name: 'Tạo metadata chứng từ' }).click();
  await expect(documentStatus).toHaveText('Đã tải 1 chứng từ metadata.');
  await expect(docs.getByText('PENDING_UPLOAD')).toBeVisible();
  await draft.locator(':scope > .actions').getByRole('button', { name: 'Ngắt kết nối', exact: true }).click();
  await expect(rows).toHaveCount(0);
  await page.getByRole('button', { name: 'E19 Biểu mẫu' }).click();
  await expect(page.getByRole('heading', { name: 'Biểu mẫu', exact: true })).toBeVisible();
  await expect(page.getByLabel('Token PolicyAdmin', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('Tên biểu mẫu', { exact: true })).toBeDisabled();
  await expect(page.getByLabel('Token PolicyAdmin', { exact: true })).toHaveAttribute('type', 'password');
  assert.equal(await page.evaluate(() => Object.keys(localStorage).length + Object.keys(sessionStorage).length), 0);
  await context.close();
} finally {
  await browser.close();
}
console.log('PASS: Chromium -> React -> actual JWT scoped HTTP -> PostgreSQL; unauthorized access and credential clearing');
