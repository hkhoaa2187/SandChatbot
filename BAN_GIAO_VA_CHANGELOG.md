# Nhật ký Nâng cấp & Bàn giao Hệ thống — Sand Outfit Chatbot

> **Cập nhật:** 2026-12-03  
> **Mục tiêu:** So sánh đầy đủ các nâng cấp đã thực hiện so với bản gốc của chủ shop (`AUDIT_TIEN_DO.md`), tổng hợp toàn bộ kiến trúc hiện tại và hướng dẫn đội ngũ bên shop tiếp nhận, test và vận hành.

---

## 1. Bảng So sánh: Bản Gốc Chủ Shop vs. Bản Nâng Cấp Hiện Tại

| Hạng mục | Bản gốc của Chủ Shop (PoC ~55%) | Bản Nâng cấp Bàn giao Hiện tại |
| :--- | :--- | :--- |
| **Workflow n8n (`sandoutfit_zalo_chatbot.json`)** | 23 nodes (89.7 KB / 2.175 dòng), chưa có Fast-Path, vướng vòng lặp Echo và `SILENT_HANDOFF` bắn nhầm vào chat khách. | **33 nodes (tinh gọn còn ~90 KB / ~1.200 dòng, bỏ bản `activeVersion` trùng lặp)**: có Chat Trigger Local, Fast-Path 0-token, `Có ảnh đính kèm?` (`hasImage`), `Có nhóm nhân viên hợp lệ?` chống rò rỉ thông báo nội bộ. |
| **Chống Echo & Nhường Nhân Viên** | Dựa vào `$getWorkflowStaticData` nên hay trượt echo khi chạy song song với `selfListen: true`; nhân viên rep tay bị bot rep đè. | Lưu trạng thái bền vững (`bot_state.json`), **Echo Guard** kiểm tra cả text & image echo, tự **Auto-Mute 12 giờ** khi nhân viên rep tay, hỗ trợ lệnh `/bot on` và `/bot off` (tự dọn luôn `pendingHandoff`). |
| **Kho dữ liệu & Danh mục** | 5.510 SP trong `sandoutfit_products_clean.json` (~71 danh mục `c`), thiếu URL `/collections/...`, nhiều chuỗi Unicode NFD, lệch màu `"đồ"`→`đỏ` / `"bé"`→`be` / `"kèm"`→`kem`, set phối sẵn lấy nhầm giá món phụ 20k–50k. | **Đồng bộ 100% live từ Haravan (`sandoutfit.com`)** qua `sync_catalog.py`: **5.506 SP** + **234 danh mục chuẩn (`collections_map.json`, thu gọn còn 236 dòng)**, chuẩn hóa NFC, tách giá món chính/phụ cho dòng `OUTFIT PHỐI SẴN`, bổ sung SKU/chất liệu/giới tính từ HTML web, gom dữ liệu thô gốc gọn vào `data_raw/`. |
| **Tìm kiếm & Trả lời 3 tầng + Fast-Path thông minh** | Trả lời chung chung hoặc liệt kê tên dài + SKU/giá phụ kiện rối mắt; chỉ lọc được một lượt rồi cụt. | **3 tầng rõ ràng + 4 Fast-Path 0-token mới:**<br>- Tầng 1 trả link Bộ sưu tập; Tầng 2 trả **4 mẫu ngắn gọn kèm giá (`1-4`) + 4 ảnh thật**; Tầng 3 chọn `1-4`, dán link SP, **thuê lẻ từng món**, **phân trang `xem thêm` không trùng**, hiển thị `bán <giá>k` cho SP chỉ bán & cảnh báo mẫu `avail: false`.<br>- Tự động: **Tạm tính tiền nhiều bộ/nhiều ngày (`PRICE_QUOTE_CALCULATOR`)**, **Gợi ý phụ kiện phối cùng (`ACCESSORY_CROSS_SELL`)**, **So sánh mẫu `1 vs 2` (`COMPARE_TOPK`)**, **Tư vấn size (`SIZE_ADVISOR`)**, và hiểu tiếng lóng/dịp diễn (*Hào Khí Việt Nam*, *Tây Bắc*, *Miền Tây*, *YEP*). |
| **Nhận diện ảnh (Vision)** | Chỉ dựa vào mô tả chữ của Gemini Vision rồi tìm gần đúng bằng từ khóa → hay trượt sang mẫu khác hoặc bị lừa bởi ảnh chụp chat/meme. | **Nhận diện ảnh 2 tầng + Chống ảnh xạo:**<br>1. **Visual Vector Search (`visual_search.py` + `sandoutfit_visual_embeddings.npz`)**: Index **10.193 vector đa góc trên 5.506 SP** (`MobileNetV2 + HSV48 + dHash`) khớp 1-1 cả ở chế độ `Offline RAG 0đ`.<br>2. **Non-Outfit Gate**: Chặn ảnh chụp màn hình chat Zalo/văn bản/meme ngay trước khi tìm kho.<br>3. **Visual Re-ranking + Context Carryover**: Luôn đưa Top 4 Visual Search sang Gemini so khớp 1-1 và hỗ trợ hỏi tiếp *"cho hỏi thêm vài mẫu giống như này đi"* (`SIMILAR_FROM_MEMORY`). |
| **Bàn giao nhân viên (`SILENT_HANDOFF`)** | Gửi thẳng thông báo `[BOT]` vào chính `threadId` khách đang test (`staffThreadId = customerThreadId`). | **Zero-Leak Guard** (`STAFF_ZALO_THREAD_ID` phải khác khách) + **Smart Intake (Phương án B)**: khi khách hỏi *"còn đồ không / giữ lịch"* mà thiếu ngày & số lượng, bot hỏi gọn 1 câu xin **ngày lấy + số lượng + size** (nếu đã nhận ảnh 1-1 thì báo luôn tên + giá trước khi hỏi), sau đó mới đẩy phiếu tóm tắt sang Nhóm Nhân Viên. |
| **Trí nhớ hội thoại & Database Supabase** | Chỉ nhớ tạm trong `Simple Memory` của AI Agent (bỏ sót lượt Fast-Path, mất trắng khi khởi động lại). | **Trí nhớ lai 2 chiều (`memory_store.mjs` + `supabase_schema.sql` + 3 node n8n):**<br>- Lưu & khôi phục trực tiếp cả từ **SQLite cục bộ** lẫn **Supabase** khi chạy n8n thật (`Đọc File Sản Phẩm Clean`, `Tách ảnh sản phẩm`, `Soạn thông báo nhân viên`).<br>- Sửa lỗi ghi đè rỗng `active_product` khi cập nhật từng phần, lọc sạch `system`/`SILENT_HANDOFF` khỏi lịch sử Gemini, nén ~70% JSONB `last_results`, bổ sung view `v_sand_open_handoffs`, `v_sand_daily_metrics`, hàm dọn tin cũ `cleanup_old_sand_messages()` và quy trình chốt đơn `open → in_progress → done`. |
| **Môi trường Tự Test, Kiểm thử tự động & Tài liệu** | Không có giao diện test cục bộ; `docker-compose.yml` thiếu mount file; `skill.md` lệch tên tool. | - **Web Giả Lập Zalo × AI (`test_local.mjs` + `zalo_simulator.html`)**: giao diện giống Zalo cá nhân thật, nhiều khách, Nhóm Nhân Viên riêng, nút **🔍 Tra Kho SP**, pill **Visual AI**, **📥 Xuất báo cáo QA (.json)**, **quản lý & cập nhật phiếu Handoff (`sand_handoffs`) + trạng thái đồng bộ Supabase**, tải/dán ảnh `Ctrl+V`.<br>- **Bộ kiểm thử tự động `tests/run_tests.mjs` (46 bài test)** kiểm tra toàn diện 33 node n8n, RAG/không dấu/tiếng Việt dễ nhầm (`đến`/`đen`, `giấy tờ`/`giày`, `quận`/`quần`, `hóa đơn đỏ`, `có trang phục`/`cổ trang`), budget slang, Smart Intake, Fast-Path, chống trùng Top 4, thứ tự tin nhắn Supabase, `memory_store.mjs` & HTTP API.<br>- Đầy đủ tài liệu: `README.md`, `HUONG_DAN_TEST.md`, `docs/ZALO_OA_MIGRATION.md`, `GEMINI.md`, `AGENTS.md`. |

