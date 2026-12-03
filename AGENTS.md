# AGENTS.md — Quy tắc an toàn dành cho mọi AI Coding Assistant (Gemini, Cursor, Codex, Claude)

Đọc và tuân thủ đầy đủ chỉ thị trong `GEMINI.md`:

- **LUÔN HỎI XÁC NHẬN CHỦ SHOP TRƯỚC KHI LÀM** đối với mọi yêu cầu liên quan đến:
  1. Bật hoặc thay đổi cấu hình chạy **Zalo thật / Zalo OA** (`docker-compose.yml`, `TEST_ALLOWED_THREAD_IDS`, `STAFF_ZALO_THREAD_ID`, workflow `sandoutfit_zalo_chatbot.json`).
  2. Chạy đồng bộ ghi đè kho (`sync_catalog.py`, `build_visual_index.py`) hoặc sửa chính sách/giá/kịch bản (`data_company.md`, `skill.md`).
  3. Chạy câu lệnh SQL / sửa bảng / xóa dữ liệu trên **Supabase thật** (`supabase_schema.sql`, `memory_store.mjs`).
  4. Tắt hoặc nới lỏng các cơ chế bảo vệ (`Echo Guard`, `Auto-Mute 12h`, `Non-Outfit Gate`, `SILENT_HANDOFF`) hay thay đổi model/API trả phí.
- Không tiết lộ API keys, Supabase keys, `threadId` cá nhân; giữ nguyên danh sách chặn trong `.gitignore`.
- Với mọi thử nghiệm mới, ưu tiên test trên Web Giả Lập cục bộ (`http://127.0.0.1:3456`) và chạy bộ kiểm thử trước khi đề xuất đưa lên vận hành.
