# Nam Việt original template qualification (DEV)
Source: two customer RAR packages, 11 entries and 10 unique SHA-256 identities. Binary originals are not committed or put in public assets.

The byte-range catalog in apps/tools/src/namviet_original_map.json pins entire ZIP, editable member and shared strings digests. Counts: ĐNTU 16, ĐNTT 32, QTTU 42, M04 45, M05 33, M06 47 (215 total). It covers fixed-capacity rows only: ĐNTT 3 supporting documents, QTTU 2 advances/5 expenses, each Excel list 6 lines. Word payment checkbox drawings, accountant-only inputs and signature/approval fields are not mapped. The original 2025 macro workbook is not a renderable template yet.

The internal Rust candidate function changes only allowlisted ranges, preserving other uncompressed OOXML member bytes; no formal export endpoint or policy activation is wired. It never runs macros. DOTX retains its original template content type. Exact rendering in Microsoft Office/PDF (fonts, tab stops, pagination, signatures) is not certified. Formula cache recalculation is not implemented.

Original source issues (do not silently correct): M04 H12 = SUM(H6:H10), excluding H11; M06 F13 = SUM(F7:F12), summing unit price instead of column G. Preserve and block official publication until authorized accounting decision and reconciled output. M05 row formulas and H13 total preserved. Three Word sources contain external footer hyperlinks; the existing admission policy remains unchanged. The 2025 XLSM contains a VBA project and two external-link parts, so no executable use or automatic publication.

Original 2025 workbook has 14 sheets, in source order:
- M01. ĐỀ NGHỊ TẠM ỨNG
- M06 BẢNG KÊ DỰ TRÙ CHI PHÍ
- M02 ĐỀ NGHỊ THANH TOÁN
- M02 ĐNTT vba
- M02 ĐỀ NGHỊ THANH TOÁN (2)
- M02 ĐNTT vba (2)
- M03 QUYẾT TOÁN TẠM ỨNG
- M04 BK PC CÔNG TÁC PHÍ (trailing space in source)
- M05 BK MUA HÀNG
- M05 BB BÀN GIAO HỒ SƠ
- M07 ĐỀ NGHỊ HOÀN TRẢ
- Bang ke TT thue ngoai
- Bang TT Tien thue ngoai
- HH DV- K HĐ-V1

Evidence: independently exercised all 215 byte ranges on the supplied original packages in the working container with synthetic values; every resulting XML parsed, reversing mapped edits recovered the exact original editable member bytes, all other ZIP-member bytes matched, and spreadsheet formula elements were unchanged. This is a structural independent check, not execution of the Rust renderer. The DEV branch frontend static/unit suite passed 55/55 using Node v26.13.1. Rust tests were added but not run on VPS1 because repository AGENTS.md requires prebuilt artifacts and prohibits compilation there. No dev deployment or shared database/live change occurred. Frontend verifies exact registered source hash, version, family, policy, state and format for the five employee/supplier presets, but backend publication still requires integration and independent approval. The UI check is not a server-side authorization boundary.
