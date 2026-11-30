# Bộ biểu mẫu tham chiếu — Finance AI

Đây là sáu tệp nguồn Office được tạo mới cho gói nhân viên / nhà cung cấp, đối chiếu theo SPEC 002 §9. Không phải bản ban hành của một doanh nghiệp. Không sao chép tên, địa chỉ, dấu, chữ ký, tên người duyệt, ngày hiệu lực hoặc dữ liệu mẫu từ bản gốc.

| Mẫu | Nhóm | Nguồn bảng |
| --- | --- | --- |
| DNTU.docx | HS01 | Trường khai báo đề nghị tạm ứng |
| QTTU.docx | HS02, HS03 | advances, expenses |
| DNTT.docx | HS04.1, HS04.2 | documents |
| M04.xlsx | HS02 | travel |
| M05.xlsx | HS03 | purchases |
| M06.xlsx | HS01 | estimate |

M04: bản nguồn SUM(H6:H10) thiếu H11. M06: SUM(F7:F12) cộng đơn giá thay cho thành tiền. Mẫu mới lấy tổng amount trên mọi dòng hợp lệ do Formula Engine tính; không dùng công thức Excel cố định. M05 cũng dùng cùng cơ chế. Các giá trị khai báo và tổng của chúng không phải xác minh độc lập; không tự ghi nhận thực chi, hoàn ứng hoặc quyết định duyệt.

Quản trị viên chọn đúng chính sách nháp, tải mẫu tham chiếu, điều chỉnh bố cục nếu cần, kiểm tra mapping và đăng ký tài liệu nguồn CLEAN bằng Template Registry. Chọn đúng phiên bản mẫu trong loại hồ sơ; sau khi người có thẩm quyền phê duyệt chính sách, thực hiện kích hoạt độc lập. Không tự tải lên dữ liệu doanh nghiệp, không tự ban hành.

Tạo lại sáu tệp bằng `node scripts/generate_reference_office.mjs` tại gốc repo. Không có sheet bàn giao M05 hoặc M04.1 cũ trong gói này. Hai mẫu phụ phải được xem xét riêng.
