/**
 * faq_training.mjs — Official Sand Outfit FAQ, Column-E Overrides & Objection-Handling Knowledge Base
 * Compiled directly from the shop-approved 5-sheet training workbook:
 *  - FAQ khách hàng (bổ sung) (135 rows, with Column E "Muốn thay đổi" taking precedence)
 *  - Kịch bản tư vấn (10 stages)
 *  - Xử lý từ chối (10 objection scenarios)
 *  - Quy chuẩn tư vấn (12 standards)
 */
import { stripDiacriticsForSearch } from './core_engine.mjs';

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
    answer: 'Dạ hiện shop có chương trình ưu đãi dành cho khách hàng mới theo điều kiện áp dụng ạ. Bạn cho shop biết mẫu trang phục, số lượng cần thuê và mình đã từng thuê tại Sand Outfit chưa để shop kiểm tra ưu đãi phù hợp nhé!'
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
    test: (n) => /(?:xuong.*may\s+kip|may.*bao\s+lau|thoi\s+gian\s+may|dat\s+may\s+theo\s+yeu\s+cau|thiet\s+ke\s+mau\s+rieng|san\s+xuat\s+so\s+luong\s+lon)/i.test(n),
    answer: 'Dạ Sand Outfit có nhận phát triển mẫu và may theo yêu cầu (từ 10 bộ trở lên), thời gian may dự kiến khoảng 7 – 15 ngày tùy mẫu mã, đặt cọc trước 50% tổng giá trị đơn. Bạn gửi hình tham khảo, số lượng, chất liệu, deadline và số Zalo liên hệ để bộ phận sản xuất tư vấn nhé!'
  },
  {
    id: 'peak_season_urgent',
    test: (n) => /(?:cao\s+diem|phan\s+hoi\s+cham|rep\s+cham|chua\s+tra\s+loi|nhan\s+nhieu\s+lan|can\s+gap\s+lam|ho\s+tro\s+gap)/i.test(n),
    answer: 'Dạ Sand Outfit xin lỗi vì đã để bạn chờ ạ. Hiện đợt cao điểm lượng tin nhắn tăng cao nên shop phản hồi chậm mong bạn thông cảm. Nếu cần hỗ trợ gấp bạn gọi hotline 093 490 7714 hoặc 0708 265 807, hoặc ghé trực tiếp shop 9h00 – 20h00 để được hỗ trợ ngay nhé!'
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
    test: (n) => /giao\s+qua|giao\s+hang|phi\s+ship|ship\s+(?:qua\s+)?(?:quan|noi\s+thanh|hcm|sai\s+gon)|grab|ahamove|xanh\s+sm|noi\s+thanh|binh\s+thanh|tan\s+binh|thu\s+duc|go\s+vap|phu\s+nhuan|tan\s+phu|binh\s+tan/i.test(n),
    answer: 'Dạ nội thành TP.HCM shop có hỗ trợ book ship hỏa tốc Grab / Ahamove / Xanh SM ạ: khách chuyển khoản đủ 100% tiền thuê + tiền thế chân rồi shop book ship (phí ship khách chịu cả 2 chiều đi và về). Tiền thế chân sẽ được hoàn trong 24h sau khi shop nhận đủ trang phục ạ!'
  },
  {
    id: 'vat_invoice_contract',
    test: (n) => /vat|hoa\s+don|hop\s+dong|bao\s+gia.*trinh\s+duyet|chung\s+tu/i.test(n),
    answer: 'Dạ shop có hỗ trợ xuất hóa đơn điện tử (VAT 5%) và đầy đủ chứng từ (Hợp đồng / Báo giá / Biên bản bàn giao & nghiệm thu) ạ. Để xuất hóa đơn VAT, bạn cho shop xin mã số thuế công ty và email nhận hóa đơn — shop gửi hóa đơn nháp xác nhận rồi kế toán ký gửi email sau khi hoàn tất đơn nhé!'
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
