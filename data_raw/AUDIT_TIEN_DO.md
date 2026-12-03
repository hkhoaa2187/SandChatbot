# Đánh giá Tiến độ & Rà soát Repo Sand Outfit Chatbot

> **Ngày rà soát:** 2026-12-02  
> **Phạm vi:** Toàn bộ 7 file hiện có trong repo `SandChatbot-main` và ảnh chụp màn hình lỗi thực tế trên Zalo.

---

## 1. Tổng quan Repo & Mức độ hoàn thiện (Tiến độ hiện tại)

### Bảng rà soát toàn bộ file trong repo

| File | Dung lượng / Quy mô | Vai trò trong hệ thống | Tình trạng thực tế |
| :--- | :--- | :--- | :--- |
| [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json) | 89.7 KB (2.175 dòng, 23 nodes) | Workflow n8n chính (`active: true`, version #81, dùng Gemini `models/gemini-3.5-flash-lite`, `Simple Memory`, `n8n-nodes-mtai-zalo-test-trial`) | Đang chạy được ở mức PoC nhưng có **lỗi nghiêm trọng ở nhánh echo, handoff và gửi ảnh**; đang hardcode 1 thread test duy nhất. |
| [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md) | 3.9 KB (27 dòng) | Quy tắc persona, kịch bản tư vấn sản phẩm, phân loại Nhóm A / Nhóm B (`SILENT_HANDOFF`) | **Lệch nặng với workflow:** nhắc tới tool `Tra cứu sản phẩm Haravan` (không tồn tại trong workflow) và ví dụ link collection sai (`/collections/tu-than`). |
| [data_company.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/data_company.md) | 3.1 KB (25 dòng) | Thông tin cửa hàng, chính sách thuê 3 ngày, cọc 50%, phụ thu 30%/ngày, VAT 5%, may đo >= 10 bộ | Nội dung rõ ràng, đầy đủ, dùng được ngay làm tri thức nền cho AI. |
| [docker-compose.yml](file:///c:/Users/Admin/Pictures/SandChatbot-main/docker-compose.yml) | 387 B (17 dòng) | Cấu hình chạy `docker.n8n.io/n8nio/n8n:latest`, đã bật `NODE_FUNCTION_ALLOW_BUILTIN=fs` | **Thiếu bind-mount** `skill.md`, `data_company.md`, `sandoutfit_products_clean.json` vào `/home/node/.n8n/`. |
| [sandoutfit_products_clean.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products_clean.json) | 1.9 MB (5.510 SP, 71 danh mục `c`) | Kho dữ liệu sản phẩm duy nhất workflow đang đọc (`n`, `c`, `m`, `g`, `u`, `i`) | Dùng tốt cho Pre-filter; nhưng còn **65 SP thiếu giá (`g`)**, **1 SP thiếu ảnh (`i`)**, nhiều tên dùng Unicode tổ hợp NFD, một số slug lệch màu, và **chưa có link danh mục `/collections/...`**. |
| [sandoutfit_products.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products.json) | 2.4 MB (5.510 SP, schema `ma, ten, loai, tags, anh`) | Dữ liệu crawl thô ban đầu | **Không được workflow sử dụng** (dư thừa). |
| [sandoutfit_products.csv](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products.csv) | 241.5 KB (1.064 dòng `Ma_Phien_Ban, Link_Hinh_1..3`) | Bảng ánh xạ mã phiên bản sang nhiều link ảnh | **Không được workflow sử dụng** (dư thừa). |

### Đánh giá tiến độ & hướng đi

- **Mức độ hoàn thiện hiện tại: ~55–60% (Prototype / PoC).**
- **Hướng đi tổng thể là ĐÚNG:**
  - Việc bỏ cách nhồi toàn bộ JSON cho LLM hay bắt LLM tự mò website, chuyển sang **Pre-filter bằng JavaScript trong n8n rồi mới đưa Top 12 mẫu cho Gemini** là hướng kiến trúc chính xác, tiết kiệm token và giảm bịa đặt.
  - Cơ chế gom tin nhắn (`Wait 5s`), phân tích ảnh qua Gemini Vision, tách text/ảnh và `SILENT_HANDOFF` đã có khung đầy đủ.
- **Mức độ sẵn sàng Go-Live: CHƯA SẴN SÀNG.** Hiện tại không thể gắn thẳng lên Zalo shop thật do 3 lỗi liên hoàn vừa gây ra sự cố trong ảnh chụp và các lỗ hổng P0 bên dưới.

---

## 2. Giải mã chi tiết lỗi trong ảnh chụp (Chuỗi 3 lỗi liên hoàn)

Trong ảnh chụp, khi khách nhắn *"Mua áo bà ba đỏ lụa thì giá cả sao shop"*, bot trả lời đúng giá thuê (`60k đến 80k`, kèm câu `"nếu bạn muốn mua đứt thì bên mình hỗ trợ may đo từ 10 bộ trở lên ạ"`), nhưng ngay sau đó 1 phút lại tự bắn ra tin nhắn nội bộ:

> `[BOT] 🔔 BÀN GIAO NHÂN VIÊN (SILENT HANDOFF)`  
> `• Khách hàng: Khoa Hoàng`  
> `• Tin nhắn khách gửi: dạ áo bà ba lụa đỏ bên em có giá thuê từ 60k đến 80k...`  
> `• Thread ID: 5579902742450904541`

Nguyên nhân là **chuỗi 3 lỗi xảy ra nối tiếp nhau**:

1. **Lỗi 1 — Vòng lặp Echo do bật `selfListen: true` + lỗ hổng cơ chế chặn echo bằng `staticData`:**
   - Node `Zalo Message Trigger` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L30)) bật `"selfListen": true`, nghĩa là mọi tin nhắn do chính tài khoản đang đăng nhập bot (`Khoa Hoàng`) gửi ra cũng kích hoạt lại workflow.
   - Ở cuối luồng trả lời, node `Tách ảnh sản phẩm` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L301)) đẩy `messageText` vào `staticData.recentBotReplies`, rồi phân nhánh song song sang `Gửi tin nhắn Zalo` và `Có ảnh đính kèm?`.
   - Trong n8n, `$getWorkflowStaticData('global')` chỉ được lưu xuống DB khi **toàn bộ execution kết thúc** và không an toàn trước race condition. Khi `Gửi tin nhắn Zalo` vừa bắn tin đi (nhánh ảnh có thể chưa xong hoặc staticData chưa flush), Zalo Trigger lập tức nhận lại chính tin nhắn đó ở một execution mới.
   - Tại node `Kiểm tra Mute & Lệnh /bot on` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L555)), tin nhắn echo không có chữ `[BOT]` và không khớp `staticData.recentBotReplies` (do chưa kịp persist hoặc lệch khoảng trắng) -> **lọt qua bộ lọc và bị coi là tin nhắn mới của khách `"Khoa Hoàng"`**.

