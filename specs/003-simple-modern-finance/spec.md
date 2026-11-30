# Finance Nam Việt — thao tác đơn giản, hiện đại và đúng nghiệp vụ

## Mục tiêu

Hoàn thiện trải nghiệm trên Finance hiện có để người lập hồ sơ, kế toán và người phê duyệt nhận biết ngay công việc cần làm, trạng thái hiện tại và bước tiếp theo. Giao diện sử dụng tiếng Việt nghiệp vụ, nhất quán giữa các màn hình, bắt đầu nội dung ngay dưới thanh điều hướng và sử dụng bố cục Compact ERP đã chốt.

Phạm vi bao gồm điều hướng chung, tổng quan công việc theo quyền, danh sách hồ sơ, tạo và tiếp tục hồ sơ, thông tin đề nghị, chứng từ, kiểm tra điều kiện và hướng dẫn các bước xử lý tiếp theo. Sử dụng kiến trúc và API hiện hữu; giữ đúng phân quyền, phiên bản, trạng thái và mẫu gốc Nam Việt.

## Điều hướng và tổng quan

Người dùng chỉ nhìn thấy chức năng thuộc vai trò của mình. Trang tổng quan ưu tiên hồ sơ đang lập, cần bổ sung và bị trả lại trong đúng phạm vi mà máy chủ trả về; chọn một chỉ tiêu mở đúng danh sách đã lọc. Chỉ tiêu chưa tải được hoặc chưa có nguồn phải được thể hiện là chưa xác định. Trạng thái không có dữ liệu phải hướng dẫn hành động tiếp theo phù hợp với quyền.

Mỗi vùng công việc có một hành động chính. Điều hướng con dùng tên công việc thống nhất, không tạo một bộ bước có số thứ tự khác với wizard. Tên kỹ thuật, UUID, mã lỗi và các công cụ cấu hình chuyên sâu không xuất hiện như lựa chọn bắt buộc đối với người lập hồ sơ.

## Lập và tiếp tục hồ sơ

Luồng chính gồm chọn nghiệp vụ, nhập thông tin, tải chứng từ, kiểm tra và hoàn tất. Chọn nghiệp vụ sẽ mở bước nhập thông tin và thu gọn nghiệp vụ thành tóm tắt sau khi máy chủ tiếp nhận việc tạo hồ sơ. Mỗi thời điểm chỉ mở một bước. Có thể quay lại bước trước mà vẫn giữ dữ liệu đã nhập; các bước phụ thuộc được đánh giá lại khi thông tin thay đổi.

Việc tạo hồ sơ, lưu thông tin và các lệnh xử lý sử dụng cơ chế chống gửi trùng và kiểm tra phiên bản hiện hành. Lỗi mạng không được làm người dùng tạo lại nhiều hồ sơ. Nghiệp vụ chưa được kích hoạt phải được giải thích ngay từ lựa chọn và trong lúc chuẩn bị; vẫn có thể chuẩn bị hồ sơ theo quyền hiện hữu nhưng chưa được thể hiện là đủ điều kiện xử lý chính thức.

Biểu mẫu chính thức sử dụng một thao tác kiểm tra và lưu để tiếp tục. Thông báo lưu phân biệt rõ chưa lưu, đang lưu, đã lưu, chưa xác định kết quả và lỗi cần sửa. Trường bắt buộc, tùy chọn và lỗi được chỉ ra tại vị trí liên quan. Dữ liệu đã lưu được khôi phục từ nguồn có xác thực; dữ liệu chưa lưu được bảo vệ khi đổi màn hình hoặc tải lại. Nội dung tài chính không được lưu vào localStorage để thay cho lưu trên máy chủ.

## Chứng từ và tiến độ

Mỗi chứng từ có tên, hướng dẫn nội dung, mức độ bắt buộc hoặc tùy chọn và điều kiện áp dụng. Hiển thị rõ còn thiếu, đang tải hoặc kiểm tra an toàn, tệp cần thay, đã bổ sung đủ và trường hợp chưa xác định. Một tệp đã tải hoặc được kiểm tra an toàn không tự chứng minh nội dung tài chính đã hợp lệ. Kết quả kiểm tra nghiệp vụ và điều kiện áp dụng lấy từ máy chủ đúng phiên bản, không suy đoán thành đạt khi lỗi hoặc thiếu dữ liệu.

Các thao tác đính kèm, xem, thay thế và tiếp tục lần tải dở được trình bày ngay tại chứng từ tương ứng. Những chi tiết cấp quyền tải lên, mã hash hoặc bước kỹ thuật do hệ thống thực hiện được giữ bên trong luồng, không yêu cầu người dùng hiểu để hoàn thành nghiệp vụ. Hồ sơ gắn biểu mẫu chính thức tiếp tục dùng đúng mẫu gốc và phiên bản đã chốt.

## Kiểm tra và các bước tiếp theo

Kết quả kiểm tra hồ sơ được hiển thị trong bước cuối. Chỉ thực hiện lệnh khi người dùng chủ động chọn và đã đáp ứng các điều kiện hiện hành. Trạng thái đang kiểm tra, cần bổ sung, sẵn sàng, đã xuất, đã bàn giao và đã duyệt phải phản ánh đúng dữ liệu máy chủ.

Lệnh xác nhận sẵn sàng không được mô tả thành đã gửi duyệt hoặc đã được duyệt. Sau mỗi trạng thái, giao diện chỉ ra đúng công việc tiếp theo mà API đang hỗ trợ và đúng người có quyền thực hiện. Tiến độ tác vụ được cập nhật có giới hạn và dừng khi hoàn thành, rời màn hình hoặc mất quyền. Cảnh báo cần xác nhận vẫn giữ nguyên kết quả tài chính và không trở thành quyền bỏ qua điều kiện chặn.

## Giao diện và khả năng tiếp cận

Sử dụng hệ thành phần chung, thang khoảng cách 4px, khoảng đệm 8–12px, nút và ô nhập khoảng 32px trên máy tính, vùng thao tác tối thiểu 40px trên điện thoại. Bảng và biểu mẫu dễ đọc, có trạng thái focus rõ, thao tác được bằng bàn phím và không tràn ngang toàn trang ở màn hình nhỏ. Màu trạng thái luôn đi cùng chữ hoặc biểu tượng có nghĩa. Không thêm khối giới thiệu đầu trang, tiêu đề lớn lặp menu hoặc lớp thẻ trang trí không cần thiết.

## Ranh giới nghiệp vụ

Giữ cổng xác thực máy chủ cho toàn bộ trang nghiệp vụ và tài nguyên riêng tư. Không tự kích hoạt chính sách, tự duyệt hồ sơ, tạo chứng từ giả, thay mẫu gốc, chuyển tiền hoặc đổi hợp đồng API/DB để làm giao diện có vẻ hoàn tất. DEV đang dùng dữ liệu chung cần thể hiện đúng môi trường. Mọi tuyên bố đã lưu, kiểm tra hoặc triển khai phải phù hợp với biên nhận và phiên bản thực tế.
