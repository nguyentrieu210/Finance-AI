# SPEC — Finance-AI: Tích hợp Workspace và CRUD nghiệp vụ
**Phạm vi:** mở rộng feature 001-financial-control (E01–E24).  
**Baseline:** main 4d5844d; Nam Việt tại https://namviet.gpcds.site; VPS Milion.  
**Mục tiêu:** một ứng dụng React TypeScript hoàn chỉnh, thao tác nghiệp vụ thật trên Rust API và PostgreSQL, sử dụng phiên đăng nhập hiện tại. Không viết lại hệ thống đang chạy.

## 1. Vấn đề hiện tại
- `apps/web/src/main.tsx` tách App kỹ thuật (token sandbox) và Workspace người dùng; Workspace có Home, Create, Listing với bảng rỗng, trường nhập bị khóa và nhiều route không gọi API.
- `apps/web/src/product/OrganizationAdmin.tsx`, StaffAdmin và các màn hình mời/phê duyệt đã có kết nối same-origin. Giữ lại và mở rộng đúng quyền.
- Backend pilot đã mount nhiều route nghiệp vụ; OpenAPI baseline có 86 đường dẫn, Workspace có 30 route. Public Nginx chỉ proxy organizations/memberships; dossiers, policies, review/queue, reservable-resources, risks trả 503, trong khi backend nội bộ trả 401 khi không xác thực.
- Build thành công không đồng nghĩa với luồng CRUD đã tích hợp. Không tạo giao diện giả, không sử dụng dữ liệu tĩnh thay API.

## 2. Kiến trúc tích hợp
- Workspace là entrypoint duy nhất cho người dùng. Chuyển các thành phần nghiệp vụ tái sử dụng được ở apps/web/src/features vào Workspace; không đưa UI nhập token sandbox vào sản phẩm, không bật VITE_FINANCE_SYNTHETIC để mở nghiệp vụ. Giữ fixture kỹ thuật tách khỏi bản triển khai.
- React/TypeScript, Tailwind và Controls hiện có; không thêm framework hoặc thay design system. Compact ERP: khoảng cách 4px, padding 8–12px, toolbar 32px, bảng khoảng 30px; desktop/mobile, dark/light, sidebar thu gọn, Ctrl+K, breadcrumb. Không hero, mô tả dài đầu trang, card lồng vô ích; giữ logo, menu và login hiện tại.
- Một API client typed từ apps/web/src/generated/api.d.ts và contracts/openapi.yaml; hỗ trợ cookie same-origin, abort, phân trang, version, lỗi nghiệp vụ, tải file và idempotency. Không lưu access token trong localStorage/sessionStorage, không lấy token qua JavaScript, không truyền token giữa màn hình.
- Nginx mở route /v1 theo danh sách route/method thực sự được đăng ký và công bố; dùng auth_request hiện có, bearer từ gateway phía server, kiểm tra Origin/CSRF đối với mutation, không forward cookie/authorization tùy ý. Không mở /__diagnostics, API nội bộ, admin hệ thống hoặc quyền ghi trực tiếp DB. Giữ route auth, Keycloak, static asset và profile đang chạy.
- Backend tự xác minh issuer/audience/expiry, tenant/company, quyền resource và trạng thái; UI chỉ hỗ trợ hiển thị thao tác hợp lệ, không thay thế authorization. Giữ nguyên kiểm soát server-side và RLS. Nếu thiếu endpoint chính thức, triển khai Rust theo module/contract sở hữu, không giả response và không expose endpoint tùy tiện.
- Đối chiếu toàn bộ operationId OpenAPI với route Rust, gateway, màn hình/luồng người dùng hoặc chức năng nội bộ. Không bắt buộc mỗi endpoint có một màn hình riêng. Các quyền/phạm vi nghiệp vụ cấu hình chưa có hiệu lực phải được thực thi server-side trước khi cấp quyền; không coi custom role chỉ hiển thị là quyền thực tế.

