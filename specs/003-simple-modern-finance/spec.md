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

Chuyển bước dùng hiệu ứng thu/mở theo chiều cao nội tại, nội dung hiện dần và dịch nhẹ, vòng số đổi trạng thái; chỉ báo bước hiện tại trượt trong vùng tiến độ. Thanh tiến độ tính theo các bước thực sự hoàn tất do trạng thái hồ sơ xác nhận, không theo vị trí đang xem. Hiệu ứng không tải lại trang, không tự cuộn, không thay nút Chọn lại, không gắn lại ô nhập và không bỏ qua điều kiện nghiệp vụ. Người chọn giảm chuyển động nhận giao diện tức thời. Tận dụng token và thành phần chung, không sao chép block trả phí.

## Ranh giới nghiệp vụ

Giữ cổng xác thực máy chủ cho toàn bộ trang nghiệp vụ và tài nguyên riêng tư. Không tự kích hoạt chính sách, tự duyệt hồ sơ, tạo chứng từ giả, thay mẫu gốc, chuyển tiền hoặc đổi hợp đồng API/DB để làm giao diện có vẻ hoàn tất. DEV đang dùng dữ liệu chung cần thể hiện đúng môi trường. Thay đổi giao diện trên DEV được cập nhật trực tiếp trong phiên phát triển, không yêu cầu build và phát hành lại giao diện mỗi lần chỉnh bố cục; chế độ này vẫn giữ cổng xác thực và phạm vi quyền như yêu cầu chung. Mọi tuyên bố đã lưu, kiểm tra hoặc triển khai phải phù hợp với biên nhận và phiên bản thực tế.

## Trợ lý tài liệu trong bước chọn nghiệp vụ

Bước 1 có thể nhận một tệp ảnh JPG/PNG, PDF, Word DOCX hoặc Excel XLSX trước khi tạo hồ sơ. Việc đọc trước phải hiển thị rõ nguồn dữ liệu và giới hạn xử lý, không suy ra nghiệp vụ chỉ từ tên tệp. Đề xuất nghiệp vụ cụ thể theo danh mục được phép; nếu chưa đủ căn cứ hoặc có nhiều trường hợp phù hợp, người dùng xác nhận trường hợp đúng. Từng giá trị nhận diện có giá trị gốc, nguồn đoạn/trang/ô và định danh hash của tài liệu. Giá trị không chắc chắn, mâu thuẫn, thiếu đơn vị tiền, kết quả công thức chưa đối chiếu hoặc trường không tương thích không được tự điền. Không ghi hồ sơ hoặc gọi AI bên ngoài trong lúc đọc trước.

Sau khi người dùng xác nhận và máy chủ cấp mã hồ sơ, chỉ điền các giá trị đã chọn vào trường tương thích của biểu mẫu mới; không ghi đè thông tin đã lưu. Tệp gốc và kết quả đọc trước giữ trong phiên làm việc và gắn đúng hồ sơ vừa tạo, không lưu dữ liệu tài chính vào bộ nhớ bền của trình duyệt. Bước 3 cho xác nhận loại và tải lại chính tệp đã giữ qua quy trình upload, hash, phiên bản, chống gửi trùng và quét an toàn hiện có. Chứng từ còn thiếu và kết quả cuối vẫn do quy định và API hiện hành xác định. Không coi đề xuất là chứng từ đã xác minh, không tự phê duyệt.

Đích đến là sử dụng Document Intelligence, OCR và mô hình được phê duyệt để đọc ảnh hoặc tài liệu trước khi tạo hồ sơ, trích xuất các trường và bảng kê, đối chiếu với hồ sơ hiện hữu, hỗ trợ nhận diện nghiệp vụ và chứng từ. Khi chưa có API OCR trước hồ sơ hoặc nhà cung cấp AI được duyệt, giao diện phải thể hiện giới hạn thật, chỉ sử dụng đọc lớp văn bản theo quy tắc và đưa ảnh/tệp scan vào quy trình OCR hiện hữu sau khi tệp qua kiểm tra an toàn. Việc sử dụng AI không mở quyền vượt qua quy trình, quyết định tài chính hoặc tự chuyển tiền.

### OCR cục bộ trước khi tạo hồ sơ

