// Optional Nam Viet company reference; never used as an active policy or runtime authorization.
// Source: TCKT/QT-01 revision 01, effective 01/08/2025, Appendix 01 and 02.
// Source section identifiers are not runtime dossier codes.
export const namViet2025={
 code:'TCKT/QT-01',revision:'01',effective:'01/08/2025',
 rules:[
 ['IV.1.4','Tạm ứng cá nhân','Tối đa 20.000.000 đồng. Đoàn công tác: TGĐ/CTQ duyệt bảng dự trù.'],
 ['IV.1.5','Quyết toán và tạm ứng mới','Trong 07 ngày làm việc từ khi hoàn thành công việc. Hoàn tất tạm ứng cũ; ngoại lệ công việc mới không trùng lặp hoặc TGĐ/CTQ quyết định.'],
 ['IV.1.7–1.8','Đối tượng tạm ứng','Không trực tiếp tạm ứng khi thử việc, có đơn xin nghỉ việc hoặc tạm ứng cũ quá hạn cùng công trình/hợp đồng. Phụ trách đơn vị chịu trách nhiệm tạm ứng thay theo quy định.'],
 ['IV.2.4','Phương thức thanh toán','Hóa đơn hàng hóa, dịch vụ từ 5 triệu đồng: không dùng tiền mặt. Trường hợp thanh toán thay cần ủy quyền CTQ.'],
 ['IV.2.4','Vận chuyển tiền mặt','Từ 100 triệu đồng ngoài trụ sở: ô tô công ty hoặc taxi.'],
 ['IV.3.2','Chênh lệch tạm ứng','Quyết toán dứt điểm khoản đã nhận, đã dùng và chênh lệch; tiền dư không nộp quỹ xử lý theo quy định.'],
 ['V.1, bước 0','Kế hoạch chi phí','Phụ trách đơn vị lập kế hoạch tuần kế tiếp thứ Sáu; TGĐ phê duyệt thứ Hai.'],
 ['V.1, bước 5–6','Lịch chi và thông báo','Chi tiền thứ Ba và thứ Năm theo lưu đồ; thông báo 09h sáng ngày kế tiếp.'],
 ['V.1, bước 8','Hoàn trả hồ sơ','Bổ sung hồ sơ gốc thuộc diện phải bổ sung vào ngày 20 tháng kế tiếp; đối chiếu và báo cáo hàng tháng.'],
 ['V.2, bước 2–5','Quyết toán','Kế toán kiểm tra 03–05 ngày, KTT duyệt 01 ngày, PTGĐ/CTQ duyệt 01 ngày, thu/chi 02–03 ngày làm việc.']
 ] as const,
 stages:['CBNV lập hồ sơ','Trưởng đơn vị xác nhận (trưởng đơn vị đề nghị thì cấp quản lý trực tiếp xác nhận)','Kế toán thanh toán kiểm tra','Kế toán trưởng duyệt hồ sơ, phương thức và ngân hàng','PTGĐ/CTQ duyệt chi hoặc duyệt thu chênh lệch quyết toán','Kế toán lập phiếu thu/chi hoặc UNC; thủ quỹ thực hiện nếu tiền mặt','Thông báo kết quả theo quy trình','Lưu hồ sơ, theo dõi bổ sung bản gốc'] as const,
 cases:[
 ['I.1.1.a','Trong nước','Thanh toán trước khi giao hàng','10–18','M02','01–03','Đề nghị NCC; xác nhận đặt hàng (báo giá/đơn đặt hàng/hợp đồng); căn cứ công việc; hồ sơ gốc bổ sung theo PL01.'],
 ['I.1.1.b','Trong nước','Thanh toán trước khi hoàn thành dịch vụ','19–28','M02','01–03','Đề nghị NCC; xác nhận đặt hàng; hồ sơ sau hoàn thành gồm hóa đơn, nghiệm thu, thanh lý theo PL01.'],
 ['I.1.2.a','Trong nước','Thanh toán sau khi giao hàng hóa','30–38','M02','01–03','Hóa đơn; xác nhận đặt hàng; biên bản bàn giao hàng hóa; căn cứ công việc; hồ sơ liên quan.'],
 ['I.1.2.b','Trong nước','Thanh toán sau khi hoàn thành dịch vụ','39–48','M02','01–03','Hóa đơn; xác nhận đặt hàng; nghiệm thu dịch vụ; căn cứ công việc; thanh lý và hồ sơ liên quan.'],
 ['I.2.1.a','Nước ngoài','Thanh toán trước khi giao hàng hóa','51–63','M02','03–05','Căn cứ công việc; đề nghị NCC; invoice; hợp đồng; vận đơn, hải quan, C/O, C/Q, packing list và chứng từ khác theo điều kiện.'],
 ['I.2.1.b','Nước ngoài','Thanh toán trước khi hoàn thành dịch vụ','64–72','M02','03–05','Đề nghị NCC; invoice; hợp đồng; nghiệm thu hoặc bàn giao file/mã nguồn/license, bảo hành theo điều kiện.'],
 ['I.2.2.a','Nước ngoài','Thanh toán sau khi giao hàng hóa','74–86','M02','03–05','Căn cứ công việc; đề nghị NCC; invoice; hợp đồng; vận đơn; tờ khai; C/O, C/Q, packing list, bảo hành và hồ sơ khác.'],
 ['I.2.2.b','Nước ngoài','Thanh toán sau khi hoàn thành dịch vụ','87–95','M02','03–05','Đề nghị NCC; invoice; hợp đồng; nghiệm thu/bàn giao phần mềm; căn cứ công việc; bảo hành và hồ sơ khác.'],
 ['I.3.1','Các khoản khác','Thanh toán tiền lương, phụ cấp theo lương','97–100','M02','03','Bảng lương, bảng chấm công; bảng kê thanh toán qua ngân hàng/tiền mặt theo PL01.'],
 ['I.3.2','Các khoản khác','Các khoản trích nộp theo lương','101–103','M02','03','Bảng tổng hợp và bảng tính chi tiết các khoản trích nộp.'],
 ['I.3.3','Các khoản khác','Thanh toán các khoản tiền thưởng lễ tết','104–106','M02','03','Quyết định/đề xuất đã duyệt; danh sách bảng kê.'],
 ['I.3.4','Các khoản khác','Thanh toán chi phí hành chính thường xuyên','107–108','M02','03','Hóa đơn điện, nước, internet hoặc khoản chi tương ứng.'],
 ['I.3.5','Các khoản khác','Thanh toán các khoản nhân công thuê ngoài','109–114','M02 + 07-LĐTL','03','Hợp đồng thuê khoán/thời vụ; đề nghị của tổ trưởng; bảng thanh toán thuê ngoài; CCCD; nghiệm thu/thanh lý.'],
 ['I.3.6','Các khoản khác','Thanh toán các khoản chi đào tạo','115–118','M02','03','Quyết định/đề xuất đã duyệt; báo giá học phí; hóa đơn.'],
 ['II.1','Tạm ứng','Tạm ứng công tác phí','120–122','M01 + M06','01–02','Bảng kê dự trù tạm ứng; căn cứ thực hiện công việc.'],
 ['II.2','Tạm ứng','Tạm ứng mua hàng','123–125','M01 + M05','Xem ô hợp nhất PL01','Bảng kê mua hàng; căn cứ thực hiện công việc.'],
 ['III.1','Quyết toán','Quyết toán tạm ứng phụ cấp công tác phí','127–131','M03 + M04','07–10','Quyết định cử đi công tác và giấy đi đường bắt buộc; bảng kê mua hàng theo PL01.'],
 ['III.2','Quyết toán','Hoàn trả chi phí CBNV được ủy quyền thanh toán thay hóa đơn từ 5 triệu đồng','132–138','M07','07–10','Ủy quyền CTQ; hóa đơn; căn cứ thực hiện công việc; biên nhận chuyển khoản CBNV → NCC; báo giá/hợp đồng và giao nhận theo PL01.'],
 ['III.3','Quyết toán','Quyết toán tạm ứng của nhân viên hành chính','139–140','M03','07–10','Hóa đơn theo số lượng và hình thức tại PL01.']
 ] as const
};
