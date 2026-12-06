# Sand Outfit — Chatbot Zalo AI (Haravan RAG + Visual Search + Supabase)

> **Lưu ý vận hành & AI Assistant:** Trước khi bật bot lên Zalo thật, sửa chính sách/giá, chạy đồng bộ kho hoặc sửa database Supabase, vui lòng đọc [BAN_GIAO_VA_CHANGELOG.md](./BAN_GIAO_VA_CHANGELOG.md) và quy tắc xác nhận chủ shop tại [GEMINI.md](./GEMINI.md) / [AGENTS.md](./AGENTS.md).

Hệ thống chatbot tư vấn cho thuê trang phục **Sand Outfit** (`sandoutfit.com`) đã nâng cấp hoàn chỉnh, hỗ trợ **Offline RAG 0đ**, **Live Gemini AI**, **Visual Vector Search**, **trí nhớ 2 chiều SQLite + Supabase** và **Web Giả Lập Zalo × AI** để test an toàn trước khi đưa vào vận hành.

---

## Tính năng nổi bật

- **Kho dữ liệu chuẩn hóa từ Haravan (`sandoutfit.com`):** **5.506 sản phẩm** + **234 danh mục**, tách rõ giá thuê món chính, thuê lẻ từng món trong set (`OUTFIT PHỐI SẴN`), giá bán tham khảo (`bán <giá>k`) và cảnh báo hết hàng (`avail: false`).
- **Nhận diện ảnh 2 tầng + Chống ảnh không phải trang phục:**
  - **Visual Vector Search (`visual_search.py`):** **10.193 vector đa góc** (`MobileNetV2 + HSV48 + dHash`), ưu tiên nạp nhanh từ cache cục bộ (`local_files_only=True`), khớp chính xác 1-1 cả khi chạy `Offline RAG`.
  - **Non-Outfit Gate:** Tự động chặn ảnh chụp màn hình chat Zalo, hóa đơn, meme để không trả nhầm mẫu đồ.
- **Trả lời Zalo 3 tầng & Tiếng Việt thông minh:**
  - Tầng 1 trả link Bộ sưu tập; Tầng 2 trả 4 mẫu ngắn gọn kèm giá + 4 ảnh thật + phân trang `xem thêm` không trùng; Tầng 3 chọn số `1-4`, dán ngược link sản phẩm, xem chi tiết từng món trong set.
  - Xử lý chặt tiếng Việt có dấu / không dấu & từ lóng (`budget 400 ca`, `150.000đ`, phân biệt `đến`/`đen`, `những bộ`/`vải nhung`, `giấy tờ`/`giày`, `quận 1`/`quần`, `hóa đơn đỏ`/màu `đỏ`, `nam bộ`/giới tính `nam`).
- **4 Fast-Path thông minh (0 token AI):**
  1. **Máy tính báo giá (`PRICE_QUOTE_CALCULATOR`):** Tự nhân số bộ, cộng phụ thu `+30%/ngày` nếu vượt 3 ngày, tính sẵn cọc `50%` và `VAT 5%`.
  2. **Gợi ý phụ kiện phối cùng (`ACCESSORY_CROSS_SELL`):** Tự lọc mấn/vấn/nón/quạt/khăn khớp dòng đồ & màu sắc.
  3. **So sánh nhanh mẫu 1 vs 2 (`COMPARE_TOPK`):** Đối chiếu giá, màu, chất liệu ngay trong 1 tin nhắn.
  4. **Tư vấn size (`SIZE_ADVISOR`):** Hỗ trợ chiều cao/cân nặng (`1m5 45kg`, `1m75 70kg`, `bé 3 tuổi`).
- **Smart Intake & Chống rò rỉ nội bộ (`SILENT_HANDOFF`):**
  - Khách hỏi *"còn đồ không / giữ lịch"* chưa đủ thông tin → bot hỏi gọn 1 câu xin **ngày lấy + số lượng + size**, có đủ dữ liệu (hoặc ship tỉnh / đặt may `>= 10` bộ) mới im lặng và đẩy phiếu sang **Nhóm Nhân Viên**.
  - **Echo Guard** + **Auto-Mute 12 giờ** khi nhân viên trả lời tay + lệnh `/bot on` / `/bot off`.