2. **Lỗi 2 — Bot tự đọc câu trả lời của chính mình rồi tự kích hoạt `SILENT_HANDOFF`:**
   - Câu trả lời của bot ở lượt trước có cụm `"hỗ trợ may đo từ 10 bộ trở lên ạ"`.
   - Khi câu này đi ngược vào `AI Agent (Sand Outfit)` làm `chatInput`, cả System Prompt ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L145)) lẫn [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md#L27) đều quy định gặp `"đặt may >=10 bộ"` -> **xuất duy nhất `SILENT_HANDOFF`**.
   - AI xuất `SILENT_HANDOFF` -> nhánh `Kiểm tra chuyển nhân viên` rẽ vào `Khóa bot vĩnh viễn (Mute)` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L601)) và ghi `mutedThreads["5579902742450904541"] = true` (trạng thái khóa này vẫn còn lưu nguyên ở dòng `1062–1064` trong file JSON workflow).

3. **Lỗi 3 — Hardcode gửi thông báo bàn giao nhân viên vào thẳng khung chat khách hàng:**
   - Node `Soạn thông báo nhân viên` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L614)) đang gán thẳng:
     ```js
     // Thay bằng threadId nhóm/tài khoản nhân viên điều phối khi chạy thật (hiện mặc định gửi vào chính threadId đang test)
     const staffThreadId = customerThreadId;
     ```
   - Vì vậy node `Gửi thông báo nhân viên (Zalo)` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L619-L639)) đã bắn thẳng thông báo nội bộ `[BOT] 🔔 BÀN GIAO NHÂN VIÊN` (với nội dung "khách gửi" là chính câu bot tự nói) vào ngay cuộc trò chuyện với khách hàng.

