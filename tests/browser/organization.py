"""Real Chromium + HTTP + PostgreSQL synthetic E04 flow. No network provider."""
import os
from playwright.sync_api import sync_playwright, expect

origin = os.environ["FINANCE_TEST_ORIGIN"]
assert origin.startswith("http://127.0.0.1:")
token = os.environ.pop("FINANCE_TEST_TOKEN")
auditor = os.environ.pop("FINANCE_TEST_AUDITOR")
requester = os.environ.pop("FINANCE_TEST_REQUESTER")
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    context = browser.new_context()
    page = context.new_page()
    page.set_default_timeout(15000)
    page.goto(origin)
    org = page.get_by_role("region", name="Danh sách đơn vị tổ chức", exact=True)
    expect(org).to_be_visible()
    org.get_by_label("Token sandbox", exact=True).fill(token)
    org.get_by_role("button", name="Kết nối", exact=True).click()
    expect(org.get_by_role("status")).to_contain_text("đơn vị từ API")
    assert org.locator("tbody tr").count() > 0
    expect(org.get_by_label("Token sandbox", exact=True)).to_have_value("")
    org.get_by_role("button", name="Ngắt kết nối", exact=True).click()
    expect(org.get_by_role("status")).to_have_text("Đã ngắt kết nối.")
    assert org.locator("tbody tr").count() == 0
    org.get_by_label("Token sandbox", exact=True).fill(auditor)
    org.get_by_role("button", name="Kết nối", exact=True).click()
    expect(org.get_by_role("status")).to_contain_text("(403)")
    assert org.locator("tbody tr").count() == 0
    page.get_by_role("button", name="E18 Quy trình").click()
    draft = page.get_by_role("region", name="Hồ sơ tài chính nháp", exact=True)
    expect(draft).to_be_visible()
    draft.locator("#draft-token").fill(requester)
    draft.locator(":scope > .actions").get_by_role("button", name="Kết nối", exact=True).click()
    draft_status = draft.locator(':scope > p[role="status"][aria-live="polite"]')
    expect(draft_status).to_contain_text("hồ sơ từ API.")
    dossier_rows = draft.get_by_role("table", name="Danh sách hồ sơ", exact=True).locator("tbody tr")
    initial_dossiers = dossier_rows.count()
    assert initial_dossiers >= 3
    # Exercise the real browser creation path for all three dossier kinds.
    for offset, kind in enumerate(("PAYMENT", "ADVANCE", "SETTLEMENT"), 1):
        draft.get_by_label("UUID đơn vị sandbox", exact=True).fill("00000000-0000-0000-0000-00000000000a")
        draft.locator("#kind").select_option(kind)
        draft.get_by_role("button", name="Tạo hồ sơ nháp", exact=True).click()
        expect(draft.get_by_role("heading", name="Chi tiết hồ sơ", exact=True)).to_be_visible()
        expect(dossier_rows).to_have_count(initial_dossiers + offset)
        expect(draft_status).to_contain_text("hồ sơ từ API.")
    docs = draft.get_by_role("region", name="Metadata chứng từ", exact=True)
    docs.get_by_label("File tổng hợp").set_input_files({"name":"browser-synthetic.pdf","mimeType":"application/pdf","buffer":b"%PDF-1.7 synthetic browser metadata"})
    expect(docs.locator(".document-status")).to_contain_text("Đã tính SHA-256")
    docs.get_by_role("button",name="Tạo metadata chứng từ").click()
    expect(docs.locator(".document-status")).to_have_text("Đã tải 1 chứng từ metadata.")
    expect(docs.get_by_text("PENDING_UPLOAD")).to_be_visible()
    draft.locator(":scope > .actions").get_by_role("button", name="Ngắt kết nối", exact=True).click()
    expect(dossier_rows).to_have_count(0)
    page.get_by_role("button", name="E19 Biểu mẫu").click()
    expect(page.get_by_role("heading", name="Form Designer")).to_be_visible()
    expect(page.get_by_label("Token PolicyAdmin sandbox")).to_have_value("")
    assert page.evaluate("Object.keys(localStorage).length + Object.keys(sessionStorage).length") == 0
    context.close()
    browser.close()
print("PASS: Chromium -> React -> actual JWT scoped HTTP -> PostgreSQL; unauthorized access and credential clearing")
