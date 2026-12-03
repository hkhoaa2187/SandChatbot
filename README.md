# Sand Outfit — Chatbot Zalo AI (Haravan RAG + Visual Search)

> **Lưu ý vận hành & AI Assistant:** Trước khi bật bot lên Zalo thật, sửa chính sách/giá, chạy đồng bộ kho hoặc sửa database Supabase, vui lòng đọc [BAN_GIAO_VA_CHANGELOG.md](./BAN_GIAO_VA_CHANGELOG.md) và quy tắc xác nhận chủ shop tại [GEMINI.md](./GEMINI.md) / [AGENTS.md](./AGENTS.md).

Hệ thống chatbot tư vấn cho thuê trang phục **Sand Outfit** (`sandoutfit.com`) tích hợp sẵn:
- **Kho dữ liệu đồng bộ trực tiếp từ Haravan (`sandoutfit.com`):** 5.506 sản phẩm + 234 danh mục, tách rõ giá thuê món chính / thuê lẻ từng phần trong set (`OUTFIT PHỐI SẴN`) / giá mua tham khảo.
- **Nhận diện ảnh 2 tầng (Visual Vector Search + Gemini Vision):**
  - Tự động nhận diện ảnh khách gửi (hỗ trợ cả chế độ **Offline RAG 0đ** lẫn **Live Gemini AI**).
  - **Chặn ảnh không phải trang phục ("ảnh xạo"):** ảnh chụp màn hình đoạn chat, meme, hóa đơn, phong cảnh sẽ bị chặn ngay để không trả nhầm mẫu đồ.
- **Trải nghiệm Zalo tối ưu 3 tầng + Chọn số `1-4` + Phân trang `Xem thêm`:**
  - Hiển thị tên ngắn gọn + giá thuê từng mẫu (`1. Bà Ba Nữ Gấm Thọ Đỏ — 150k`).
  - Khách nhắn **`xem thêm`** để lướt tiếp lô 4 mẫu kế tiếp không trùng lặp.
  - Hỗ trợ **Smart Intake**: khi khách hỏi *"còn đồ không / giữ lịch"*, bot tự hỏi gọn 1 câu xin **ngày lấy + số lượng + size** trước khi đẩy `SILENT_HANDOFF` sang Nhóm Nhân Viên.
- **Web Giả Lập Zalo × AI chạy cục bộ (`http://127.0.0.1:3456`):** Chủ shop và team test thoải mái mà **không cần đăng nhập tài khoản Zalo thật**.

---

## 1. Cấu trúc thư mục

