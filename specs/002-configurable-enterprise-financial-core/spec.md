# SPEC — Finance AI Configurable Enterprise Financial Core

**Trạng thái:** Đề xuất đặc tả nghiệp vụ và chức năng, chưa phê duyệt.  
**Phạm vi:** Mở rộng SPEC 001 Financial Control; tái sử dụng 24 Engine Rust hiện hữu.  
**Baseline đối chiếu:** `nguyentrieu210/Finance-AI`, `main`, commit `4d5844d7c3d62b2f33417bce49550be223ef5e4c`.

## 1. Mục tiêu sản phẩm

Finance AI là nền tảng kiểm soát hồ sơ tài chính đa doanh nghiệp. Một doanh nghiệp có thể cấu hình loại hồ sơ, biểu mẫu, quy định tài chính, chứng từ, luồng phê duyệt, bàn giao và kết xuất hồ sơ mà không phải sửa mã nguồn Financial Core cho từng khách hàng. doanh nghiệp tham chiếu là gói nghiệp vụ tham chiếu đầu tiên, không phải giới hạn của Core.

Giữ ba bản chất giao dịch cấp lõi `ADVANCE`, `SETTLEMENT`, `PAYMENT` và các bất biến kiểm soát tiền, quyền truy cập, bằng chứng, idempotency, audit, reservation và snapshot hiện hữu. Loại hồ sơ nghiệp vụ là một lớp cấu hình có phiên bản, không phải enum cố định và không tự cấp quyền phát sinh giao dịch mới. Hệ thống hỗ trợ cấu hình không lập trình cho người quản trị được ủy quyền; cấu hình phải được kiểm tra tính hợp lệ trước khi phát hành. Không tạo hệ thống kế toán tổng hợp, thuế hay ngân hàng mới trong phạm vi này.

## 2. Căn cứ và giới hạn nguồn

Nguồn tham chiếu: sơ đồ phân loại hồ sơ thanh toán, biểu mẫu Word/Excel và danh mục nhân sự mẫu. Bộ mẫu gồm đề nghị tạm ứng, quyết toán, thanh toán, các bảng kê chi phí và biên bản bàn giao. Mẫu cũ chưa xác nhận hiệu lực không mặc định kích hoạt; các mẫu trùng mã in nhưng khác chức năng cần ID nội bộ riêng.

Bản chất, trường dữ liệu và điều kiện chứng từ của năm luồng bên dưới được rút từ sơ đồ và biểu mẫu. Các năng lực Core, quy tắc an toàn, hành vi giao diện, mô hình phiên bản và đề xuất phân quyền là yêu cầu mở rộng sản phẩm, không phải khẳng định quy chế doanh nghiệp tham chiếu đã phê duyệt. Không có quy chế công tác phí, ngưỡng phê duyệt, quy trình hoàn chỉnh, hợp đồng hay bộ chứng từ đã thực hiện để suy ra mức tiền, quyền ký, thời hạn kiểm soát hoặc điều kiện pháp lý. Mọi cấu hình như vậy phải chờ dữ liệu và quyết định của doanh nghiệp. Không đưa email, tên người ký cố định, tài khoản ngân hàng mẫu, chữ ký, con dấu hoặc ví dụ chứa dữ liệu cá nhân vào mã nguồn hay cấu hình dùng chung.

## 3. Dossier Engine — Hồ sơ tài chính cấu hình được (E01/E18)

Mỗi doanh nghiệp có danh mục loại hồ sơ nghiệp vụ độc lập. Một loại hồ sơ có mã, tên, mô tả, loại giao dịch lõi, điều kiện áp dụng, bộ biểu mẫu, schema chứng từ, chính sách, luồng xử lý, quy tắc cấp số và bộ mẫu xuất. Cho phép phân nhóm, loại con, tắt hoặc thay thế phiên bản. Loại con phải tương thích với bản chất tài chính của loại giao dịch lõi.