- **Trí nhớ lai 2 chiều (`SQLite` + `Supabase`):** Tự động lưu & khôi phục lịch sử chat, mẫu khách đang xem và phiếu `SILENT_HANDOFF` trên cả Web Giả Lập lẫn Docker n8n.

---

## 1. Cấu trúc thư mục

- [test_local.mjs](./test_local.mjs) + [zalo_simulator.html](./zalo_simulator.html): Web giả lập giống Zalo cá nhân chạy local (`Node.js` thuần, không cần `npm install`), tích hợp **🔍 Tra Kho SP**, pill theo dõi **Visual AI**, **📋 quản lý phiếu Handoff**, **trạng thái đồng bộ Supabase** và **📥 Xuất báo cáo QA (.json)**.
- [tests/run_tests.mjs](./tests/run_tests.mjs): Bộ kiểm thử tự động **40 kịch bản** toàn hệ thống (`node --no-warnings tests/run_tests.mjs`).
- [visual_search.py](./visual_search.py) + [sandoutfit_visual_embeddings.npz](./sandoutfit_visual_embeddings.npz): Dịch vụ tìm kiếm hình ảnh đa góc.
- [sync_catalog.py](./sync_catalog.py) + [build_visual_index.py](./build_visual_index.py): Công cụ đồng bộ kho đồ & vector ảnh mới từ `sandoutfit.com`.
- [sandoutfit_zalo_chatbot.json](./sandoutfit_zalo_chatbot.json): Workflow n8n **33 nodes** sẵn sàng chạy Zalo thật (đã gắn sẵn đồng bộ Supabase 2 chiều khi điền env).
- [memory_store.mjs](./memory_store.mjs) + [supabase_schema.sql](./supabase_schema.sql): Trí nhớ hội thoại SQLite cục bộ & migration Supabase PostgreSQL an toàn (kèm view `v_sand_open_handoffs`, `v_sand_daily_metrics` và hàm `cleanup_old_sand_messages()`).
- [sandoutfit_rag_index.json](./sandoutfit_rag_index.json), [collections_map.json](./collections_map.json), [rag_attributes_taxonomy.json](./rag_attributes_taxonomy.json): Kho dữ liệu RAG đã làm sạch.
- [skill.md](./skill.md) & [data_company.md](./data_company.md): Kịch bản tư vấn & chính sách cửa hàng (195/9 Nguyễn Văn Thương, 9h–20h, 3 ngày, phụ thu 30%/ngày, cọc 50%, VAT 5%).
- [docs/ZALO_OA_MIGRATION.md](./docs/ZALO_OA_MIGRATION.md): Hướng dẫn nâng cấp từ Zalo cá nhân sang Zalo OA.
- `data_raw/`: Lưu dữ liệu thô gốc và [AUDIT_TIEN_DO.md](./data_raw/AUDIT_TIEN_DO.md).

---

## 2. Cách chạy Web Giả Lập & Bộ Test Tự Động (Local Only)

**Yêu cầu:** `Node.js` (v18+) và `Python 3.10+` (để chạy Visual Search cục bộ).

- **Windows:** Nhấp đúp [start_test.bat](./start_test.bat)
- **macOS / Linux:**
  ```bash
  chmod +x start_test.sh && ./start_test.sh
  ```
- **Chạy bộ kiểm thử tự động 40 kịch bản:**
  ```bash
  node --no-warnings tests/run_tests.mjs
  ```
Sau khi bật, mở trình duyệt tại **`http://127.0.0.1:3456`**. Xem hướng dẫn chi tiết từng kịch bản test tại [HUONG_DAN_TEST.md](./HUONG_DAN_TEST.md).

---

## 3. Checklist Bàn Giao: Những Việc Bên Shop Cần Làm

### Bước 1: Cập nhật Database Supabase (An toàn — KHÔNG mất dữ liệu cũ)
1. Đăng nhập **Supabase Dashboard** → mở **SQL Editor**.
2. Copy toàn bộ nội dung file [supabase_schema.sql](./supabase_schema.sql) dán vào và bấm **Run** (toàn bộ dùng `IF NOT EXISTS`, tự bổ sung thêm cột `intake_date`, `intake_qty`, `intake_size`, `staff_note`, `resolved_by`, trigger `updated_at`, view `v_sand_open_handoffs` / `v_sand_daily_metrics` và hàm dọn tin cũ mà **giữ nguyên 100% dữ liệu đang có**).
3. Vào **Project Settings → API**, lấy:
   - **`Project URL`** (`https://xxxxx.supabase.co`)
   - **`service_role` key** (bắt buộc dùng key này cho backend/n8n vì cả 3 bảng đều đang bật RLS; **không dùng `anon` key** để ghi dữ liệu và **tuyệt đối không đẩy key lên GitHub**).

