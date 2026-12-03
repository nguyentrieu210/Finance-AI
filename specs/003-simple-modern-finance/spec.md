# Finance Nam Việt — thao tác đơn giản, hiện đại và đúng nghiệp vụ

## Mục tiêu

Hoàn thiện trải nghiệm trên Finance hiện có để người lập hồ sơ, kế toán và người phê duyệt nhận biết ngay công việc cần làm, trạng thái hiện tại và bước tiếp theo. Giao diện sử dụng tiếng Việt nghiệp vụ, nhất quán giữa các màn hình, bắt đầu nội dung ngay dưới thanh điều hướng và sử dụng bố cục Compact ERP đã chốt.

Phạm vi bao gồm điều hướng chung, tổng quan công việc theo quyền, danh sách hồ sơ, tạo và tiếp tục hồ sơ, thông tin đề nghị, chứng từ, kiểm tra điều kiện và hướng dẫn các bước xử lý tiếp theo. Sử dụng kiến trúc và API hiện hữu; giữ đúng phân quyền, phiên bản, trạng thái và mẫu gốc Nam Việt.

## Điều hướng và tổng quan

Người dùng chỉ nhìn thấy chức năng thuộc vai trò của mình. Trang tổng quan ưu tiên hồ sơ đang lập, cần bổ sung và bị trả lại trong đúng phạm vi mà máy chủ trả về; chọn một chỉ tiêu mở đúng danh sách đã lọc. Chỉ tiêu chưa tải được hoặc chưa có nguồn phải được thể hiện là chưa xác định. Trạng thái không có dữ liệu phải hướng dẫn hành động tiếp theo phù hợp với quyền.

Mỗi vùng công việc có một hành động chính. Điều hướng con dùng tên công việc thống nhất, không tạo một bộ bước có số thứ tự khác với wizard. Tên kỹ thuật, UUID, mã lỗi và các công cụ cấu hình chuyên sâu không xuất hiện như lựa chọn bắt buộc đối với người lập hồ sơ.

## Bố cục chọn nghiệp vụ và lập hồ sơ

Thanh điều hướng bên trái giữ nguyên vai trò điều hướng chung. Vùng làm việc ở giữa có đúng ba nhóm nghiệp vụ: Tạm ứng, Quyết toán và Thanh toán. Người dùng bấm tên nhóm để mở các trường hợp nghiệp vụ ngay trong vùng giữa; các nhóm khác thu gọn. Các trường hợp thanh toán trong nước, nước ngoài hoặc khoản chi khác thuộc bên trong nhóm Thanh toán, không trở thành nhóm cấp đầu thứ tư. Những loại nghiệp vụ đang được phép sử dụng vẫn xuất hiện trong đúng nhóm tương ứng.

Mở hoặc thu gọn một nhóm chỉ thay đổi cách hiển thị. Thao tác này không tạo hồ sơ, không ghi dữ liệu và không tự đổi loại của hồ sơ đã lưu. Chỉ khi người dùng chọn một trường hợp nghiệp vụ cụ thể thì hệ thống mới gửi yêu cầu tạo một hồ sơ theo quyền hiện có. Khi đang chờ kết quả, giao diện thể hiện đang tạo và ngăn thao tác lặp phát sinh hồ sơ khác; lần thử lại giữ đúng yêu cầu trước đó nếu kết quả chưa xác định.

Bên phải vùng làm việc có một khu vực Tiến độ hồ sơ được giữ xuyên suốt từ chọn nghiệp vụ đến nhập thông tin, tải chứng từ và kiểm tra. Chuyển nhóm hoặc chuyển bước cập nhật khu vực này tại chỗ, không mở trang mới và không tạo thêm bảng tiến độ cạnh tranh trong từng bước. Người dùng luôn nhìn thấy phần đang làm, phần đã được ghi nhận và điều còn thiếu để tiếp tục.

## Lập và tiếp tục hồ sơ