---

## 2. Cơ chế Bảo vệ khi Shop dùng Gemini / AI Assistant (`GEMINI.md` & `AGENTS.md`)

Repo đã được gắn sẵn 2 file chỉ thị tại thư mục gốc là `GEMINI.md` và `AGENTS.md`:
- Khi bên shop mở dự án và hỏi Gemini (hoặc các AI assistant khác) nhờ sửa code, bật chạy Zalo thật, chạy `sync_catalog.py`, sửa bảng Supabase hay thay đổi giá/chính sách trong `data_company.md` / `skill.md`, **AI sẽ tự động hỏi xác nhận chủ shop xem có được phép làm hay không trước khi thao tác**.

---

## 3. Việc bên Shop cần làm tiếp để Test & Go-Live

1. **Test nhanh trên Web Giả Lập (An toàn 100%, không đụng Zalo thật):**
   - Mở thư mục dự án, chạy `start_test.bat` (Windows) hoặc `./start_test.sh` (macOS/Linux), truy cập `http://127.0.0.1:3456`.
   - Kiểm tra các nút test nhanh bên cột trái, gửi thử ảnh mẫu thật của shop, thử gửi ảnh chụp chat (để kiểm tra chặn ảnh xạo), thử bấm `xem thêm` và thử câu hỏi nối tiếp *"cho hỏi thêm vài mẫu giống như này đi"*.
   - Nếu muốn test **Live Gemini**: bấm **⚙️ Cài đặt AI** → chọn chế độ `Live Gemini AI` → dán Gemini API Key (mặc định đang đặt `gemini-3.5-flash-lite`, có sẵn `3.1-flash-lite`, `3.6-flash`, `3.8-flash`, `gemini-4-hydrogen` và tự fallback nếu key chưa mở model preview).
