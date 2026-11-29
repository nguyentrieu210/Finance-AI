# Agent contract
Đọc constitution, active spec, module spec, API/DB contracts, task graph và acceptance trước khi sửa. Chỉ nhận task có dependency DONE bằng evidence. Không thay interface/migration shared khi chưa được integration lead duyệt. Mỗi agent worktree/branch riêng, paths owner rõ, commit nhỏ. Unit mock được phép, real DB/object storage tests bắt buộc tại gate. Không log secret, không đưa tài liệu thật vào fixtures, không gửi AI nếu policy chưa duyệt. Không tự duyệt hồ sơ, không có endpoint chuyển tiền. Không đánh dấu DONE khi test chưa chạy; ghi commit SHA, lệnh, exit code, artifact, test IDs, known gaps. Nếu bị blocker ghi BLOCKED và tiếp task độc lập. Không tự bỏ scope. Merge queue kiểm tra integrated HEAD, không cherry-pick mù.


## Quy tắc Frontend bắt buộc — yêu cầu chủ dự án
- Không dùng khối giới thiệu/mô tả đầu trang (page intro/header/eyebrow): tiêu đề lớn, dòng mô tả chung, khoảng trống và nút CTA chung kiểu nv-page-title. Áp dụng cho tất cả màn hình, không tạo lại dưới tên component khác.
- Nội dung nghiệp vụ bắt đầu ngay dưới thanh điều hướng. Tiêu đề, bộ lọc, thao tác chỉ đặt tại toolbar hoặc khối chức năng thực sự cần; không lặp lại tên menu hay mô tả trang. Ưu tiên mật độ thông tin và không gian thao tác.

- Dùng Tailwind CSS và thang spacing 4px; mặc định Compact ERP: nội dung full width, padding 8–12px, gap 4–8px, toolbar/input 32px, hàng bảng khoảng 30px; không bọc nhiều lớp card hoặc để khoảng trống trang trí. Mobile giữ vùng thao tác tối thiểu 40px.

## Cổng xác thực bắt buộc
- Mọi trang nghiệp vụ và tài nguyên frontend phải qua kiểm tra phiên ở máy chủ trước khi trả nội dung. Không có guest/demo/preview bypass bằng URL, localStorage, sessionStorage hay cờ frontend. Chỉ endpoint xác thực, tài nguyên giao diện đăng nhập và health được công khai. API tài chính chỉ mở khi có xác thực và phân quyền nghiệp vụ thực tế.

## Quy tắc CI / phát hành — yêu cầu chủ dự án
- Code toàn bộ phạm vi SPEC/task trước khi chạy CI nghiệm thu toàn hệ thống; không chạy full CI sau mỗi task hoặc mỗi commit. Trong vòng sửa lỗi, kiểm tra module/đường đi lỗi và test hồi quy liên quan, giữ nguyên điều kiện nghiệm thu.
- Một nhánh tích hợp cuối cùng cho chuỗi PR phụ thuộc; không chạy lại toàn bộ CI đồng thời trên từng nhánh trung gian. Targeted development checks chỉ tự kích hoạt ở PR vào main hoặc PR tích hợp cuối (base wave6 hiện tại). Foundation đầy đủ khi chuyển PR đích sang ready for review, khi yêu cầu thủ công và khi main thay đổi. Bản sửa sau đó cần nghiệm thu đúng SHA trước phát hành; targeted không thay thế Foundation.
- Tái sử dụng Cargo dependency/build cache theo toolchain, lockfile, OS/arch và profile; Cargo vẫn xác định phần cần rebuild. Không giả lập PASS, không bỏ gate tài chính/bảo mật, không dùng kết quả CI commit cũ để chứng nhận commit mới.
- VPS1 chỉ nhận artifact prebuilt đã kiểm tra, không compile, build image hoặc test biên dịch trên VPS1. Release phải đúng SHA, đủ migration/rollback evidence và signoff theo SPEC. Không tự triển khai khi chưa đủ điều kiện.

## Rust-native — yêu cầu chủ dự án
- Tất cả mã Python tự viết phải được chuyển sang Rust; chỉ kiểm thử trình duyệt dùng TypeScript. Không viết Python mới. Engine bên ngoài chỉ qua adapter giới hạn quyền, tài nguyên và dữ liệu.
- Thực hiện theo docs/integration/rust-native-port.md. Theo yêu cầu chủ dự án, mã .py cũ đã xóa trên nhánh Draft; không merge/deploy khi chưa có kiểm thử tương đương. Không giảm gate hoặc đổi hành vi bảo mật để đạt CI. Thiếu native Paddle provider phải báo BLOCKED, không bỏ gate.

- CI fail-fast: kiểm tra định dạng Rust, manifest và cú pháp shell trước các job nặng. Draft chạy targeted; Ready nhận commit mới phải chạy lại Foundation trên SHA mới (không dùng xanh cũ). Không chạy targeted trùng Foundation trên cùng PR đủ điều kiện. Cache release tách debug, giới hạn đúng profile/toolchain/lockfile; Cargo kiểm tra và build phần cần thiết. Gate `system-gates` phải xác nhận mọi job, gồm preflight, thành công.