---

## 3. Rà soát toàn bộ các lỗi & lỗ hổng khác trong Repo

### Mức P0 — Chặn Go-Live (Phải sửa trước khi đưa sang shop)

1. **Lệch hoàn toàn giữa `skill.md` và Workflow:**
   - [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md#L10-L17) hướng dẫn AI *"Gọi tool `Tra cứu sản phẩm Haravan`"* và lấy link danh mục (ví dụ `https://sandoutfit.com/collections/tu-than` — trong khi link thật chị chủ đưa là `https://sandoutfit.com/collections/cho-thue-trang-phuc-ao-tu-than-vay-yem`).
   - Thực tế trong [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L750-L771), `AI Agent (Sand Outfit)` **không gắn bất kỳ tool nào**, và [sandoutfit_products_clean.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products_clean.json) **không chứa link danh mục `/collections/...`**. Hệ quả: khi khách hỏi chung chung, AI buộc phải hoặc gửi link sản phẩm lẻ (sai yêu cầu chị chủ), hoặc tự bịa URL danh mục dẫn tới link 404.
2. **Hardcode lọc duy nhất 1 `threadId` test:**
   - Node `Lọc tin nhắn khách` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L59-L65)) khóa cứng `threadId === "5579902742450904541"`. Nếu quên gỡ khi chạy thật, bot sẽ im lặng với toàn bộ khách hàng khác.
   - Ngoài ra node `Bot đang mở?` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L560)) đang dư thừa vì `Kiểm tra Mute & Lệnh /bot on` đã loại item bằng `continue` trước khi sang node IF.
3. **Thiếu cơ chế tự Mute khi nhân viên thật vào rep khách:**
   - Với `selfListen: true`, khi nhân viên thật cầm nick Zalo shop nhắn trả lời khách, workflow hiện không phân biệt được đó là nhân viên thật -> **bot sẽ coi tin nhắn của nhân viên là tin nhắn của khách và nhảy vào trả lời lại nhân viên**.
   - Quy tắc đúng: khi `isSelf === true`, nếu không phải echo của bot (kiểm tra qua danh sách ID/hash lưu bền vững ngoài `staticData` hoặc tắt `selfListen` và dùng cơ chế khác) và không phải lệnh `/bot on` -> phải tự động mute thread đó để nhường người thật.
4. **Lỗi luồng gửi ảnh sản phẩm (`Tải Ảnh Sản Phẩm` -> `Gửi ảnh Zalo`):**
   - Node `Tải Ảnh Sản Phẩm` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L696-L712)) tải ảnh về dạng `responseFormat: "file"` (binary), nhưng node `Gửi ảnh Zalo` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L340-L360)) lại cấu hình `"type": "url"` với `"imageUrl": "={{ $json.image_urls }}"`.
   - Sau bước HTTP Request trả về binary, `$json.image_urls` rất dễ bị mất (tùy cấu hình keepOnlySet/output của HTTP node) hoặc dư thừa bước tải file, và lỗi gửi ảnh bị che mất bởi `"onError": "continueErrorOutput"` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L342)).