Người dùng chọn loại hồ sơ theo tên nghiệp vụ, không phải chọn engine. Khi tạo hồ sơ, hệ thống tự nhận công ty, người lập và các đơn vị mà người dùng được phép đại diện; yêu cầu chọn đúng đơn vị nếu có nhiều phạm vi. Hồ sơ nháp ghi nhận phiên bản cấu hình đã áp dụng; thay đổi chính sách sau đó không sửa lịch sử. Khi cần chuyển cấu hình hoặc loại hồ sơ, chỉ thực hiện trên bản nháp hợp lệ, kiểm tra tương thích và yêu cầu xác nhận nếu mất dữ liệu; bản đã niêm phong phải tạo revision theo workflow hiện hữu.

Mã hồ sơ nghiệp vụ và số văn bản xuất là hai định danh khác nhau; quy tắc cấp số có thể theo công ty, đơn vị, loại, năm hoặc kỳ đã cấu hình, chống trùng khi tạo đồng thời. Duy trì mã định danh ổn định, lịch sử trạng thái, hồ sơ nguồn, hồ sơ bổ sung, quyết toán, hoàn ứng, thanh toán tiếp theo và liên kết chứng từ. Hồ sơ cũ chưa có subtype vẫn truy cập được, không tự suy diễn subtype hay làm lại giao dịch.

## 4. Dynamic Form Engine — Biểu mẫu và bảng dữ liệu động (E19)

Mở rộng schema hiện có từ text, decimal, money, date, boolean và enum sang các nhóm lặp, bảng nhiều dòng, tham chiếu danh mục, tệp/chứng từ, người dùng, đơn vị, nhà cung cấp, hợp đồng và khoản tạm ứng. Các kiểu dữ liệu có ràng buộc về phạm vi, độ dài, số dòng, currency, độ chính xác, nguồn và quyền đọc. Mỗi dòng có ID ổn định, không dùng số thứ tự hiển thị làm khóa. Cho phép thêm, xóa, sắp xếp, dán nhiều dòng, nhập bảng Excel có mapping và hiển thị lỗi tới từng ô. Không đọc các dòng mẫu, sheet phụ hay dữ liệu ví dụ thành giao dịch thực.

Biểu mẫu có trường dùng chung và phần riêng theo loại hồ sơ; điều kiện hiển thị, bắt buộc và chỉ đọc được đánh giá nhất quán ở client và server. Có thể tạo nhiều bảng trên một hồ sơ, ví dụ khoản tạm ứng đã nhận, chi phí, chứng từ kèm theo và chênh lệch. Dữ liệu nhập một lần, dùng lại cho các biểu mẫu và mẫu xuất. Tự điền thông tin tổ chức, nhân viên, thời điểm và tham chiếu tài chính từ nguồn có quyền truy cập; không sửa ngầm giá trị đã xác minh.

Công thức khai báo kiểu an toàn cho phép cộng, trừ, nhân, chia, tổng theo bảng, điều kiện, so sánh, ngày, làm tròn theo chính sách và chuyển tiền thành chữ tiếng Việt. Không thực thi macro, script, mã tùy ý, truy cập mạng hay tham chiếu ngoài. Kiểm tra vòng lặp phụ thuộc, dữ liệu thiếu, phép chia 0 và tràn số; trường tài chính chưa đủ dữ kiện phải thể hiện chưa xác định, không thay bằng 0. Server là nguồn tính chính thức; client chỉ xem trước. Giá trị do người dùng khai báo, OCR, dữ liệu tham chiếu, công thức và dữ liệu đã xác minh có provenance riêng. Kết quả tính không biến dữ liệu khai báo thành bằng chứng tài chính xác thực.

Quản trị viên có giao diện thiết kế form, xem thử với dữ liệu giả lập, xem thay đổi giữa các phiên bản, phát hành/thu hồi theo quyền. Hồ sơ lưu schema, công thức, giá trị, nguồn và phiên bản chính sách cần thiết để tái tạo chính xác dữ liệu đã niêm phong.