### Bước 2: Test kỹ trên Web Giả Lập (`http://127.0.0.1:3456`)
1. Mở [start_test.bat](./start_test.bat) (Windows) hoặc `./start_test.sh`, vào **⚙️ Cài đặt AI**:
   - Muốn test **Live Gemini AI**: dán `Gemini API Key` (mặc định `gemini-3.5-flash-lite`, tự fallback nếu key chưa mở preview).
   - Muốn test đồng bộ lên **Supabase thật**: dán `Project URL` + **`service_role` key** rồi bấm **Kiểm tra kết nối Supabase** (xác nhận báo đủ 3 bảng & schema mới).
2. Test thử các tình huống thực tế (hỏi chung, lọc giá `400 ca` / `150.000đ`, ảnh thật, ảnh chụp chat để kiểm tra chặn ảnh xạo, Smart Intake, ship tỉnh, nhân viên rep tay Auto-Mute).
3. Vào **🛠️ Bảng NV & Debug** kiểm tra bộ đếm **Đồng bộ Supabase** và thử cập nhật trạng thái phiếu chốt đơn (**Đang xử lý** / **Đã chốt**).

### Bước 3: Cấu hình chạy Zalo thật trên Docker n8n
1. Mở [docker-compose.yml](./docker-compose.yml), điền đầy đủ:
   - `SUPABASE_URL=` và `SUPABASE_SERVICE_ROLE_KEY=` (nếu muốn n8n lưu hội thoại & handoff lên Supabase 2 chiều).
   - `STAFF_ZALO_THREAD_ID=` (**ID nhóm Zalo nội bộ nhân viên** nhận thông báo `SILENT_HANDOFF`; nếu để trống, bot sẽ không gửi tin nội bộ để tránh rò rỉ).
   - `TEST_ALLOWED_THREAD_IDS=`: **khuyến nghị điền 1–2 nick/nhóm test nội bộ ở giai đoạn đầu** để chạy thử trên Zalo thật; khi chạy ổn định hãy xóa trống biến này để mở cho toàn bộ khách hàng.
2. Khởi chạy Docker (`n8n` + `visual-search`):
   ```bash
   docker compose up -d --build
   ```
3. Mở `http://localhost:5678`:
   - **Import from File** → chọn file [sandoutfit_zalo_chatbot.json](./sandoutfit_zalo_chatbot.json) mới nhất.
   - Gắn lại Credential **Zalo cá nhân** và **Google Gemini API Key** cho node AI Agent & Vision, rồi bật **Active**.

### Bước 4: Bảo trì định kỳ & Bảo mật
- **Khi shop đăng sản phẩm mới lên `sandoutfit.com`:** Chạy 1 lệnh duy nhất để đồng bộ kho + ảnh mới:
  ```bash
  python sync_catalog.py --with-vision
  ```
- **Giữ dung lượng gói Free Supabase gọn nhẹ:** Định kỳ 2–3 tháng có thể chạy `select public.cleanup_old_sand_messages(90);` trong SQL Editor để dọn tin nhắn cũ hơn 90 ngày.
- **Bảo mật:** Không commit `.env*`, `bot_state*.json`, `sandoutfit_memory.db*` hay API Key lên Git. Nếu nhờ AI sửa code sau này, hãy giữ nguyên [GEMINI.md](./GEMINI.md) & [AGENTS.md](./AGENTS.md) để AI tự hỏi xác nhận chủ shop trước khi sửa giá/chính sách hoặc dữ liệu vận hành.

---

> **Nâng cấp lên Zalo OA trong tương lai:** Xem hướng dẫn tại [docs/ZALO_OA_MIGRATION.md](./docs/ZALO_OA_MIGRATION.md). Toàn bộ 90% luồng RAG / Visual Search / Fast-Path / Smart Intake không cần sửa.