- [test_local.mjs](file:///c:/Users/Admin/Pictures/SandChatbot-main/test_local.mjs) + [zalo_simulator.html](file:///c:/Users/Admin/Pictures/SandChatbot-main/zalo_simulator.html): Web giả lập Zalo × AI chạy local (`Node.js` thuần, không cần `npm install`).
- [visual_search.py](file:///c:/Users/Admin/Pictures/SandChatbot-main/visual_search.py) + [sandoutfit_visual_embeddings.npz](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_visual_embeddings.npz): Dịch vụ tìm kiếm hình ảnh đa góc bằng `MobileNetV2 + HSV48 + dHash`.
- [sync_catalog.py](file:///c:/Users/Admin/Pictures/SandChatbot-main/sync_catalog.py) + [build_visual_index.py](file:///c:/Users/Admin/Pictures/SandChatbot-main/build_visual_index.py): Công cụ đồng bộ 100% kho đồ & ảnh mới từ `sandoutfit.com`.
- [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json): Workflow n8n sẵn sàng import chạy Zalo thật.
- [sandoutfit_rag_index.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_rag_index.json), [collections_map.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/collections_map.json), [rag_attributes_taxonomy.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/rag_attributes_taxonomy.json): Kho dữ liệu RAG đã làm sạch.
- [skill.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/skill.md) & [data_company.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/data_company.md): Kịch bản tư vấn & chính sách cửa hàng (giờ mở cửa, cọc, thế chân, ship, VAT 5%).
- `data_raw/`: Thư mục lưu dữ liệu thô gốc và [AUDIT_TIEN_DO.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/data_raw/AUDIT_TIEN_DO.md).

---

## 2. Cách chạy Web Giả Lập để Test (Không cần Zalo / Docker)

**Yêu cầu:** Cài sẵn `Node.js` (v18+) và `Python 3.10+` (nếu dùng Visual Search cục bộ).

- **Windows:** Nhấp đúp [start_test.bat](file:///c:/Users/Admin/Pictures/SandChatbot-main/start_test.bat)
- **macOS / Linux:**
  ```bash
  chmod +x start_test.sh && ./start_test.sh
  ```
Sau đó mở trình duyệt tại **`http://127.0.0.1:3456`**. Xem hướng dẫn chi tiết từng kịch bản test tại [HUONG_DAN_TEST.md](file:///c:/Users/Admin/Pictures/SandChatbot-main/HUONG_DAN_TEST.md).

---

## 3. Cập nhật khi Shop thêm mẫu mới lên `sandoutfit.com`

Chủ shop chỉ cần chạy 1 lệnh duy nhất để kéo toàn bộ sản phẩm + ảnh + giá mới về bot và tự cập nhật chỉ mục ảnh mới:

```bash
python sync_catalog.py --with-vision
```

---

## 4. Kết nối Database Supabase (Trí nhớ dài hạn & Bảng chốt đơn cho Shop)

Mặc định web giả lập tự lưu trí nhớ hội thoại cục bộ bằng **SQLite (`sandoutfit_memory.db`)**. Khi shop muốn lưu dữ liệu tập trung trên cloud (xem lịch sử chat, mẫu khách đang hỏi, danh sách `SILENT_HANDOFF` cần nhân viên chốt):

1. Tạo project miễn phí trên [Supabase](https://supabase.com), mở **SQL Editor**, copy toàn bộ nội dung file [supabase_schema.sql](file:///c:/Users/Admin/Pictures/SandChatbot-main/supabase_schema.sql) và bấm **Run** để tạo 3 bảng (`sand_conversations`, `sand_messages`, `sand_handoffs`).
2. Copy **Project URL** (`https://xxxx.supabase.co`) và **`service_role` key** (hoặc `anon` key nếu tắt RLS).
3. Dán vào `.env.local` (`SUPABASE_URL=...`, `SUPABASE_SERVICE_ROLE_KEY=...`), hoặc dán trực tiếp trong nút **⚙️ Cài đặt AI** trên Web Giả Lập / biến môi trường trong [docker-compose.yml](file:///c:/Users/Admin/Pictures/SandChatbot-main/docker-compose.yml).

---

## 5. Triển khai chạy Zalo thật trên Docker n8n

1. Mở [docker-compose.yml](file:///c:/Users/Admin/Pictures/SandChatbot-main/docker-compose.yml), điền `STAFF_ZALO_THREAD_ID` (Thread ID nhóm Zalo nội bộ nhân viên nhận tin `SILENT_HANDOFF`).
2. Chạy Docker (gồm cả `n8n` + `visual-search`):
   ```bash
   docker compose up -d --build
   ```
3. Mở `http://localhost:5678`, **Import from File** → chọn [sandoutfit_zalo_chatbot.json](file:///c:/Users/Admin/Pictures/SandChatbot-main/sandoutfit_zalo_chatbot.json), gắn Credential Zalo cá nhân + Google Gemini API Key rồi bật **Active**.

> **Lưu ý khi nâng cấp lên Zalo OA sau này:** Toàn bộ 90% luồng RAG / Visual Search / Smart Intake không cần sửa; đầu ra node `Tách ảnh sản phẩm` đã xuất sẵn `quickActions` để gắn sang Webhook + API Zalo OA rất nhanh.