## 5. Financial Calculation Engine — Tính toán và đối chiếu tài chính (E11–E14, E15/E16)

Mọi số tiền dùng Decimal/Money hiện có và currency rõ ràng. Phân biệt số dự trù, số đề nghị, số được duyệt, số giữ hạn mức, số đã thực chi, số quyết toán, số hoàn ứng xác nhận và số dư. Không suy ra thực chi từ phê duyệt hồ sơ, xuất tài liệu hoặc xác nhận bàn giao. Không tự suy ra thuế, chiết khấu hay khoản khấu trừ chưa có dữ liệu và chính sách. Quy tắc làm tròn, ngoại tệ, thuế, kỳ hạn và giới hạn phải cấu hình theo nguồn có thẩm quyền.

Dự trù tạm ứng: từng khoản có nội dung, đơn vị tính, số lượng, đơn giá, thành tiền và ghi chú. Số lượng và đơn giá có thể không áp dụng đối với khoản ước tính trọn gói; khi đó nhập thành tiền có giải trình. Tổng dự trù là tổng thành tiền; số đề nghị đợt này không vượt tổng dự trù đối với gói doanh nghiệp tham chiếu. Theo dõi hạn nhận tiền, hạn hoàn ứng và số dư nợ tại thời điểm kiểm tra; quá hạn là tín hiệu nghiệp vụ, không tự áp dụng chế tài chưa được cấu hình.

Quyết toán: chọn một hoặc nhiều khoản tạm ứng đã được xác nhận thuộc cùng phạm vi được phép. Hiển thị số tiền đã tạm ứng, số còn khả dụng và các khoản đã phân bổ/giữ chỗ. Phân biệt quyết toán toàn phần và từng phần. Với I là số tiền tạm ứng thực tế được đưa vào quyết toán và II là tổng chi phí đủ điều kiện, hiển thị khoản thu hoàn ứng `max(I-II,0)` hoặc chi thêm `max(II-I,0)` trong trường hợp quyết toán toàn phần. Phần tạm ứng chưa quyết toán hoặc chưa xác nhận hoàn trả vẫn là số dư đang mở; không tự đánh dấu tất toán từ công thức. Chi thêm phải có phê duyệt và chứng cứ thực chi độc lập; hoàn ứng chỉ giảm số dư khi nguồn có thẩm quyền xác nhận. Không sử dụng cùng một số dư cho hai quyết toán đồng thời; dùng cơ chế reservation và giao dịch nguyên tử hiện hữu. Trường hợp không có tạm ứng trước chỉ được cho phép khi có chính sách riêng; không tạo khoản tạm ứng giả.

Công tác phí: theo từng nhân viên, chức vụ, ngày bắt đầu/kết thúc, số ngày đủ điều kiện, đơn giá và thành tiền. Thành tiền bằng số ngày tính công tác phí nhân đơn giá. Số ngày và đơn giá được xác định theo chính sách công tác phí có hiệu lực hoặc dữ liệu xác nhận có căn cứ; không mặc định ngày lịch hoặc một mức phụ cấp chung. Cho phép khác mức phụ cấp theo người, ngày hay điều kiện nếu quy chế cho phép. Phát hiện dòng trùng, khoảng thời gian không hợp lệ và khả năng trùng chi phí với hóa đơn.

Thanh toán NCC: liên kết nhà cung cấp/người thụ hưởng, hợp đồng hoặc báo giá, đề xuất mua hàng, đợt và điều kiện thanh toán. Phân biệt trước/sau giao hàng; nếu hợp đồng có nhiều đợt, duy trì hạn mức riêng và lũy kế được duyệt/đã chi/còn lại. Tiền trả trước có thể được đối trừ vào đợt sau theo chính sách và dữ liệu đã xác minh. Hệ thống đối chiếu số tiền, chứng từ, người nhận, điều kiện giao hàng, khấu trừ và ngân sách trước khi đủ điều kiện trình. Không tạo giao dịch chuyển tiền tự động trong phạm vi Core kiểm soát này.