## 3. Yêu cầu nghiệp vụ và điều hướng
| Route Workspace | Nghiệp vụ, thao tác và API nguồn |
|---|---|
| / | Dashboard thực tế: /v1/dashboard, hồ sơ gần đây, hàng chờ, KPI theo quyền; không hiển thị số liệu giả. |
| /dossiers | /v1/dossiers: danh sách hồ sơ theo quyền, lọc kind/status được API hỗ trợ, cursor, mở chi tiết; ba tab PAYMENT/ADVANCE/SETTLEMENT. |
| /dossiers/new | Chọn công ty/phòng ban được phép, loại hồ sơ, chính sách/biểu mẫu có hiệu lực; POST /v1/dossiers với idempotency; chuyển tới ID thực sau khi tạo. |
| /dossiers/:id | GET chi tiết và snapshot; cập nhật thông tin/phiên bản qua hợp đồng hiện có; revise/reopen/cancel/ready theo trạng thái và quyền. Không xóa vật lý hồ sơ đã trình. |
| /dossiers/:id/documents | Danh sách, upload grants, finalize, supersede, download; tiến độ, quarantine, retry đúng hợp đồng; hash/metadata bất biến. |
| /dossiers/:id/viewer | /v1/evidence/{id} và rendered/download liên quan; preview an toàn, trang/cell/bounding box, provenance. |
| /dossiers/:id/fields | OCR/classify/extract theo document; fields và fields/decisions; xác nhận hoặc hiệu chỉnh với lý do và evidence; theo dõi job. |
| /dossiers/:id/matching | matches, line-reconciliations; đối chiếu dòng, chênh lệch, xác nhận lựa chọn hợp lệ. |
| /dossiers/:id/checklist | Checklist thực tế, mục thiếu/chưa rõ, căn cứ chính sách; cập nhật qua các command được contract cho phép. |
| /dossiers/:id/checks | GET/POST checks và acknowledge theo contract; severity, outcome, evidence; không đổi UNKNOWN/ERROR thành PASS. |
| /dossiers/:id/waivers | Tạo yêu cầu ngoại lệ, xem và quyết định qua waivers/decision; người độc lập, phạm vi, lý do, hạn hiệu lực. |
| /dossiers/:id/exports | exports và package download; chọn mẫu đã duyệt, job, checksum và version; không tải bản chưa sẵn sàng. |
| /dossiers/:id/handoffs | handoffs; bàn giao có receipt, phân biệt manual/ack/unknown, không giả xác nhận ERP. |
| /review | /v1/review/queue; hồ sơ theo phân công, trạng thái, ưu tiên và thời gian chờ. |
| /review/:id | begin-review/review, snapshot/evidence/fields/checks; nhận việc, trả bổ sung, quyết định theo authority; cấm người lập tự duyệt. |
| /dossiers/:id/payment | payment-status, payment-observations; nguồn thanh toán thực tế, theo dõi và đối soát; không thực hiện chuyển tiền. |
| /admin/policies | /v1/policies: list/create; hiệu lực, version, trạng thái. |
| /admin/policies/:id | Policy detail, configuration, revise/submit/publish/revoke/retire theo contract và phân quyền; diff, điều khoản, criticality, tác động. |
| /admin/rules/:id | /v1/rules: list/create/get/revise; trình thiết kế toán tử typed, validate, simulate; bổ sung điều hướng danh sách/tạo quy tắc. |
| /admin/simulation | rules/{id}/simulate, simulations/{id}; so sánh kết quả dựa trên corpus được phép. |
| /admin/forms/:id | /v1/forms: list/create/get/revise; thiết kế trường, điều kiện, preview; bổ sung điều hướng danh sách/tạo biểu mẫu. |
| /admin/templates | /v1/templates: list/create/get/revise/preview; upload và mapping theo API thực tế. |
| /admin/workflows | /v1/workflows: list/create/get/revise; transition/guard; không cho UI tùy ý bỏ qua trạng thái. |
| /admin/references | references, material, verify, contracts, advances, budgets; nhập nguồn, kiểm tra coverage/freshness, phê duyệt độc lập, tra cứu. |
| /finance/reservations | reservable-resources; giữ/giải phóng hạn mức qua dossiers/{id}/reservations; phân bổ và đối soát, tiền Decimal. |
| /admin/organization | organizations, memberships, staff, onboarding; danh sách/tạo/cập nhật/ngừng hoạt động theo contract; mời, phê duyệt, thu hồi, gán quyền/phòng ban; giữ chức năng hiện có. |
| /risk | risks, risk detail/resolve; lọc, mức độ, bằng chứng và quyết định hợp lệ. |
| /integration/reconciliation | reconciliation, detail/resolve; trạng thái nguồn ngoài và receipt; external dispatch chỉ khi được phép. |
| /audit | /v1/audit: lọc/phân trang nhật ký theo scope; append-only, không có nút chỉnh sửa/xóa audit. |
| /ops | /v1/jobs/{job_id}, health và API vận hành được cấp phép; theo dõi job/lỗi đã redacted, không hiển thị secret; nếu thiếu API danh sách job thì bổ sung endpoint được phân quyền, không mở diagnostics. |