Luồng chính gồm chọn nghiệp vụ cụ thể, nhập thông tin, tải chứng từ, kiểm tra và hoàn tất. Sau khi máy chủ tiếp nhận việc tạo hồ sơ, vùng giữa mở bước nhập thông tin và thu gọn nghiệp vụ đã chọn thành tóm tắt. Mỗi thời điểm chỉ mở một bước nhập liệu chính; khu vực Tiến độ hồ sơ bên phải vẫn được giữ. Có thể quay lại bước trước mà vẫn giữ dữ liệu đã nhập; các bước phụ thuộc được đánh giá lại khi thông tin thay đổi.

Đầu bước Chọn nghiệp vụ có nút Chọn lại rõ ràng khi bước này đã thu gọn. Chọn lại mở bước 1 và thu gọn bước đang xem ngay trong cùng vùng làm việc; thao tác mở lại không tự tạo hồ sơ, ghi dữ liệu hoặc đổi nghiệp vụ đã lưu. Khi chuyển từ bước 1 sang bước 2 sau khi máy chủ tiếp nhận hồ sơ, giao diện giữ nguyên vùng đang thao tác, thu gọn bước 1 và mở bước 2 tại chỗ, không tải lại trang và không tự kéo vị trí cuộn.

Chuyển bước dùng chuyển động chiều cao ngắn, khoảng 200 ms, kể cả lần đầu bước nhập thông tin xuất hiện. Nội dung và dữ liệu của phần thu gọn được giữ lại; các ô nhập và nút trong phần đã đóng không nhận focus bằng bàn phím hoặc được đọc như nội dung đang mở. Khi người dùng yêu cầu giảm chuyển động, trạng thái đổi ngay mà không chạy hiệu ứng. Việc chuyển focus cần thiết chỉ diễn ra khi đổi bước đang mở, giữ vị trí cuộn; lần đầu hiển thị trang hoặc một bước mới không tự giành focus. Sau khi mở xong, thanh hành động tiếp tục hoạt động ở vị trí thuận tiện và không bị cắt bởi vùng hiệu ứng.

Việc tạo hồ sơ, lưu thông tin và các lệnh xử lý sử dụng cơ chế chống gửi trùng và kiểm tra phiên bản hiện hành. Lỗi mạng không được làm người dùng tạo lại nhiều hồ sơ. Nghiệp vụ chưa được kích hoạt phải được giải thích ngay từ lựa chọn và trong lúc chuẩn bị; vẫn có thể chuẩn bị hồ sơ theo quyền hiện hữu nhưng chưa được thể hiện là đủ điều kiện xử lý chính thức.

Biểu mẫu chính thức sử dụng một thao tác kiểm tra và lưu để tiếp tục. Thông báo lưu phân biệt rõ chưa lưu, đang lưu, đã lưu, chưa xác định kết quả và lỗi cần sửa. Trường bắt buộc, tùy chọn và lỗi được chỉ ra tại vị trí liên quan. Dữ liệu đã lưu được khôi phục từ nguồn có xác thực; dữ liệu chưa lưu được bảo vệ khi đổi màn hình hoặc tải lại. Nội dung tài chính không được lưu vào localStorage để thay cho lưu trên máy chủ.

## Chứng từ và tiến độ

Tiến độ phân biệt bước đang được xem với kết quả thực tế của hồ sơ. Không đánh dấu một bước hoàn tất chỉ vì người dùng đã đi qua hoặc đã mở bước sau. Chọn một nhóm chưa có nghĩa đã chọn nghiệp vụ cụ thể hoặc đã tạo hồ sơ. Thông tin chỉ thể hiện đã lưu khi có biên nhận phù hợp với hồ sơ và phiên bản hiện hành; sửa lại dữ liệu làm trạng thái trở về có thay đổi chưa lưu. Trong lúc đang lưu, chưa rõ kết quả hoặc cần khôi phục, giao diện thể hiện đúng tình trạng đó.