## 6. Document Requirement Engine — Chứng từ theo điều kiện (E05–E10/E15/E21)

Mỗi loại hồ sơ có danh mục yêu cầu chứng từ theo phiên bản. Một yêu cầu có loại tài liệu, bắt buộc/tùy chọn/có điều kiện, số lượng tối thiểu, nhóm lựa chọn OR/AND, loại bản lưu, thời điểm cần, quy tắc đối chiếu và khả năng ngoại lệ nếu được chính sách cho phép. Điều kiện có thể dựa vào loại hồ sơ, phương thức thanh toán, giai đoạn giao hàng, hợp đồng, giá trị và dữ liệu đã xác minh. Tách trường hợp không áp dụng khỏi còn thiếu. Các biểu mẫu hệ thống sinh ra và chứng từ bên ngoài là hai nhóm tài liệu khác nhau.

Người dùng nhìn thấy danh mục yêu cầu đúng loại hồ sơ ngay khi tạo; tải tệp, chọn loại chứng từ, thêm nhiều tệp, xem trước và gắn tài liệu vào yêu cầu. OCR/Document Intelligence hỗ trợ nhận dạng số, ngày, đơn vị, giá trị, dòng hàng và người nhận; dữ liệu đề xuất hiển thị nguồn/trang/vùng, độ tin cậy nếu có, cho phép sửa và xác minh. Không tự công nhận tài liệu hợp lệ chỉ vì OCR đọc được hoặc vì tên tệp khớp. Thiếu bằng chứng quan trọng phải chặn chuyển trạng thái theo chính sách; ngoại lệ cần quyền, lý do và audit, không vượt các ràng buộc cứng về tiền và quyền.

Chứng từ có hash, định danh bản lưu và version lưu trữ bất biến, được kiểm tra malware, phạm vi công ty và quyền truy cập trước khi sử dụng. Tái sử dụng chứng từ cần liên kết nguồn và đối chiếu phần giá trị được sử dụng; nhận diện trùng hóa đơn/chứng từ và trường hợp thanh toán nhiều đợt hợp lệ, không tự xóa chứng từ bị nghi trùng. Thay đổi chứng từ sau kiểm soát làm mất hiệu lực kết quả phụ thuộc và yêu cầu kiểm tra lại. Bản giấy và bản scan là hai trạng thái riêng; xác nhận đã nhận bản giấy không đồng nghĩa phê duyệt thanh toán.

## 7. Office Template Engine — Kết xuất bộ hồ sơ (E20)

Hỗ trợ đăng ký mẫu Word DOTX/DOCX và Excel XLSX, xem thử, mapping các trường và bảng lặp vào vùng định sẵn, quản lý phiên bản, phạm vi công ty và hiệu lực. Template có ID riêng và mã hiển thị; một bộ hồ sơ có nhiều mẫu, thứ tự, điều kiện áp dụng và định dạng xuất. Hỗ trợ nhiều bảng lặp trong cùng một tài liệu, bảng tổng hợp, vùng chữ ký, tiêu đề lặp qua trang, ngắt trang, ô gộp, định dạng số/ngày tiếng Việt, in đúng khổ và vùng in đã cấu hình. Không giả định tất cả template đều A4 nếu nguồn không quy định.

Giữ bố cục của mẫu được duyệt: header/footer, logo có quyền sử dụng, lề, font, đường viền, vùng ký, độ rộng cột, chiều cao dòng. Với bảng phát sinh nhiều dòng, mở rộng vùng dữ liệu và điều chỉnh phần tổng, vùng in, vị trí khối ký phù hợp. Không bỏ sót dòng thứ bảy hoặc giới hạn dữ liệu vào số dòng có sẵn. Số tiền và kết quả tài chính lấy từ engine đã tính, không chạy công thức Excel không tin cậy; công thức được giữ/xuất khi nằm trong tập công thức an toàn đã được duyệt và đối chiếu chính xác với server. Chuyển DOTX thành tài liệu DOCX đã điền thay vì sửa mẫu gốc. Không sao chép tên người ký cố định, dữ liệu ví dụ, chữ ký hay con dấu vào tài liệu mới; dùng vai trò/người có thẩm quyền đã xác nhận và vùng ký phù hợp.

