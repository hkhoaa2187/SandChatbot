/**
 * faq_training.mjs — Official Sand Outfit FAQ, Column-E Overrides & Objection-Handling Knowledge Base
 * Compiled directly from the shop-approved 5-sheet training workbook:
 *  - FAQ khách hàng (bổ sung) (135 rows, with Column E "Muốn thay đổi" taking precedence)
 *  - Kịch bản tư vấn (10 stages)
 *  - Xử lý từ chối (10 objection scenarios)
 *  - Quy chuẩn tư vấn (12 standards)
 */
import { stripDiacriticsForSearch } from './core_engine.mjs';

export const POLITE_HANDOFF_MESSAGE =
  'Dạ Sand xin tiếp nhận thông tin trên của bạn và sẽ phản hồi ngay sau khi kiểm tra thông tin ạ. Cám ơn bạn!';

export const GREETING_TEMPLATE =
  'Chào bạn, Sand cung cấp dịch vụ BÁN & CHO THUÊ trang phục. Hiện Sand Outfit chỉ có chi nhánh tại TP.HCM nhưng shop nhận ship các tỉnh thành.\n' +
  'Website tham khảo mẫu và giá trang phục: www.sandoutfit.com\n' +
  'Địa chỉ 195/9-11 Nguyễn Văn Thương, Phường Thạnh Mỹ Tây (P.25 cũ), Q.Bình Thạnh, HCM (mở cửa 9h00 – 20h00 mỗi ngày)\n' +
  'Hotline: 093 490 7714 – 0934 148 906\n\n' +
  'Bạn cần thuê hay mua trang phục nào vậy ạ? Bạn gửi thông tin shop hỗ trợ tư vấn nhé!';

/**
 * Ordered rule table: most specific rules first (Column E overrides, special policies,
 * objection handling, then general policies & greetings).
 */