Số chứng từ đã bổ sung và số còn thiếu dựa trên danh mục bắt buộc đang áp dụng, phiên bản hồ sơ và các tệp đã được máy chủ ghi nhận. Yêu cầu không áp dụng được tách khỏi phần còn thiếu; chứng từ tùy chọn không làm tăng số mục bắt buộc. Khi danh mục chưa tải xong, bị lỗi hoặc không khớp phiên bản, tiến độ phải ghi chưa xác định thay vì hiển thị không còn thiếu hoặc hoàn tất. Nếu không có yêu cầu chứng từ riêng, giao diện giải thích điều đó và vẫn giữ điều kiện kiểm tra chung của hồ sơ.

Các mục tiến độ có thể đưa người dùng về phần tương ứng khi phần đó được phép mở. Phần chưa đáp ứng điều kiện không dẫn tắt qua thao tác lưu, kiểm tra phiên bản, điều kiện chứng từ hoặc quyền xử lý; lý do chưa thể tiếp tục được trình bày bằng ngôn ngữ nghiệp vụ. Sau khi sửa thông tin hoặc thay chứng từ, các kết quả phụ thuộc phải được đánh giá lại trên phiên bản hiện hành.

Mỗi chứng từ có tên, hướng dẫn nội dung, mức độ bắt buộc hoặc tùy chọn và điều kiện áp dụng. Hiển thị rõ còn thiếu, đang tải hoặc kiểm tra an toàn, tệp cần thay, đã bổ sung đủ và trường hợp chưa xác định. Một tệp đã tải hoặc được kiểm tra an toàn không tự chứng minh nội dung tài chính đã hợp lệ. Kết quả kiểm tra nghiệp vụ và điều kiện áp dụng lấy từ máy chủ đúng phiên bản, không suy đoán thành đạt khi lỗi hoặc thiếu dữ liệu.

Các thao tác đính kèm, xem, thay thế và tiếp tục lần tải dở được trình bày ngay tại chứng từ tương ứng. Những chi tiết cấp quyền tải lên, mã hash hoặc bước kỹ thuật do hệ thống thực hiện được giữ bên trong luồng, không yêu cầu người dùng hiểu để hoàn thành nghiệp vụ. Hồ sơ gắn biểu mẫu chính thức tiếp tục dùng đúng mẫu gốc và phiên bản đã chốt.

## Kiểm tra và các bước tiếp theo

Kết quả kiểm tra hồ sơ được hiển thị trong bước cuối. Chỉ thực hiện lệnh khi người dùng chủ động chọn và đã đáp ứng các điều kiện hiện hành. Trạng thái đang kiểm tra, cần bổ sung, sẵn sàng, đã xuất, đã bàn giao và đã duyệt phải phản ánh đúng dữ liệu máy chủ.

Tiến độ ở bước cuối phân biệt chưa kiểm tra, đang kiểm tra, kiểm tra còn vướng mắc, kết quả kiểm tra hiện hành và hồ sơ đã được xác nhận sẵn sàng. Kết quả kiểm tra của phiên bản cũ không được dùng để đánh dấu hoàn tất phiên bản hiện tại. Việc đủ tệp hoặc đã lưu thông tin không tự chứng minh hồ sơ đã qua kiểm soát nghiệp vụ.

Lệnh xác nhận sẵn sàng không được mô tả thành đã gửi duyệt hoặc đã được duyệt. Đã xuất bộ hồ sơ và đã bàn giao cũng là các trạng thái riêng, không dùng thay cho sẵn sàng hoặc phê duyệt. Sau mỗi trạng thái, giao diện chỉ ra đúng công việc tiếp theo mà API đang hỗ trợ và đúng người có quyền thực hiện. Tiến độ tác vụ được cập nhật có giới hạn và dừng khi hoàn thành, rời màn hình hoặc mất quyền. Cảnh báo cần xác nhận vẫn giữ nguyên kết quả tài chính và không trở thành quyền bỏ qua điều kiện chặn.