Bản xem trước khi duyệt được đánh dấu bản nháp; bản chính thức sinh từ revision/snapshot đúng trạng thái và bộ template đã pin. Một lệnh xuất tạo bộ tài liệu hoàn chỉnh gồm đề nghị, bảng kê cần thiết, danh mục chứng từ, bản PDF theo cấu hình và tệp nguồn được phép xuất. Gói ZIP có manifest về revision, phiên bản mẫu, tài liệu, thứ tự, hash và nguồn. Cho phép tải từng tệp hoặc toàn bộ gói theo quyền. Khi một mẫu lỗi, gói không được báo hoàn tất giả; có thông tin mẫu lỗi và cơ chế thử lại không phát sinh bộ trùng. Tài liệu xuất cũ không thay thế bằng template mới. Tất cả thao tác nhập mẫu và render tuân thủ kiểm soát OOXML, sandbox, giới hạn tài nguyên và quyền truy cập hiện hữu; tệp không tương thích phải báo rõ thay vì sinh tài liệu sai.

## 8. Workflow Engine — Trình, kiểm soát, phê duyệt và bàn giao (E18/E03/E22/E23)

Loại hồ sơ được gắn quy trình theo công ty và chính sách. Hỗ trợ nháp, trình kiểm soát, yêu cầu bổ sung/trả lại, trình phê duyệt, chấp thuận/từ chối, chuẩn bị bộ hồ sơ, bàn giao và theo dõi thực chi/quyết toán; ánh xạ rõ vào state machine hiện hữu, không dùng tên trạng thái mới để vượt guard. Trình tự và quyền chuyển bước được cấu hình theo điều kiện, chức vụ, đơn vị, giá trị hoặc nhóm giao dịch. Các chữ ký trên biểu mẫu doanh nghiệp tham chiếu cung cấp vai trò tham chiếu (người đề nghị, phụ trách đơn vị, kế toán trưởng/trưởng phòng, lãnh đạo phê duyệt), không xác định đầy đủ thứ tự ký, ngưỡng hoặc quyền thay thế. Quản trị viên cấu hình sau khi quy chế được duyệt.

Mọi hành động phải kiểm tra quyền thực tế trên server, tenant/company/department, revision hiện hành và các điều kiện tài chính, bằng chứng và quyền phê duyệt. Có thể giữ bản nháp chưa đủ dữ liệu nhưng không được gửi bước cần chứng từ hoặc dữ liệu còn thiếu. Khi trả lại phải chỉ ra lỗi theo mục hoặc dòng, người xử lý tiếp theo và lý do. Không cho người lập tự xác nhận bằng chứng độc lập nếu chính sách yêu cầu phân tách nhiệm vụ. Thay đổi người nhận tiền, giá trị, hồ sơ nguồn hoặc dữ liệu trọng yếu sau phê duyệt phải tạo revision và chạy lại các bước phụ thuộc. Bảo toàn lịch sử và kết quả cũ.

Bàn giao chứng từ: quản lý người giao, bộ phận, người nhận, ngày nhận, nội dung, từng chứng từ với số/ngày, loại bản lưu, số lượng, ghi chú và tình trạng tiếp nhận. Sinh biên bản từ danh sách chứng từ; cho phép bàn giao nhiều đợt, ghi nhận phần thiếu và hoàn trả. Biên bản thể hiện đúng người giao/nhận và thời gian xác nhận, không tự tạo xác nhận của bên kia. Trạng thái xuất hồ sơ, bàn giao, phê duyệt, ghi nhận thanh toán, hoàn ứng và tất toán phải phân biệt. Tích hợp DO/ERP/bank chỉ thông qua adapter có hợp đồng và quyền hợp lệ; hỗ trợ đối soát thủ công có chứng cứ nếu chưa kết nối hệ thống ngoài. Không suy diễn trạng thái thanh toán từ ACK của hệ thống khác.