2. **Nối & Nâng cấp Database Supabase (an toàn 100%, KHÔNG mất dữ liệu cũ):**
   - Mở Supabase Dashboard → **SQL Editor** → dán lại toàn bộ file `supabase_schema.sql` hiện tại và bấm **Run** (các câu lệnh đều dùng `IF NOT EXISTS` để bổ sung cột `intake_date`, `intake_qty`, `intake_size`, `staff_note`, view thống kê `v_sand_open_handoffs` / `v_sand_daily_metrics` mà giữ nguyên dữ liệu cũ).
   - Dán `SUPABASE_URL` và **`service_role` key** (không dùng `anon` key vì bảng đã bật RLS) vào **⚙️ Cài đặt AI** (khi test) hoặc vào `docker-compose.yml` (khi chạy Docker thật — n8n cũng sẽ tự đồng bộ 2 chiều luôn).
3. **Khi đồng ý cho chạy thử trên Zalo thật (`docker-compose.yml`):**
   - Điền `STAFF_ZALO_THREAD_ID` (ID **nhóm Zalo nội bộ nhân viên**).
   - Khuyến nghị ở giai đoạn đầu: điền 1–2 nick test nội bộ vào `TEST_ALLOWED_THREAD_IDS` để kiểm thử trên Zalo thật trước khi xóa trống để mở cho toàn bộ khách.
   - Chạy `docker compose up -d --build`, vào `http://localhost:5678` → Import `sandoutfit_zalo_chatbot.json` → gắn Credential Zalo & Gemini → bật `Active`.
4. **Cập nhật kho khi đăng đồ mới lên `sandoutfit.com`:**
   - Chạy `python sync_catalog.py --with-vision`.