## Giao diện và khả năng tiếp cận

Sử dụng hệ thành phần chung, thang khoảng cách 4px, khoảng đệm 8–12px, nút và ô nhập khoảng 32px trên máy tính, vùng thao tác tối thiểu 40px trên điện thoại. Bảng và biểu mẫu dễ đọc, có trạng thái focus rõ, thao tác được bằng bàn phím và không tràn ngang toàn trang ở màn hình nhỏ. Màu trạng thái luôn đi cùng chữ hoặc biểu tượng có nghĩa. Không thêm khối giới thiệu đầu trang, tiêu đề lớn lặp menu hoặc lớp thẻ trang trí không cần thiết.

Khu vực Tiến độ hồ sơ bên phải có tiêu đề rõ, thứ tự đọc và trạng thái focus phù hợp; không chỉ dùng màu để thể hiện phần đã hoàn tất hoặc đang bị chặn. Trên màn hình rộng, khu vực này nằm cạnh nội dung giữa và vẫn đọc được khi thao tác; không che biểu mẫu hoặc nút hành động. Trên màn hình nhỏ, tiến độ chuyển thành phần tóm tắt trong cùng luồng nội dung, có thể mở để xem chi tiết mà không ép ba cột, không gây tràn ngang và không che bàn phím hay nút tiếp tục. Mở nhóm bằng bàn phím phải có hành vi tương đương bấm chuột và trạng thái mở hoặc đóng được nhận biết rõ.

## Ranh giới nghiệp vụ

Giữ cổng xác thực máy chủ cho toàn bộ trang nghiệp vụ và tài nguyên riêng tư. Không tự kích hoạt chính sách, tự duyệt hồ sơ, tạo chứng từ giả, thay mẫu gốc, chuyển tiền hoặc đổi hợp đồng API/DB để làm giao diện có vẻ hoàn tất. DEV đang dùng dữ liệu chung cần thể hiện đúng môi trường. Thay đổi giao diện trên DEV được cập nhật trực tiếp trong phiên phát triển, không yêu cầu build và phát hành lại giao diện mỗi lần chỉnh bố cục; chế độ này vẫn giữ cổng xác thực và phạm vi quyền như yêu cầu chung. Mọi tuyên bố đã lưu, kiểm tra hoặc triển khai phải phù hợp với biên nhận và phiên bản thực tế.

## Workbench điều hành

Giao diện nghiệp vụ sử dụng một không gian làm việc Dockview với thanh điều hướng bên trái cố định, thanh chức năng trên cùng và dãy tab theo thứ tự mở. Tổng quan luôn sẵn có; các tab chức năng khác có nút đóng. Mở lại cùng đường dẫn kích hoạt tab hiện có, không tạo bản sao. Chuyển tab, đóng tab hiện hành, điều hướng trình duyệt và tạo hồ sơ mới phải giữ nguyên cơ chế kiểm tra dữ liệu chưa lưu. Khi xác nhận tạo hồ sơ thành công, địa chỉ và tiêu đề tab đang lập được cập nhật tại chỗ, không dựng lại wizard.

Chỉ vùng nghiệp vụ đang hoạt động được dựng; tab không hoạt động giữ đường dẫn trong bộ nhớ phiên, không chạy biểu mẫu ghi dữ liệu ẩn. Khi mở lại, tải dữ liệu đã lưu từ máy chủ. Không lưu danh sách hồ sơ, đường dẫn chứng từ hay dữ liệu tài chính vào localStorage. Thay đổi tài khoản hoặc công ty loại bỏ không gian làm việc cũ; khi quyền truy cập thay đổi, các tab không còn quyền không được mở lại. Thứ tự tab không thay đổi bằng thao tác kéo thả. Vùng nội dung cuộn độc lập, có bố cục sáng/tối đồng nhất và điều hướng phù hợp điện thoại. Các màn hình, hợp đồng API, cổng xác thực và quyền nghiệp vụ hiện có được bảo toàn.