## 9. Gói nghiệp vụ tham chiếu doanh nghiệp tham chiếu

| Mã | Giao dịch lõi | Biểu mẫu bắt buộc theo sơ đồ | Chứng từ gốc theo sơ đồ |
|---|---|---|---|
| HS01 | ADVANCE | Đề nghị tạm ứng (ĐNTU), M06 Bảng kê dự trù tạm ứng | Sơ đồ không liệt kê chứng từ gốc riêng; áp dụng quy chế khi có |
| HS02 | SETTLEMENT | Quyết toán tạm ứng (QTTU), M04 Bảng kê phụ cấp công tác phí | Quyết định cử đi công tác bắt buộc; giấy đi đường, hóa đơn, bill chuyển khoản nếu có |
| HS03 | SETTLEMENT | Quyết toán tạm ứng (QTTU), M05 Bảng kê mua hàng | Nếu có: bill chuyển khoản, hóa đơn mua hàng thông thường, biên nhận, chứng từ liên quan khác |
| HS04.1 | PAYMENT | Đề nghị thanh toán (ĐNTT) | Hợp đồng hoặc báo giá scan; đề nghị thanh toán NCC scan; đề xuất mua hàng |
| HS04.2 | PAYMENT | Đề nghị thanh toán (ĐNTT) | Các chứng từ của HS04.1, hóa đơn GTGT, biên bản nghiệm thu hoặc bàn giao hàng hóa |

HS04.1/HS04.2 là mã kỹ thuật đề xuất để phân biệt hai nhánh HS04 trong sơ đồ, không phải mã văn bản đã được doanh nghiệp tham chiếu ban hành. Hồ sơ có hóa đơn nhưng không phải công tác phí và hồ sơ hỗn hợp HS02/HS03 cần chính sách phân loại riêng; không tự bỏ yêu cầu quyết định cử đi công tác trong cấu hình gốc của sơ đồ. Nếu doanh nghiệp xác nhận có nhánh chi phí có hóa đơn không liên quan công tác, quản trị viên cấu hình subtype/điều kiện riêng.

Mẫu ĐNTU: số văn bản, ngày lập, người đề nghị, đơn vị, lý do, tiền mặt/chuyển khoản, số tiền bằng số/chữ, người nhận và tài khoản/ngân hàng nếu chuyển khoản, thời hạn nhận, hạn hoàn ứng, số dư nợ và số tiền đợt này để kế toán kiểm tra. M06: tên người lập, đơn vị, nội dung, đơn vị tính, số lượng, đơn giá, thành tiền, ghi chú và tổng; số tiền đợt này có thể nhỏ hơn hoặc bằng tổng. Công thức mẫu `SUM(F7:F12)` đang tham chiếu cột đơn giá thay vì thành tiền; yêu cầu nghiệp vụ lấy tổng cột thành tiền, cần chủ mẫu xác nhận khi phát hành mẫu mới.

Mẫu QTTU: số văn bản, người lập/đơn vị, nội dung, phương thức tạm ứng, thông tin chuyển khoản, bảng các khoản tạm ứng (hình thức, ngày, số tiền), bảng chứng từ chi (tên, số, ngày, số tiền), tổng I/II, thu hoàn ứng/chi thêm và số bằng chữ. M04: nhân viên, chức vụ, ngày đi/về, số ngày theo quy chế, đơn giá phụ cấp, thành tiền. Công thức nguồn `SUM(H6:H10)` bỏ dòng H11; tổng hệ thống phải tính mọi dòng hợp lệ, cần chủ mẫu xác nhận sửa biểu mẫu. M05 mua hàng: người lập/đi mua, đơn vị, tên hàng, địa chỉ mua, đơn vị tính, số lượng, đơn giá, thành tiền và tổng. Không đồng nhất “hóa đơn mua hàng thông thường” với hóa đơn GTGT hay tự kết luận hợp lệ thuế.