Trợ lý đọc ảnh JPG/PNG và những trang PDF không có lớp văn bản bằng Tesseract.js WebAssembly với dữ liệu ngôn ngữ tiếng Việt và tiếng Anh được khóa phiên bản. Tệp worker, lõi WASM và mô hình được phục vụ từ Finance qua vùng tài nguyên được xác thực, không lấy CDN lúc xử lý hồ sơ. Giới hạn tệp 10 MiB, ảnh đầu vào 24 triệu điểm ảnh, ảnh xử lý khoảng 4 triệu điểm ảnh, PDF 30 trang và tối đa 4 trang scan/lượt; phần vượt phạm vi phải được thông báo. Một lượt đọc có thời hạn, người dùng được dừng và chọn thủ công. Nguồn đề xuất OCR ghi vị trí dòng, trang, vùng tọa độ trên ảnh xử lý, điểm chất lượng và phiên bản bộ đọc. Không dùng điểm OCR như xác suất hồ sơ đúng. Dòng chữ không rõ và trường tài chính không đủ chất lượng không tự điền. Tệp gốc giữ nguyên hash, không tự ghi vào hồ sơ trước khi người dùng xác nhận. Chưa kết nối mô hình ngôn ngữ cho dữ liệu tài chính thật nếu chưa có phê duyệt provider và kiểm thử quyền, cô lập và nguồn bằng chứng.

### Tệp Word nhị phân .doc

Bước 1 nhận thêm Word 97–2003 (.doc) thực sự, đọc cấu trúc compound file và bảng mảnh văn bản của phần thân tài liệu tại trình duyệt. Không đổi đuôi, không chạy macro, không mở đối tượng nhúng hay liên kết ngoài; giới hạn kích thước, số chuỗi và số ký tự, từ chối cấu trúc lỗi, tệp mã hóa và các phiên bản không hỗ trợ. Nguồn đề xuất ghi vị trí ký tự và phiên bản bộ đọc. Chưa diễn giải bố cục, chữ ký, ảnh, trường động hoặc các phần phụ của Word cũ; người dùng phải đối chiếu. Khi hợp đồng tải chứng từ chưa hỗ trợ MIME application/msword, giữ nguyên tệp và hash trong phiên, thông báo rõ chưa lưu bản gốc. Bước 3 cho phép người dùng đính kèm bản PDF/DOCX đã chuyển đổi và xác nhận đã đối chiếu, qua quy trình kiểm tra chứng từ hiện hành. Không đánh dấu tệp gốc đã tiếp nhận dựa trên bản chuyển đổi. Việc hỗ trợ lưu nguyên bản .doc phải có kiểm thử chấp nhận định dạng, cách ly tài liệu, quét an toàn và xem trước phía máy chủ trước khi phát hành.

### Lưu nguyên bản Word .doc (mở rộng có điều kiện)

Khi backend đã triển khai đầy đủ admission Word nhị phân, migration tương ứng và worker/scanner tương thích được nghiệm thu, API phiên làm việc mới công bố khả năng lưu nguyên bản .doc. Việc bật cờ triển khai chỉ được thực hiện sau nghiệm thu; mặc định tắt, thiếu schema hoặc object storage thì không công bố. Giao diện giữ luồng chuyển đổi PDF/DOCX khi backend cũ hoặc chưa đủ điều kiện. Khi được hỗ trợ, bước 3 dùng chính tệp gốc đã nhận diện hoặc tệp Word .doc chọn trực tiếp, giữ nguyên MIME, byte, SHA-256, phiên bản và quyền tải. Backend kiểm tra cấu trúc compound file, luồng WordDocument và bảng text, giới hạn kích thước, từ chối cấu trúc vòng lặp, container khác loại, tệp mã hóa, storage nhúng và stream ngoài tập cho phép. Bản gốc chỉ được cung cấp dưới dạng tải xuống có kiểm tra quyền sau quét mã độc và phiên bản bất biến; không chạy Office, xem trước inline, OCR server hoặc trích xuất Word cũ. Export giữ tên đuôi .doc và hash gốc. Không coi kết quả đọc trước hoặc hoàn thành job quét là xác minh nghiệp vụ. Không thay đổi đường nhận tệp synthetic database-only để tránh bỏ qua kiểm tra cấu trúc thật. Migration tiến tới và điều kiện rollback không làm mất chứng từ đã ghi. Nghiệm thu backend cần thực hiện trên database/object storage/scanner cô lập trước khi bật cờ trên LIVE.

Nghiệm thu kỹ thuật Word .doc trên nhánh tích hợp dùng bản build cùng commit, PostgreSQL/pgvector mới, MinIO versioned và ClamAV với chữ ký tổng hợp trên runner cô lập. Phải kiểm tra tệp DOC thật, tải xuống nguyên byte sau quét, từ chối container sai, không cho tải khi đang cách ly hoặc bị từ chối, và xác nhận đường OCR server bị chặn. Chữ ký tổng hợp chỉ kiểm chứng đường truyền và quyết định quét, không thay thế bộ dữ liệu mã độc và nghiệm thu bảo mật thực tế.