## 4. Hành vi CRUD thống nhất
- Create: form typed, danh mục lấy từ API, validate client để hỗ trợ UX và validate server để bảo đảm quyền; tạo idempotency key ổn định cho một lần thao tác, retry đúng payload/key khi kết quả chưa rõ.
- Read: tải dữ liệu thực khi vào route, refresh, deep link, cursor và filter được hỗ trợ; chỉ hiển thị phạm vi người dùng. Phân biệt không có dữ liệu, đang tải, chưa đăng nhập, không có quyền và lỗi dịch vụ.
- Update: sử dụng đúng command hoặc version/If-Match/expected_version theo từng hợp đồng; lỗi 409 giữ nội dung chưa lưu, báo xung đột và cho tải lại; không ghi đè mù. Nếu API thiếu trường cần sửa, mở rộng contract có kiểm soát, không tự tạo PATCH chung cho tài chính.
- Delete: chỉ áp dụng khi domain và contract cho phép; dùng cancel/revoke/retire/deactivate/supersede cho đối tượng có lịch sử. Xác nhận, lý do, audit và quyền phù hợp. Không hard-delete tài liệu/hồ sơ tài chính để đạt CRUD.
- Mọi bảng hỗ trợ tìm/lọc/phân trang phù hợp với contract; mọi nút phải gọi nghiệp vụ thật hoặc giải thích điều kiện chưa khả dụng. Không dùng success toast trước khi server xác nhận. Reload vẫn thấy dữ liệu thực đã lưu.
- Xử lý 401 hết phiên bằng cơ chế auth hiện có, 403 không có quyền, 404 không tồn tại/không thuộc scope, 409 conflict, 422 validation nếu API sử dụng, 429/503 retry có giới hạn. Không hiển thị lỗi SQL, JWT, PII, secret. Không tự động retry mutation thiếu idempotency.

## 5. Ba luồng hồ sơ tài chính
Thanh toán: tạo nháp -> thông tin đề nghị -> gắn hợp đồng/hóa đơn/ngân sách nếu cần -> upload/chứng từ -> OCR và xác minh -> đối chiếu -> checklist/preflight -> giữ hạn mức khi policy yêu cầu -> trình -> kiểm soát -> xuất hồ sơ/bàn giao -> theo dõi thanh toán.  
Tạm ứng: tạo nháp -> mục đích, đơn vị, hạn mức/căn cứ -> chứng từ theo chính sách -> kiểm tra và trình -> kiểm soát -> bàn giao -> theo dõi khoản tạm ứng.  
Quyết toán: chọn khoản tạm ứng đã xác minh -> đối chiếu số đã ứng/chi hợp lệ/còn phải hoàn hoặc bổ sung -> kiểm tra chứng từ -> trình/kiểm soát -> bàn giao và đối soát.  
Thứ tự và điều kiện chuyển trạng thái lấy từ backend/policy, không áp cứng nếu domain không cho phép. Dùng số tiền decimal/string, currency chính xác, không float. Không giả AI/provider, không tự duyệt, không tạo lệnh chuyển tiền.

## 6. Phạm vi thực thi
Đọc spec gốc 001, constitution, AGENTS.md, module E01–E24, OpenAPI và router. Tái sử dụng toàn bộ backend và frontend feature workbench hiện có; ưu tiên gateway + client phiên đăng nhập + Workspace routes, sau đó hoàn thiện hồ sơ và quản trị. Nếu thiếu API, bổ sung tối thiểu theo contract và versioning, không viết lại Rust core hay tạo DB song song. Dùng cùng DB hiện hữu, bảo toàn dữ liệu, migration additive nếu thực sự cần. Không thay giao diện theo thiết kế sandbox.
Đây là đặc tả triển khai trực tiếp, không tạo plan/tasks/checklist nghiệm thu riêng, không thiết kế thêm pipeline CI, không kích hoạt GitHub Actions trong công việc viết spec. Việc triển khai về sau vẫn phải giữ các quy tắc tài chính, bảo mật, phân quyền, backup/rollback và kiểm tra phù hợp của dự án; không tuyên bố đã phát hành chỉ dựa trên spec. Không thay đổi cấu hình phát hành hay gate Paddle trong phạm vi này.