5. **`docker-compose.yml` thiếu mount file dữ liệu:**
   - Workflow đọc 3 file từ `/home/node/.n8n/` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L650-L663)), nhưng [docker-compose.yml](file:///c:/Users/Admin/Pictures/SandChatbot-main/docker-compose.yml#L13-L14) chỉ mount named volume `n8n_data`. Nếu bạn tự dựng Docker từ repo này mà không copy tay hoặc bind-mount 3 file vào container, AI Agent sẽ chạy với thông báo lỗi *"Không đọc được file..."*.

### Mức P1 — Ảnh hưởng trực tiếp tới độ chính xác tư vấn

1. **Bug nhận nhầm màu và Unicode trong `Lọc Sản Phẩm Thông Minh (Pre-filter)`:**
   - Ở [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L676), mảng `COLORS` có `'đỏ'`, `'be'`, `'kem'`, và `matchKeywords` so sánh cả bản bỏ dấu (`normVi`):
     - `normVi('đỏ') === 'do'` -> khách nhắn *"shop co **do** tu than ko"* bị nhận nhầm là **màu đỏ** (`+60` điểm sai).
     - `normVi('be') === 'be'` -> khách hỏi *"đồ cho **bé**"* bị nhận nhầm là **màu be**.
     - `normVi('kem') === 'kem'` -> khách hỏi *"có **kèm** nón không"* bị nhận nhầm là **màu kem**.
   - Trong [sandoutfit_products_clean.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products_clean.json), nhiều tên sản phẩm dùng Unicode tổ hợp NFD (như `Đỏ`, `Phối`) làm trượt điều kiện `includes` có dấu NFC (`+25` / `+15` điểm), chỉ ăn điểm không dấu.
   - Chưa xử lý ưu tiên khi khách gửi **mã sản phẩm** (ví dụ `TBL0403`), **giới tính/đối tượng** (nam/nữ/trẻ em), hoặc **chất liệu** (lụa, gấm, nhung).
2. **Luồng Gemini Vision lệch với `skill.md`:**
   - Node `Gemini Vision (Phân tích ảnh)` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L499)) chỉ prompt mô tả trang phục, **không kiểm tra** ảnh có phông xám studio / logo hồng `"Trang Phục Biểu Diễn SAND"` / watermark `"sandoutfit.com"` như [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md#L22) yêu cầu -> AI Agent không có căn cứ chính xác để phân biệt ảnh của shop với ảnh ngoài.
   - Khi gộp toàn bộ đoạn văn mô tả của Vision vào `chatInput` ([sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json#L525)), Pre-filter sẽ quét nhầm cả các từ phụ trong đoạn mô tả.
3. **Lưu trạng thái bằng `staticData` & đọc file 1.9 MB mỗi tin nhắn:**
   - `staticData` dễ gặp race condition khi nhiều khách nhắn cùng lúc (mất queue gom tin, trượt mute).
   - `Simple Memory` lưu trên RAM của n8n, mất lịch sử chat mỗi khi restart container.
   - Đọc và `JSON.parse` file 1.9 MB trên từng tin nhắn gây lãng phí I/O (có thể cache nhẹ vào memory/biến hoặc tách index).

### Mức P2 — Rủi ro vận hành & bảo trì

- **Rủi ro node Zalo cá nhân không chính thức:** `n8n-nodes-mtai-zalo-test-trial` mô phỏng đăng nhập Zalo cá nhân dễ văng session/QR hoặc bị hạn chế tài khoản nếu spam/nhắn nhanh.
- **Dữ liệu thiếu sót & file dư thừa:** Có 65/5.510 sản phẩm thiếu giá (`g`), 1 sản phẩm thiếu ảnh (`i`), vài slug URL không khớp màu sản phẩm (ví dụ `TNQ0416 Sườn Xám ... - Đỏ` lại có slug `suon-xam-tay-ngan-dang-dai-xanh-duong`). Hai file `sandoutfit_products.json` và `sandoutfit_products.csv` hiện chưa dùng tới.
- **Lộ thông tin cá nhân trong export workflow:** File JSON đang chứa `project.name` có email cá nhân và `threadId` test thật trong `staticData` (cần làm sạch trước khi share public).

---

## 4. Trả lời trực tiếp các câu hỏi của User & Chị chủ shop

### Câu hỏi 1: Chưa setup Docker & Zalo — nên test trên Zalo cá nhân của bạn hay làm logic xong đưa bạn test thẳng trên Zalo shop?

**Tuyệt đối KHÔNG đưa thẳng lên Zalo shop khi chưa test sạch logic.** Lỗi ở ảnh chụp là minh chứng rõ nhất: nếu xảy ra trên Zalo shop thật, khách hàng sẽ nhận phải tin nhắn `[BOT] 🔔 BÀN GIAO NHÂN VIÊN` và bot tự khóa chính mình.

**Quy trình test an toàn 2 giai đoạn:**
1. **Giai đoạn 1 — Test 100% logic tại máy bạn bằng `Chat Trigger` (chưa cần Zalo):**
   - Dựng Docker + n8n tại máy bạn (bind-mount đầy đủ file từ repo).
   - Tạm gắn thêm node `When chat message received` (n8n Chat Trigger có sẵn) vào đầu luồng xử lý -> test trực tiếp trên trình duyệt n8n xem Pre-filter bắt đúng mẫu không, câu hỏi chung trả đúng link collection không, câu hỏi cụ thể trả đúng ảnh/giá không, và điều kiện `SILENT_HANDOFF` kích hoạt có chuẩn không.
2. **Giai đoạn 2 — Test tích hợp Zalo trên nick phụ / nick của bạn:**
   - Nối vào 1 nick Zalo phụ (hoặc nick test của bạn) và **tạo riêng 1 nhóm Zalo nội bộ** làm `staffThreadId`.
   - Test riêng các ca đặc thù của Zalo: gửi ảnh thật ra khung chat, chống echo `selfListen`, tự mute khi nhân viên nhắn đè, và lệnh `/bot on`.
   - Khi tất cả ca test chạy ổn định 1–2 ngày không lỗi mới export workflow sạch và đổi credential/staffThreadId sang cho shop.

---

### Câu hỏi 2: Thiết kế logic mới theo ý chị chủ (Hỏi chung chung vs Hỏi cụ thể như "bà ba đỏ" + Kết hợp JSON & Website)

Hướng **"kết hợp JSON cục bộ + Link Website"** là **hoàn toàn đúng đắn**. Thống kê thực tế từ [sandoutfit_products_clean.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_products_clean.json) cho thấy:
- Toàn kho có **5.510 mẫu** thuộc **71 danh mục (`c`)**.
- Riêng **áo bà ba** có **189 mẫu**, trong đó **bà ba đỏ** có tới **24 mẫu** (từ bà ba lụa 60–80k, bà ba gấm 150k đến bà ba nhung kim sa 300k), còn **bà ba lụa đỏ** có **3 mẫu** (`TBL0403` 60k, `TBL0406` 80k, `TBK1004` 90k).
- **Áo tứ thân** có **114 mẫu**.

Để giải quyết bài toán *"bà ba đỏ có cả tỉ mẫu"* mà vẫn giữ đúng kịch bản của chị chủ, nên thiết kế theo **Kiến trúc Định tuyến 3 Tầng (Hybrid Catalog Routing)**:

| Tình huống khách hỏi | Cách xử lý chuẩn | Dữ liệu nguồn & Kết quả trả ra |
| :--- | :--- | :--- |
| **Tầng 1: Hỏi chung chung theo dòng đồ**<br>*(VD: "Bên shop có tứ thân không ạ", "Có áo dài không")* | Không gửi ảnh lẻ, không liệt kê tên mẫu. Lấy đúng URL danh mục từ bảng ánh xạ chuẩn để khách tự bấm vào web xem toàn bộ mẫu. | Tạo file **`collections_map.json`** ánh xạ thủ công/bán tự động ~25–40 danh mục thật trên `sandoutfit.com/collections/...` (VD: `"tứ thân" -> "https://sandoutfit.com/collections/cho-thue-trang-phuc-ao-tu-than-vay-yem"`). Trả lời đúng mẫu chị chủ: *"dạ bên mình có rất nhiều mẫu tứ thân như thế này ạ. Bạn có thể xem trực tiếp trên link này nha `<link_collection>`"*, kèm hỏi số lượng & ngày lấy. |
| **Tầng 2A: Hỏi cụ thể nhưng kho có quá nhiều mẫu khớp (> 4 mẫu)**<br>*(VD: "Bà ba đỏ" — có tới 24 mẫu với nhiều chất liệu & giá)* | Không xả 24 ảnh làm loãng chat. Gửi **2–3 ảnh đại diện** trải đều phân khúc (VD: 1 mẫu lụa 60k, 1 mẫu gấm 150k, 1 mẫu nhung kim sa 300k) + báo **khoảng giá thuê** (`từ 60k–300k/bộ tùy chất liệu`) + gửi **link xem tất cả mẫu đỏ/danh mục** trên web để khách tự lướt chọn rồi chụp gửi lại + hỏi thu hẹp 1 câu *(nam/nữ, chất liệu lụa/gấm/nhung hay mặc dịp gì)*. | Lấy từ `sandoutfit_products_clean.json` + link trang tìm kiếm Haravan (cần kiểm tra URL search thực tế trên `sandoutfit.com`, dạng `https://sandoutfit.com/search?type=product&q=...`) hoặc link collection áo bà ba. |
| **Tầng 2B: Hỏi rất cụ thể, số mẫu khớp ít (1–4 mẫu)**<br>*(VD: "Áo bà ba lụa đỏ" — có 3 mẫu)* | Pre-filter lọc trúng đích 1–4 mẫu -> gửi **1–2 ảnh thật** + báo **giá thuê chính xác** + link sản phẩm thật (`full_url`). | Lấy trực tiếp từ `sandoutfit_products_clean.json`. |
| **Tầng 3: Khách gửi ảnh mẫu đã chọn / hỏi tồn kho / cọc / ship tỉnh / may đo >= 10 bộ** | **Silent Handoff thật sự:** im lặng với khách, khóa bot ở thread đó, đồng thời gửi tin nhắn bàn giao (kèm tên khách, tóm tắt nhu cầu, link/ảnh mẫu khách vừa gửi) vào **nhóm Zalo nội bộ của nhân viên**. | Gửi vào `STAFF_GROUP_THREAD_ID` riêng, **tuyệt đối không gửi vào thread khách**. |

---

### Câu hỏi 3: Zalo cá nhân, Zalo OA (ZOA) và Facebook Messenger — gắn chung 1 con hay tách 3 workflow?

**Nên dùng kiến trúc "1 Bộ Não AI Dùng Chung + 3 Adapter Kênh Mỏng"** (gắn chung 1 con xử lý logic, **không** copy-paste AI Agent ra 3 workflow riêng biệt để tránh cảnh sửa 1 câu prompt phải đi sửa 3 nơi).

```mermaid
flowchart LR
    Z["Adapter 1: Zalo Cá nhân<br/>(Zalo Trigger -> Chuẩn hóa -> Gửi Zalo)"] --> C["Core Sub-workflow:<br/>Sand Outfit AI Core<br/>(Gom tin + Mute + Vision + Pre-filter + Gemini + Handoff)"]
    ZOA["Adapter 2: Zalo OA<br/>(Webhook ZOA -> Chuẩn hóa -> Gửi ZOA API)"] --> C
    FB["Adapter 3: Messenger<br/>(Webhook Meta -> Chuẩn hóa -> Gửi Graph API)"] --> C
    C -->|"Kết quả chuẩn hóa:<br/>{ action: reply|handoff, text, image_urls[] }"| Z
    C -->|"Trả đúng về kênh nguồn"| ZOA
    C -->|"Trả đúng về kênh nguồn"| FB
    C -->|"Nếu action = handoff"| STAFF["Nhóm Zalo Điều phối Nhân viên<br/>(Kèm tag [Zalo] / [ZOA] / [FB])"]
```

**3 điểm bắt buộc phải thiết kế khi chạy chung 3 kênh:**
1. **Phân tách `sessionKey` theo prefix kênh:** dùng `zalo:${threadId}`, `zoa:${userId}`, `fb:${psid}` cho cả Memory và danh sách Mute để tránh trùng ID người dùng giữa các nền tảng.
2. **Chuẩn hóa dữ liệu đầu vào/ra ở Adapter:** mọi kênh đều quy về cùng 1 JSON chuẩn (`channel`, `threadId`, `senderName`, `text`, `imageUrl`, `isSelf`, `isStaffReply`) trước khi gọi `Execute Sub-workflow` vào **Core AI**.
3. **Tôn trọng đặc thù API từng kênh ở đầu ra:**
   - **Zalo Cá nhân:** chú ý chống echo `selfListen` và tự mute khi nhân viên nhắn bằng nick chính.
   - **Zalo OA (ZOA):** dùng webhook/API chính thức (ổn định hơn Zalo cá nhân, không bị lỗi `selfListen`), nhưng cần chú ý quy định thời gian phản hồi/quota tin nhắn của ZOA.
   - **Facebook Messenger:** bị giới hạn cửa sổ 24h sau tương tác cuối của khách và mỗi ảnh gửi qua Graph API là 1 attachment request riêng.

---

## 5. Lộ trình sửa lỗi & hoàn thiện đề xuất

### Giai đoạn 1 — Dọn lỗi P0 & Dựng môi trường test local (Ưu tiên làm ngay)
- [ ] Cập nhật [docker-compose.yml](file:///c:/Users/Admin/Pictures/SandChatbot-main/docker-compose.yml) để bind-mount `skill.md`, `data_company.md`, `sandoutfit_products_clean.json` (và `collections_map.json` mới) vào `/home/node/.n8n/`.
- [ ] Sửa chuỗi 3 lỗi trong [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json):
  - Tách `staffThreadId` sang biến cấu hình nhóm nhân viên riêng (tuyệt đối không để bằng `customerThreadId`).
  - Xử lý triệt để chống echo + Auto-Mute khi nhân viên thật nhắn (`isSelf === true`).
  - Gỡ filter cứng `threadId === "5579902742450904541"` (hoặc chuyển thành danh sách whitelist cấu hình được khi test).
  - Sửa node `Gửi ảnh Zalo` cho khớp dữ liệu đầu vào (gửi trực tiếp binary hoặc `imageUrl` đúng định dạng node yêu cầu, bỏ che lỗi âm thầm).
- [ ] Gắn thêm `Chat Trigger` trong n8n để test offline toàn bộ logic trước khi đụng tới Zalo thật.

### Giai đoạn 2 — Hoàn thiện Logic 3 tầng & Nâng cấp độ chính xác (P1)
- [ ] Tạo file `collections_map.json` map chính xác toàn bộ danh mục thật trên `sandoutfit.com/collections/...` (kèm từ khóa đồng nghĩa).
- [ ] Cập nhật [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md) cho khớp 100% với kiến trúc thực tế (bỏ nhắc tên tool không tồn tại, bổ sung quy tắc Tầng 1 / Tầng 2A / Tầng 2B / Tầng 3).
- [ ] Vá bug Pre-filter: chuẩn hóa Unicode NFC trước khi so sánh, tách riêng từ khóa màu có dấu cho những từ dễ trùng (`đỏ` vs `đồ`, `be` vs `bé`, `kem` vs `kèm`), ưu tiên theo mã SP, chất liệu và giới tính.
- [ ] Nâng cấp prompt `Gemini Vision` trả về JSON có cờ nhận diện ảnh studio/watermark của Sand Outfit để AI Agent quyết định `SILENT_HANDOFF` chính xác.

### Giai đoạn 3 — Mở rộng Đa kênh & Ổn định Production (P2)
- [ ] Tách phần xử lý AI thành **Core Sub-workflow** độc lập; gắn thêm Adapter cho **Zalo OA** và **Facebook Messenger**.
- [ ] Chuyển lưu trữ `mutedThreads`, `queues`, `recentBotReplies` và Chat Memory từ `staticData` / `Simple Memory` (RAM) sang **Redis hoặc Postgres/SQLite** để không mất trạng thái khi restart Docker và tránh race condition.
- [ ] Làm sạch dữ liệu sản phẩm (bổ sung giá cho 65 SP đang trống, xóa 2 file JSON/CSV dư thừa khỏi thư mục deploy).