Mẫu ĐNTT: người đề nghị, đơn vị, nội dung, số tiền số/chữ, thời hạn thanh toán, người thụ hưởng, tài khoản, ngân hàng và bảng chứng từ (tên, số, ngày, loại bản lưu, số lượng, ghi chú). Liên kết hợp đồng/đề xuất mua, đợt thanh toán và chứng từ giao nhận; trường bổ sung phục vụ kiểm soát có thể không in trên mẫu gốc.

Biên bản bàn giao M05 (mã in trùng) là mẫu riêng với bảng kê mua hàng trùng mã in. M04.1 phiên bản cũ chỉ lưu như mẫu tham chiếu chưa kích hoạt; không dùng dữ liệu ví dụ trong sheet, không tự coi là luồng thứ sáu.

## 10. Giao diện sản phẩm và kết nối dữ liệu thật

Workspace phải sử dụng API nghiệp vụ đã xác thực thay cho danh sách rỗng và nút bị khóa ở bản đối chiếu. Trang tổng quan hiển thị số liệu đúng phạm vi người dùng, không sinh số liệu minh họa khi chưa kết nối. Tạo hồ sơ theo wizard có thể quay lại và lưu nháp: chọn loại nghiệp vụ, nhập thông tin và bảng kê, đính kèm/xác minh chứng từ, xem kết quả kiểm tra và gửi xử lý. Hiển thị tiến độ lưu, lỗi theo ô, lỗi kết nối và khả năng tiếp tục nháp. Không yêu cầu người dùng nhập bearer token hoặc company UUID thủ công trong giao diện sản phẩm.

Chi tiết hồ sơ hiển thị bản đề nghị, bảng kê, giá trị đã tính, chứng từ, lịch sử và hành động theo quyền. Màn hình kế toán đối chiếu từng khoản với chứng từ, tạm ứng, hợp đồng và ngân sách; xem nguồn ngay cạnh giá trị cần kiểm tra. Màn hình người phê duyệt nêu tổng tiền, người thụ hưởng, mục đích, điều kiện còn thiếu, chênh lệch, ngoại lệ, lịch sử và quyền hành động hiện có. Giao diện desktop hỗ trợ bảng nhiều cột; mobile có biểu mẫu theo nhóm, xem chi tiết từng dòng và thao tác đính kèm phù hợp.

Quản trị nghiệp vụ cho phép cấu hình loại hồ sơ, form, yêu cầu chứng từ, quy tắc tính, workflow và mẫu xuất trong một gói có phiên bản, xem thử và phát hành đúng quyền. Không để người dùng thường sửa rule tài chính hay template đã phát hành. Bộ lọc danh sách có loại nghiệp vụ, bản chất giao dịch, đơn vị, trạng thái, kỳ hạn, người xử lý và giá trị theo quyền.

## 11. Dữ liệu nhân sự và cấu hình đa doanh nghiệp (E02–E04)

Tái sử dụng Identity/Organization/Permissions/Membership. Danh sách email doanh nghiệp là nguồn tham chiếu nhập danh mục, không phải quyền đăng nhập hay quyền phê duyệt. Giao diện quản trị hỗ trợ xem trước mapping, chuẩn hóa email, phát hiện trùng, dòng lỗi và mời tài khoản; chỉ tạo membership theo quy trình được phê duyệt, có thể phân công nhiều đơn vị/vai trò đúng phạm vi. Không tự gửi lời mời từ việc tải file, không suy ra người có quyền duyệt từ email hoặc tên. Tên và chức vụ in trên hồ sơ lấy từ dữ liệu xác minh tại thời điểm phù hợp. Dữ liệu tài khoản nhận tiền cần quyền truy cập riêng và che bớt khi hiển thị không cần thiết.