const FAQ_RULES = [
  // === 1. CỘT E ("MUỐN THAY ĐỔI") — ƯU TIÊN CAO NHẤT ===
  {
    id: 'branch_hanoi',
    test: (n) => /(?:chi\s+nhanh|o\s+ha\s+noi|ship.*ha\s+noi|ha\s+noi\s+khong|co.*ha\s+noi)/i.test(n) && /ha\s+noi/i.test(n),
    answer: 'Dạ Sand ở TP.HCM có cho thuê ship Hỏa Tốc Hà Nội ạ. Phí ship Hỏa Tốc 200k – 300k/1 lượt gửi tùy theo khối lượng kiện hàng và khu vực. Chiều gửi về bạn có thể gửi Nhanh cho Sand (không cần ship Hỏa Tốc), phí ship khách chịu 2 chiều ạ.'
  },
  {
    id: 'branch_danang',
    test: (n) => /(?:chi\s+nhanh|o\s+da\s+nang|ship.*da\s+nang|da\s+nang\s+khong|co.*da\s+nang)/i.test(n) && /da\s+nang/i.test(n),
    answer: 'Dạ Sand ở TP.HCM có cho thuê ship Hỏa Tốc Đà Nẵng ạ. Phí ship Hỏa Tốc 200k – 300k/1 lượt gửi tùy theo khối lượng kiện hàng và khu vực. Chiều gửi về bạn có thể gửi Nhanh cho Sand (không cần ship Hỏa Tốc), phí ship khách chịu 2 chiều ạ.'
  },
  {
    id: 'branch_cantho',
    test: (n) => /(?:chi\s+nhanh|o\s+can\s+tho|ship.*can\s+tho|can\s+tho\s+khong|co.*can\s+tho)/i.test(n) && /can\s+tho/i.test(n),
    answer: 'Dạ Cần Thơ Sand có ship nhà xe Phương Trang, bạn ra nhà xe lấy hàng ạ. Phí ship khách chịu 2 chiều. Bạn ra bưu cục nào nhận được ạ?'
  },
  {
    id: 'delivery_on_time',
    test: (n) => /(?:giao\s+dung\s+gio|ship\s+dung\s+gio|dung\s+gio\s+khong)/i.test(n),
    answer: 'Dạ khách chủ động liên hệ shop book ship vào đúng ngày khách nhận hàng để đảm bảo khách đang sẵn sàng có mặt ở địa điểm đó nhận hàng ạ.'
  },

  // === 2. GÓI THUÊ 24 GIỜ, HỦY ĐƠN / BẢO LƯU CỌC, ƯU ĐÃI FEEDBACK, CÚ PHÁP CK, QUÁ 5 TIẾNG ===
  {
    id: 'package_24h',
    test: (n) => /(?:goi\s+thue\s+24|thue\s+24\s*(?:h|gio)|24\s*(?:h|gio).*uu\s+dai|24\s*(?:h|gio).*quy\s+dinh)/i.test(n),
    answer: 'Dạ gói thuê 24 giờ giảm 20% so với giá thuê niêm yết trên website (không áp dụng đồng thời với chương trình khuyến mại khác). Thời gian 24 giờ tính từ thời điểm nhận trang phục và giờ nhận – trả được ghi rõ trên biên nhận. Trả trễ áp dụng phụ thu 50% trong 24 giờ tiếp theo ạ.'
  },
  {
    id: 'cancel_deposit_retention',
    test: (n) => /(?:huy\s+don|dat\s+roi.*huy|coc.*hoan|hoan\s+coc|hoan\s+lai\s+coc|khong\s+thue\s+nua)/i.test(n),
    answer: 'Dạ tiền đặt cọc sẽ không được hoàn khi khách hủy đơn ạ. Tuy nhiên Sand có chính sách hỗ trợ dời ngày thuê, thay đổi trang phục đã chốt và bảo lưu đơn thuê trong vòng 3 tháng kể từ ngày khách hủy đơn ạ.'
  },
  {
    id: 'feedback_discount_10',
    test: (n) => /(?:feedback|thue\s+roi.*uu\s+dai|khach\s+cu.*giam|lan\s+sau.*uu\s+dai|gui\s+anh\s+feedback)/i.test(n),
    answer: 'Dạ cảm ơn bạn đã đồng hành cùng Sand Outfit ạ! Hiện shop có ưu đãi giảm 10% đơn thuê tiếp theo khi khách hàng gửi ảnh/video feedback đợt thuê trước qua Zalo 0934907714 và đánh giá Google giúp shop nhé ạ!'
  },
  {
    id: 'new_customer_promo',
    test: (n) => /(?:khach\s+(?:hang\s+)?moi|thue\s+lan\s+dau|khuyen\s+mai|uu\s+dai\s+gi)/i.test(n),
    answer: 'Dạ theo chương trình ưu đãi cho khách thuê lần đầu của Sand: giảm 10% cho đơn thuê lần đầu có tổng bill trên 1 triệu đồng (khi đánh giá Google theo quy định chương trình); giảm 5% cho đơn thuê lần đầu có tổng bill dưới 1 triệu đồng (khi đánh giá Google 1 tài khoản) ạ. Bạn cho shop biết mẫu trang phục, số lượng và mình đã từng thuê tại Sand chưa để nhân viên kiểm tra điều kiện áp dụng hiện hành nhé!'
  },
  {
    id: 'transfer_syntax',
    test: (n) => /(?:cu\s+phap|noi\s+dung\s+chuyen\s+khoan|chuyen\s+khoan\s+ghi\s+gi)/i.test(n),
    answer: 'Dạ cú pháp chuyển khoản là: dat coc/ thanh toan + mã đơn. Sand sẽ gửi mã QR/thông tin thanh toán để bạn thực hiện ạ.'
  },
  {
    id: 'deposit_5h_window',
    test: (n) => /(?:chuyen\s+khoan.*sau|coc\s+sau|cho\s+duyet|5\s*tieng|giu\s+don.*bao\s+lau)/i.test(n),
    answer: 'Dạ nếu sau 5 tiếng bạn chưa chuyển khoản đặt cọc, vui lòng báo lại Sand để shop xác nhận lại số lượng trang phục còn tại thời điểm đó ạ.'
  },
  {
    id: 'refund_deposit_when',
    test: (n) => /(?:khi\s+nao.*hoan\s+the\s+chan|hoan\s+the\s+chan|chua\s+hoan\s+the\s+chan)/i.test(n),
    answer: 'Dạ bạn cho Sand xin hình biên nhận để Sand check và hỗ trợ hoàn thế chân (trong vòng 24h sau khi nhận đủ trang phục) cho bạn ạ.'
  },
  {
    id: 'book_ship_request',
    test: (n) => /(?:book\s+ship\s+giup|dat\s+ship\s+giup|nhan\s+book\s+ship.*tin\s+nhan)/i.test(n),
    answer: 'Dạ Sand chỉ nhận book ship khi khách gọi điện xác nhận qua hotline 093 490 7714 vào đúng ngày nhận hàng ạ. Bạn cho Sand xin thêm thông tin địa chỉ + Tên + SĐT người nhận hàng để nhân viên hỗ trợ book ship giúp mình nha!'
  },
  {
    id: 'return_label_info',
    test: (n) => /(?:gui\s+tra.*ghi\s+(?:thong\s+tin\s+)?gi|tra\s+do\s+bang\s+cach\s+nao|cach\s+gui\s+tra)/i.test(n),
    answer: 'Dạ bạn có thể trả trực tiếp tại shop hoặc gửi trả qua đơn vị vận chuyển. Khi gửi trả vui lòng ghi Tên + Số điện thoại + Ngày thuê trên bao đồ trả và gửi về: Sand — 195/9 Nguyễn Văn Thương, P.25, Q. Bình Thạnh, TP.HCM (người nhận Sand, SĐT 0934148906), phí ship trả khách thanh toán ạ.'
  },
  {
    id: 'someone_else_pickup',
    test: (n) => /(?:nho\s+nguoi\s+khac\s+nhan|nguoi\s+khac\s+lay\s+ho|lay\s+dum)/i.test(n),
    answer: 'Dạ được ạ. Bạn vui lòng báo trước tên và số điện thoại người nhận để shop đối chiếu thông tin bàn giao nhé!'
  },
  {
    id: 'outside_hours',
    test: (n) => /(?:ngoai\s+gio|sau\s+20h|truoc\s+9h|nhan.*tra\s+ngoai\s+gio)/i.test(n),
    answer: 'Dạ giờ hoạt động tiêu chuẩn của shop là 9h00 – 20h00 mỗi ngày. Nếu bạn cần nhận/trả khung giờ khác, vui lòng báo trước để shop kiểm tra khả năng hỗ trợ ạ!'
  },
  {
    id: 'tailoring_timeline',
    test: (n) => /(?:xuong.*may\s+kip|may.*bao\s+lau|thoi\s+gian\s+may|(?:dat|nhan)\s+may\s+theo\s+yeu\s+cau|thiet\s+ke\s+mau\s+rieng|san\s+xuat\s+so\s+luong\s+lon)/i.test(n),
    answer: 'Dạ Sand Outfit có nhận phát triển mẫu và may theo yêu cầu (từ 10 bộ trở lên), thời gian may dự kiến khoảng 7 – 15 ngày tùy mẫu mã, đặt cọc trước 50% tổng giá trị đơn. Bạn gửi hình tham khảo, số lượng, chất liệu, deadline và số Zalo liên hệ để bộ phận sản xuất tư vấn nhé!'
  },
  {
    id: 'peak_season_urgent',
    test: (n) => /(?:cao\s+diem|phan\s+hoi\s+cham|rep\s+cham|chua\s+(?:thay\s+)?(?:tra\s+loi|rep)|khong\s+(?:thay\s+)?(?:tra\s+loi|rep)|hoi\s+hoai|nhan\s+hoai|nhan\s+nhieu\s+lan|doi\s+lau|cho\s+lau|can\s+gap|don\s+gap|ho\s+tro\s+gap)/i.test(n),
    answer: 'Dạ hiện tại trong đợt cao điểm lượng tin nhắn và khách quá tải nên Sand phản hồi chậm mong bạn thông cảm ạ. Nếu cần hỗ trợ gấp bạn gọi hotline 0934907714 hoặc 0708265807 hoặc đến shop trực tiếp trong khung giờ 9h – 20h để được hỗ trợ ngay nhé ạ!'
  },
  {
    id: 'zalo_personal_handoff',
    test: (n) => /(?:zalo\s+ca\s+nhan|tu\s+van.*qua\s+zalo|nhan\s+vien.*zalo)/i.test(n),
    answer: 'Dạ bạn cho shop xin số điện thoại Zalo cá nhân để Sand chuyển nhân viên phụ trách tư vấn và hỗ trợ tiếp nhé!'
  },
  {
    id: 'same_as_photo',
    test: (n) => /(?:giong\s+hinh|co\s+giong\s+anh|hinh\s+tren\s+web.*thuc\s+te)/i.test(n),
    answer: 'Dạ tất cả ảnh sản phẩm trên website là ảnh chụp thực tế ạ. Tuy nhiên, một số khác biệt nhỏ về ánh sáng hoặc cách phối có thể xuất hiện giữa ảnh và thực tế. Tất cả trang phục đều có trưng bày sẵn tại cửa hàng, bạn có thể ghé shop xem mẫu trực tiếp nhé!'
  },
  {
    id: 'product_video',
    test: (n) => /(?:co\s+video|xem\s+video|clip\s+san\s+pham)/i.test(n),
    answer: 'Dạ nếu mẫu có video, shop sẽ gửi bạn xem thêm để dễ hình dung chất liệu và phom dáng ạ. Bạn chọn mẫu trang phục nào vậy ạ?'
  },
  {
    id: 'rent_accessories_only',
    test: (n) => /(?:thue\s+rieng\s+phu\s+kien|thue\s+le\s+phu\s+kien|chi\s+thue\s+phu\s+kien)/i.test(n),
    answer: 'Dạ tùy loại phụ kiện và tình trạng sẵn có, shop sẽ kiểm tra và báo bạn phương án thuê riêng nhé!'
  },
  {
    id: 'price_on_web_updated',
    test: (n) => /(?:gia\s+tren\s+web.*cap\s+nhat|gia\s+web.*chinh\s+xac|gia\s+web.*dung\s+khong)/i.test(n),
    answer: 'Dạ bạn gửi shop đường link hoặc ảnh mẫu nhé. Nhân viên sẽ kiểm tra lại giá và tình trạng hiện tại trước khi xác nhận để đảm bảo thông tin chính xác ạ.'
  },
  {
    id: 'book_advance',
    test: (n) => /(?:dat\s+truoc\s+(?:1|mot|\d+)\s+thang|dat\s+lich\s+truoc|dat\s+truoc\s+lau)/i.test(n),
    answer: 'Dạ được ạ, bạn gửi mẫu, số lượng và ngày cần sử dụng để shop kiểm tra lịch. Đơn sẽ được xác nhận theo quy trình đặt thuê (cọc 50%) của shop ạ.'
  },
  {
    id: 'change_rental_date',
    test: (n) => /(?:doi\s+ngay\s+thue|doi\s+lich\s+thue|chuyen\s+ngay\s+thue)/i.test(n),
    answer: 'Dạ bạn báo shop sớm ngày muốn thay đổi nhé. Shop sẽ kiểm tra lịch trống và điều kiện thay đổi của đơn đã xác nhận để phản hồi chính xác ạ.'
  },
  {
    id: 'change_item_after_booking',
    test: (n) => /(?:doi\s+mau\s+sau\s+khi\s+dat|da\s+dat.*doi\s+mau|doi\s+trang\s+phuc\s+da\s+chot)/i.test(n),
    answer: 'Dạ shop sẽ kiểm tra tình trạng mẫu thay thế và tình trạng xử lý đơn hiện tại. Bạn gửi mã đơn và mẫu muốn đổi để nhân viên hỗ trợ theo chính sách nhé!'
  },
  {
    id: 'how_to_know_confirmed',
    test: (n) => /(?:lam\s+sao\s+biet.*da\s+duoc\s+giu|xac\s+nhan\s+giu\s+don|biet\s+don\s+da\s+giu)/i.test(n),
    answer: 'Dạ khi đơn hoàn tất bước xác nhận và đặt cọc theo hướng dẫn, shop sẽ gửi lại thông tin xác nhận đơn cho bạn. Bạn vui lòng lưu tin nhắn xác nhận nhé!'
  },
  {
    id: 'order_by_list',
    test: (n) => /(?:dat\s+theo\s+danh\s+sach|gui\s+danh\s+sach|nhieu\s+mau\s+theo\s+list)/i.test(n),
    answer: 'Dạ có ạ. Bạn gửi danh sách mẫu, size, số lượng và ngày sử dụng; shop sẽ hỗ trợ rà soát và xác nhận từng hạng mục ạ.'
  },
  {
    id: 'confirm_qty_later',
    test: (n) => /(?:bao\s+so\s+luong.*sau|chua\s+chot\s+so\s+luong|so\s+luong\s+du\s+kien)/i.test(n),
    answer: 'Dạ bạn có thể gửi số lượng dự kiến trước để shop kiểm tra khả năng đáp ứng. Khi chốt đơn, hai bên cần xác nhận số lượng cuối cùng và tình trạng từng mẫu nhé!'
  },
  {
    id: 'inspect_on_pickup',
    test: (n) => /(?:kiem\s+tra\s+do\s+khi\s+nhan|check\s+do\s+khi\s+nhan)/i.test(n),
    answer: 'Dạ có ạ. Khi nhận trang phục, bạn vui lòng kiểm tra số lượng, mẫu mã và tình trạng sản phẩm cùng nhân viên/đối chiếu thông tin bàn giao nhé!'
  },
  {
    id: 'early_pickup',
    test: (n) => /(?:nhan\s+truoc\s+ngay\s+su\s+dung|lay\s+do\s+truoc\s+ngay|lay\s+som\s+truoc)/i.test(n),
    answer: 'Dạ được nếu lịch thuê và tình trạng trang phục cho phép ạ. Bạn cho shop biết ngày muốn nhận và ngày sử dụng để kiểm tra thời gian thuê phù hợp nhé!'
  },
  {
    id: 'school_event_order',
    test: (n) => /(?:nhan\s+don\s+truong\s+hoc|don\s+truong\s+hoc|van\s+nghe\s+truong|cong\s+ty.*truong\s+hoc)/i.test(n),
    answer: 'Dạ có ạ! Sand Outfit nhận tư vấn trang phục cho trường học, công ty, văn nghệ, lễ hội, hội diễn và hoạt động ngoại khóa (có đầy đủ hợp đồng/báo giá/hóa đơn VAT). Bạn gửi chủ đề, số lượng và ngày diễn để shop lên phương án nhé!'
  },
  {
    id: 'full_event_package',
    test: (n) => /(?:tron\s+goi\s+trang\s+phuc|cung\s+cap\s+tron\s+goi|su\s+kien\s+tron\s+goi)/i.test(n),
    answer: 'Dạ shop có thể tư vấn trang phục trọn gói theo chủ đề và số lượng ạ. Bạn gửi kịch bản/chủ đề, số người tham gia và ngân sách để shop đề xuất phương án nhé!'
  },
  {
    id: 'dont_know_what_to_choose',
    test: (n) => /(?:chua\s+biet\s+chon\s+mau|khong\s+biet\s+chon\s+gi|tu\s+van\s+tu\s+dau)/i.test(n),
    answer: 'Dạ không sao ạ, shop hỗ trợ mình từ đầu nhé! Bạn cho shop biết chủ đề, số lượng người, độ tuổi và ngân sách dự kiến; shop sẽ gợi ý vài phương án dễ lựa chọn ạ.'
  },
  {
    id: 'group_styling_advice',
    test: (n) => /(?:phoi\s+do\s+theo\s+nhom|tu\s+van\s+phoi\s+nhom)/i.test(n),
    answer: 'Dạ được ạ! Bạn gửi số lượng, độ tuổi, chủ đề và màu sắc mong muốn. Shop sẽ gợi ý cách phối để tổng thể nhóm hài hòa và phù hợp sân khấu nhé!'
  },
  {
    id: 'service_complaint',
    test: (n) => /(?:phan\s+anh\s+dich\s+vu|gop\s+y\s+dich\s+vu|khieu\s+nai\s+dich\s+vu)/i.test(n),
    answer: 'Dạ Sand Outfit xin ghi nhận góp ý của bạn ạ. Bạn cho shop xin mã đơn, nội dung sự việc và cách liên hệ thuận tiện để quản lý kiểm tra và phản hồi sớm nhất nhé!'
  },
  {
    id: 'fabric_care_advice',
    test: (n) => /(?:tu\s+van\s+chat\s+lieu|cach\s+bao\s+quan)/i.test(n),
    answer: 'Dạ có ạ. Bạn gửi mẫu đang quan tâm, shop sẽ tư vấn đặc điểm chất liệu và lưu ý khi mặc, sử dụng, bảo quản để hạn chế hư hỏng nhé!'
  },
  {
    id: 'group_size_shortage',
    test: (n) => /(?:kho\s+khong\s+du\s+(?:dung\s+)?size|khong\s+du\s+size\s+nhom|thieu\s+size)/i.test(n),
    answer: 'Dạ Sand sẽ cố gắng tối ưu size theo thông tin khách cung cấp ạ. Nếu không đủ đúng size yêu cầu, shop có thể cân đối nhích lên 1 size và nhân viên phụ trách sẽ liên hệ trực tiếp để bạn xác nhận trước khi thay đổi nhé!'
  },
  {
    id: 'ask_have_this_sample',
    test: (n) => /^(?:shop\s+)?co\s+mau\s+nay\s+(?:khong|ko)\??$/i.test(n),
    answer: 'Dạ bạn gửi shop hình ảnh hoặc đường link mẫu cần tìm nhé. Shop sẽ kiểm tra mẫu tương tự hoặc gợi ý lựa chọn phù hợp ạ.'
  },
  {
    id: 'ask_other_colors',
    test: (n) => /^(?:shop\s+)?co\s+mau\s+khac\s+(?:khong|ko)\??$/i.test(n),
    answer: 'Dạ shop kiểm tra các màu và tình trạng còn sẵn giúp mình nhé. Bạn đang ưu tiên màu nào ạ?'
  },
  {
    id: 'ask_enough_sizes',
    test: (n) => /^(?:shop\s+)?co\s+du\s+size\s+(?:khong|ko)\??$/i.test(n),
    answer: 'Dạ shop sẽ kiểm tra size theo mẫu. Bạn cho shop xin chiều cao, cân nặng và số đo cần thiết để tư vấn chính xác hơn nhé!'
  },
  {
    id: 'ask_real_photo_general',
    test: (n) => /^(?:shop\s+)?co\s+(?:hinh|anh)\s+that\s+(?:khong|ko)\??$/i.test(n),
    answer: 'Dạ shop sẽ gửi hình ảnh thực tế của mẫu hiện có để bạn tham khảo. Bạn cho shop xin tên mẫu hoặc ảnh sản phẩm đang quan tâm nhé!'
  },
  {
    id: 'ask_included_accessories_general',
    test: (n) => /(?:co\s+phu\s+kien\s+di\s+kem\s+khong|gia\s+da\s+gom\s+phu\s+kien\s+chua)/i.test(n),
    answer: 'Dạ phụ kiện đi kèm tùy từng bộ trang phục ạ. Bạn gửi shop mẫu đang quan tâm để shop liệt kê rõ thành phần bộ sản phẩm và khoản phí (nếu có) trước khi xác nhận đơn nhé!'
  },
  {
    id: 'ask_similar_sample_general',
    test: (n) => /^(?:shop\s+)?co\s+mau\s+tuong\s+tu\s+(?:khong|ko)\??$/i.test(n),
    answer: 'Dạ có thể shop sẽ có mẫu cùng phong cách hoặc gần giống ạ. Bạn gửi hình tham khảo và cho shop biết điểm muốn giữ lại như màu sắc, kiểu dáng hoặc chủ đề để shop tư vấn mẫu phù hợp nhé!'
  },
  {
    id: 'ask_item_price_general',
    test: (n) => /^(?:bo|mau|set)\s+nay\s+gia\s+(?:thue\s+)?(?:bao\s+nhieu|sao)\??$/i.test(n),
    answer: 'Dạ bạn gửi shop hình ảnh hoặc tên/link mẫu đang quan tâm nhé, giá thuê áp dụng cho 1 đợt 3 ngày. Bạn cho shop biết thêm ngày dự kiến nhận đồ để shop kiểm tra lịch và báo tổng chi phí nhé!'
  },
  {
    id: 'bulk_order_discount',
    test: (n) => /(?:thue\s+so\s+luong\s+lon.*uu\s+dai|so\s+luong\s+lon\s+co\s+(?:uu\s+dai|giam))/i.test(n),
    answer: 'Dạ Sand Outfit có tiếp nhận đơn số lượng lớn cho trường học, công ty và sự kiện ạ. Bạn gửi số lượng, ngày dùng và chủ đề chương trình để shop kiểm tra chính sách giá nhé!'
  },
  {
    id: 'multi_day_pricing',
    test: (n) => /(?:thue\s+nhieu\s+ngay\s+tinh\s+the\s+nao|thue\s+dai\s+ngay|thue\s+lau\s+hon\s+3\s+ngay)/i.test(n),
    answer: 'Dạ gói thuê tiêu chuẩn là 3 ngày; thời gian thuê dài hơn sẽ áp dụng phụ thu 30%/ngày trên giá thuê cho mỗi ngày thêm (tùy mẫu và lịch thuê). Bạn cần giữ trang phục trong bao lâu ạ?'
  },
  {
    id: 'extra_fees_general',
    test: (n) => /(?:co\s+phi\s+phat\s+sinh\s+khong|phi\s+phat\s+sinh)/i.test(n),
    answer: 'Dạ shop sẽ thông tin trước các khoản liên quan như phí giao nhận, phụ thu trả trễ (30%/ngày) hoặc chi phí xử lý hư hỏng/mất mát nếu phát sinh theo thỏa thuận. Shop sẽ xác nhận rõ trước khi chốt đơn ạ.'
  },
  {
    id: 'provincial_shipping_general',
    test: (n) => /(?:co\s+gui\s+tinh\s+khong|quy\s+dinh\s+thue\s+ngoai\s+thanh|thue\s+ngoai\s+thanh)/i.test(n),
    answer: 'Dạ Sand có nhận gửi tỉnh/ngoại thành ạ: khách cọc 50% tổng đơn; khoảng 5 ngày trước ngày nhận thanh toán đủ tiền thuê + tiền thế chân theo giá trị mua. Chiều giao dùng ship hỏa tốc/nhà xe, chiều trả dùng ship nhanh (khách chịu phí ship 2 chiều). Sand hoàn thế chân sau khi nhận đủ trang phục ạ. Bạn gửi địa chỉ tỉnh/thành và ngày dùng để shop tư vấn nhé!'
  },
  {
    id: 'tailoring_cannot_fulfill',
    test: (n) => /(?:xuong\s+khong\s+(?:the\s+)?dap\s+ung|may\s+khong\s+kip)/i.test(n),
    answer: 'Dạ nếu thời gian quá gấp hoặc nguyên phụ liệu không có sẵn khiến xưởng không thể đáp ứng, Sand sẽ thông báo sớm và mong bạn thông cảm. Shop sẵn sàng hỗ trợ tìm phương án trang phục sẵn phù hợp khác nếu có thể ạ!'
  },

  // === 3. BỘ 10 XỬ LÝ TỪ CHỐI (OBJECTION HANDLING) ===
  {
    id: 'obj_price_high',
    test: (n) => /(?:gia\s+(?:shop\s+)?(?:hoi\s+)?cao|mac\s+qua|dat\s+qua|hoi\s+mac|hoi\s+dat)/i.test(n),
    answer: 'Dạ shop hiểu mình muốn tối ưu chi phí ạ. Mức giá phụ thuộc mẫu, chất liệu và phụ kiện đi kèm. Bạn cho shop xin ngân sách dự kiến, shop sẽ tìm mẫu phù hợp hơn hoặc gợi ý cách phối tiết kiệm nhé!'
  },
  {
    id: 'obj_competitor_cheaper',
    test: (n) => /(?:shop\s+khac.*re\s+hon|ben\s+khac.*re\s+hon|cho\s+khac.*re\s+hon)/i.test(n),
    answer: 'Dạ cảm ơn bạn đã chia sẻ ạ. Mình nên so sánh thêm chất lượng/tình trạng trang phục, phụ kiện đi kèm, thời gian thuê 3 ngày và dịch vụ đi kèm. Shop sẵn sàng kiểm tra phương án phù hợp ngân sách cho mình nhé!'
  },
  {
    id: 'obj_ask_discount',
    test: (n) => /(?:xin\s+giam\s+gia|giam\s+gia\s+(?:them\s+)?(?:duoc\s+)?khong|thuong\s+luong\s+gia|bot\s+duoc\s+khong|thue\s+nhieu.*giam)/i.test(n),
    answer: 'Dạ shop ghi nhận mong muốn của mình ạ. Bạn cho shop xin số lượng, danh sách mẫu và ngày sử dụng, shop sẽ kiểm tra chính sách hỗ trợ/ưu đãi có thể áp dụng nhé!'
  },
  {
    id: 'obj_hesitating',
    test: (n) => /(?:suy\s+nghi\s+them|phan\s+van|de\s+minh\s+xem\s+them|de\s+minh\s+hoi\s+lai|chua\s+chot)/i.test(n),
    answer: 'Dạ bạn cứ thoải mái tham khảo thêm nhé! Nếu cần xem thêm hình thật, kiểm tra size hoặc so sánh các mẫu để dễ quyết định hơn, bạn nhắn shop bất cứ lúc nào trong giờ làm việc (9h00 – 20h00) ạ.'
  },
  {
    id: 'obj_hold_no_deposit',
    test: (n) => /(?:giu\s+do.*chua\s+coc|giu\s+hang.*khong\s+coc|giu\s+truoc.*chua\s+coc|khoi\s+coc)/i.test(n),
    answer: 'Dạ shop có thể kiểm tra tình trạng và hướng dẫn quy trình giữ mẫu ạ. Tuy nhiên việc giữ đơn chỉ được xác nhận khi hoàn tất đặt cọc 50% theo quy định của shop nhé!'
  },
  {
    id: 'obj_late_delivery',
    test: (n) => /(?:giao\s+tre|ship\s+tre|giao\s+cham|chua\s+thay\s+giao)/i.test(n),
    answer: 'Dạ Sand Outfit xin lỗi vì sự bất tiện này ạ. Bạn cho shop xin mã đơn và thời gian nhận dự kiến để shop kiểm tra ngay với bộ phận giao nhận và cập nhật hướng xử lý sớm nhất ạ.'
  },
  {
    id: 'obj_defect_wrong_item',
    test: (n) => /(?:khong\s+dung\s+mau|giao\s+nham|giao\s+sai|bi\s+loi|co\s+vet\s+ban|loi\s+san\s+pham)/i.test(n),
    answer: 'Dạ shop rất tiếc về sự bất tiện này ạ. Bạn vui lòng gửi mã đơn kèm hình ảnh/video tình trạng trang phục ngay (tốt nhất trước khi sử dụng) để shop đối chiếu biên bản bàn giao và hỗ trợ xử lý nhanh nhất ạ.'
  },
  {
    id: 'obj_demand_refund',
    test: (n) => /(?:doi\s+hoan\s+tien|hoan\s+tien\s+ngay|tra\s+lai\s+tien)/i.test(n),
    answer: 'Dạ shop ghi nhận yêu cầu của mình ạ. Shop cần kiểm tra thông tin đơn, tình trạng giao nhận và điều kiện đã xác nhận để quản lý phản hồi phương án xử lý chính xác nhất ạ.'
  },

  // === 4. CHÍNH SÁCH & THÔNG TIN CHUẨN (GIỮ TƯƠNG THÍCH 100% TEST #35 & #53) ===
  {
    id: 'thank_you',
    test: (n) => /^(?:cam\s+on|thank|thanks|tks|da\s+cam\s+on|cam\s+on\s+shop)/i.test(n),
    answer: 'Dạ không có chi ạ, Sand Outfit cảm ơn bạn nhiều! Chúc bạn có buổi biểu diễn/sự kiện thật thành công, cần tư vấn thêm mẫu đồ hay check lịch thuê bạn cứ nhắn shop nha!'
  },
  {
    id: 'vat_invoice_contract',
    test: (n) => /vat|hoa\s+don|hop\s+dong|bao\s+gia.*trinh\s+duyet|chung\s+tu/i.test(n),
    answer: 'Dạ shop có hỗ trợ xuất hóa đơn điện tử (VAT 5%) và đầy đủ chứng từ (Hợp đồng / Báo giá / Biên bản bàn giao & nghiệm thu) ạ. Để xuất hóa đơn VAT, bạn cho shop xin mã số thuế công ty và email nhận hóa đơn — sau khi hoàn tất đơn, bạn liên hệ Zalo kế toán 0935131510 để được hỗ trợ thủ tục hóa đơn nhanh nhất nhé!'
  },
  {
    id: 'hotline',
    test: (n) => /hotline|so\s+dien\s+thoai|sdt|lien\s+he|goi\s+dien/i.test(n),
    answer: 'Dạ hotline/Zalo của Sand Outfit là 093 490 7714 – 0934 148 906 ạ, shop ở 195/9-11 Nguyễn Văn Thương, Phường Thạnh Mỹ Tây (P.25 cũ), Q. Bình Thạnh, TP.HCM (mở cửa 9h00 – 20h00 mỗi ngày) nha bạn!'
  },
  {
    id: 'open_hours',
    test: (n) => /gio\s+mo|may\s+gio|mo\s+cua|dong\s+cua/i.test(n),
    answer: 'Dạ bên em mở cửa từ 9h00 đến 20h00 hàng ngày (Thứ 2 đến Chủ Nhật, không nghỉ trưa) tại 195/9-11 Nguyễn Văn Thương, Phường Thạnh Mỹ Tây (P.25 cũ), Q. Bình Thạnh, TP.HCM nha bạn!'
  },
  {
    id: 'address_or_branch',
    test: (n) => /dia\s+chi|o\s+dau|cho\s+nao|duong\s+nao|chi\s+nhanh|khu\s+vuc\s+nao/i.test(n),
    answer: 'Chào bạn, hiện Sand Outfit chỉ có chi nhánh tại TP.HCM nhưng shop nhận ship các tỉnh thành ạ.\nĐịa chỉ: 195/9 Nguyễn Văn Thương (hoặc 195/11), Phường Thạnh Mỹ Tây (P.25 cũ), Q. Bình Thạnh, TP.HCM (mở cửa 9h00 – 20h00 mỗi ngày)\nWebsite: www.sandoutfit.com | Hotline: 093 490 7714 – 0934 148 906'
  },
  {
    id: 'shop_categories_overview',
    test: (n) => /(?:chuyen\s+(?:nhung\s+)?loai\s+trang\s+phuc|co\s+nhung\s+loai\s+do\s+nao|ban\s+hay\s+cho\s+thue|co\s+cho\s+thue\s+trang\s+phuc\s+khong)/i.test(n),
    answer: 'Dạ Sand Outfit cung cấp dịch vụ BÁN & CHO THUÊ nhiều dòng trang phục như áo dài, Việt phục, trang phục 54 dân tộc, trang phục các nước, nhảy múa biểu diễn sự kiện, múa cổ trang, hóa trang cosplay, mascot và phụ kiện/đạo cụ theo chủ đề (website www.sandoutfit.com). Bạn gửi shop chủ đề hoặc hình mẫu để được gợi ý nhanh nhé!'
  },
  {
    id: 'damage_or_stain',
    test: (n) => /lam\s+rach|rach\s+do|dinh\s+ban|hu\s+hong|den\s+bu|mat\s+phu\s+kien|mat\s+do/i.test(n),
    answer: 'Dạ vết bẩn thông thường bên em miễn phí giặt ủi ạ (khách không cần tự giặt/tẩy hay sửa đồ). Trường hợp hư hỏng nặng hoặc mất đồ/phụ kiện, shop sẽ đối chiếu biên bản bàn giao để báo hướng xử lý hợp lý theo thỏa thuận thuê ạ.'
  },
  {
    id: 'late_fee',
    test: (n) => /phu\s+thu|tre\s*\d*\s*ngay|qua\s*han|tra\s+tre/i.test(n),
    answer: 'Dạ thời gian thuê tiêu chuẩn là 3 ngày (Ngày lấy – Ngày diễn – Ngày trả, trong khung 9h00 – 20h00), trả trễ áp dụng phụ thu 30%/ngày trên giá thuê ạ.'
  },
  {
    id: 'rent_1_day',
    test: (n) => /thue\s*1\s*ngay|1\s*ngay.*re\s*hon/i.test(n),
    answer: 'Dạ giá thuê tiêu chuẩn bên em tính cho gói 3 ngày (Ngày lấy – Ngày diễn – Ngày trả, tính theo ngày lấy không tính theo giờ). Ngoài ra shop có gói thuê 24 giờ giảm 20% so với giá niêm yết (tính tròn 24h từ lúc nhận đồ, không áp dụng kèm khuyến mãi khác) nha bạn!'
  },
  {
    id: 'size_chart_or_exchange',
    test: (n) => /bang\s+size|doi\s*size|khong\s+vua\s+size|giat\s*ui|tu\s*giat|thu\s+do\s+truoc|giat\s+sach/i.test(n),
    answer: 'Dạ mỗi mẫu có form khác nhau nên shop tư vấn size theo chiều cao – cân nặng (ước lượng chuẩn 80–90%), hỗ trợ thử đồ & đổi size trực tiếp tại shop miễn phí (nếu ship đổi size thì khách chịu phí ship). Đồ luôn được shop vệ sinh giặt ủi sạch theo quy trình nên khách không cần tự giặt ạ!'
  },
  {
    id: 'shipping_inner_city',
    test: (n) => /co\s+(?:ho\s+tro\s+|nhan\s+)?(?:book\s+|dat\s+)?ship|giao\s+qua|giao\s+hang|phi\s+ship|ship\s+(?:qua\s+)?(?:quan|noi\s+thanh|hcm|sai\s+gon)|grab|ahamove|xanh\s+sm|noi\s+thanh|binh\s+thanh|tan\s+binh|thu\s+duc|go\s+vap|phu\s+nhuan|tan\s+phu|binh\s+tan/i.test(n),
    answer: 'Dạ nội thành TP.HCM shop có hỗ trợ book ship hỏa tốc Grab / Ahamove / Xanh SM ạ: khách chuyển khoản đủ 100% tiền thuê + tiền thế chân rồi shop book ship (phí ship khách chịu cả 2 chiều đi và về). Tiền thế chân sẽ được hoàn trong 24h sau khi shop nhận đủ trang phục ạ!'
  },
  {
    id: 'contract_deposit_process',
    test: (n) => /quy\s+trinh|muon\s+thue\s+do|dat\s+coc|the\s+chan|cccd|giay\s+to|bao\s+nhieu\s+ngay|theo\s+ngay\s+hay\s+theo\s+dot|3\s*ngay|khi\s+nao\s+thanh\s+toan/i.test(n),
    answer: 'Dạ giá thuê tiêu chuẩn tính theo 1 đợt tối đa 3 ngày (Ngày lấy – Ngày diễn – Ngày trả, trong khung 9h00 – 20h00, tính theo ngày lấy không tính theo giờ). Đặt trước cọc 50% tổng đơn giữ đồ; ngày lấy thanh toán 50% còn lại kèm thế chân (tiền mặt/CK hoặc CCCD gắn chip/GPLX/cà vẹt xe bản cứng tùy đơn), hoàn thế chân trong 24h sau khi trả đủ đồ ạ!'
  },
  {
    id: 'greeting_vague',
    test: (n) => /^(?:shop\s*oi|alo+|chao\s*shop|chao\s*ban|hi+|hello+|hey+|\.+|\?+|sticker|\[sticker\]|shop\s+cho\s+(?:minh|em)\s+hoi|cho\s+(?:minh|em)\s+hoi)$/i.test(n),
    answer: GREETING_TEMPLATE
  }
];

/**
 * Matches a customer query against the shop's approved FAQ & objection-handling rules.
 * Returns { id, answer } or null if no specific rule matched.
 */
export function matchTrainedFaq(rawText = '') {
  const clean = String(rawText || '').trim();
  if (!clean) return null;
  const norm = stripDiacriticsForSearch(clean).replace(/\s+/g, ' ').trim();
  for (const rule of FAQ_RULES) {
    if (rule.test(norm, clean)) {
      return { id: rule.id, answer: rule.answer };
    }
  }
  return null;
}