Gói nghiệp vụ của một tenant/company không được truy cập, sửa, xuất hoặc tham chiếu dữ liệu riêng của doanh nghiệp khác. Có thể sao chép cấu hình khung không chứa dữ liệu cá nhân hoặc bí mật sang doanh nghiệp mới, tạo phiên bản mới và phê duyệt riêng. Không nhúng tên khách hàng, mã nghiệp vụ, email, mức chi hay biểu mẫu đặc thù vào engine dùng chung.

## 12. Tính nhất quán, lịch sử và vận hành

Mỗi revision cần xác định được loại hồ sơ, phiên bản form, rules, workflow, template, giá trị, bảng chi tiết, chứng từ, nguồn dữ liệu và các quyết định đã dùng. Dùng lại cơ chế tenant scope, optimistic version, idempotency, audit/outbox, snapshot, storage version và hash hiện hữu. Lưu nháp, submit, phân bổ, phê duyệt, export và bàn giao phải có hành vi an toàn khi retry, mất kết nối hoặc xử lý đồng thời. Không chiếm quyền hay ghi đè revision của người khác. Mọi số liệu dashboard/KPI phải dựa trên dữ liệu thực, phân biệt số hồ sơ, số tiền đề nghị, đã duyệt, đã chi và chưa quyết toán; không cộng trùng tiền tạm ứng và tiền quyết toán tương ứng.

Hỗ trợ dữ liệu cũ bằng mapping có kiểm tra; hồ sơ lịch sử giữ nguyên kết quả và mã định danh. Thay đổi cấu hình không mở lại giao dịch đã đóng hoặc tự phân loại dữ liệu cũ. Mở rộng quy mô dòng biểu mẫu, kích thước tệp và số mẫu xuất với giới hạn cấu hình được bảo vệ, thông báo rõ khi vượt giới hạn; không bỏ các kiểm soát chống zip bomb, malware, truy cập trái phép và tài nguyên quá mức. Các engine không khả dụng phải phản ánh lỗi/trạng thái thật, không đánh dấu hồ sơ đã kiểm tra, xuất, bàn giao hoặc thanh toán khi chưa có căn cứ.

## 13. Phạm vi mở rộng và đối chiếu mã nguồn

Baseline có 24 module Rust. `crates/workflow/src/draft.rs` cố định ba kind lõi; `crates/forms/src/schema.rs` chỉ có sáu kiểu đơn và điều kiện equals; `crates/templates/src/export.rs` yêu cầu `template_ids.len() == 1`; `apps/web/src/product/Workspace.tsx` chứa wizard với nút Tiếp tục disabled và bảng chưa nối dữ liệu. Các crate advances/financial, forms, templates, documents, workflow, policy, permissions, audit, integration là nền tảng tái sử dụng. Đây là phát hiện đọc mã nguồn, không phải kết quả kiểm thử chạy thực tế. Không khẳng định mọi nhánh hoặc deployment hiện có cùng trạng thái với main.

Mở rộng tập trung trong các engine hiện hữu. Cấu hình doanh nghiệp tham chiếu là dữ liệu nghiệp vụ tách riêng. Không yêu cầu tạo thêm sáu crate, thay Rust-native core, thay đổi bản chất giao dịch lõi hay sao chép một hệ thống tài chính mới. Các quy chế chưa được cung cấp (công tác phí, thẩm quyền/luồng duyệt, chính sách hoàn ứng, xử lý hồ sơ hỗn hợp, thời hạn, quy tắc thuế, hiệu lực mẫu cũ, hợp đồng tích hợp) được biểu diễn là chưa cấu hình hoặc chưa xác minh; hệ thống không tự đặt giá trị hoặc cho qua các điều kiện bắt buộc vì thiếu dữ liệu.
