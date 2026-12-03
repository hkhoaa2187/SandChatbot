# QUY TẮC BẮT BUỘC DÀNH CHO GEMINI / AI ASSISTANT (SAND OUTFIT)

> **CHỈ THỊ HỆ THỐNG KHI LÀM VIỆC TRÊN REPO NÀY:**
> Bạn đang làm việc trên mã nguồn Chatbot Zalo & RAG sản phẩm của **Sand Outfit** (`sandoutfit.com`). Người trực tiếp sử dụng repo này bên phía cửa hàng có thể không rành kỹ thuật hoặc đang cần kiểm soát chặt vận hành thực tế.

## 1. Quy tắc Hỏi Xác Nhận Chủ Shop Trước Khi Thực Hiện
**BẮT BUỘC** phải dừng lại và hỏi rõ **người đại diện / chủ shop Sand Outfit** (*"Cái này bên shop có cho phép làm không ạ? / Xác nhận giúp em trước khi thực hiện..."*) **TRƯỚC KHI** làm bất kỳ hành động nào sau đây:

1. **Tác động lên Zalo thật & khách hàng thật:**
   - Kích hoạt `Active` workflow n8n nối vào tài khoản Zalo cá nhân/Zalo OA thật, hoặc bỏ giới hạn `TEST_ALLOWED_THREAD_IDS` trong `docker-compose.yml`.
   - Cấu hình hoặc thay đổi `STAFF_ZALO_THREAD_ID` (nhóm Zalo nội bộ nhân viên nhận `SILENT_HANDOFF`).
   - Chỉnh sửa hoặc tắt các lớp bảo vệ an toàn: **Echo Guard (`selfListen`)**, **Auto-Mute 12h**, **Zero-Leak Handoff (`Có nhóm nhân viên hợp lệ?`)**, hoặc **Non-Outfit Gate** (chặn ảnh không phải trang phục).
2. **Thay đổi dữ liệu giá, chính sách & kịch bản tư vấn:**
   - Sửa bảng giá, thời gian thuê 3 ngày, tiền cọc 50%, phụ thu 30%, chính sách VAT 5%, điều kiện may đo `>= 10` bộ trong `data_company.md` hoặc `skill.md`.
   - Chạy ghi đè kho sản phẩm (`python sync_catalog.py`) hoặc cập nhật vector nhận diện ảnh (`build_visual_index.py`).
3. **Thay đổi Database Supabase & Hạ tầng / API trả phí:**
   - Chạy SQL (`supabase_schema.sql`), sửa/xóa dữ liệu bảng `sand_conversations`, `sand_messages`, `sand_handoffs`, hoặc thay đổi `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`.
   - Đổi model Gemini (`gemini-3.5-flash-lite`, `gemini-3.6-flash`, `gemini-3.8-flash`, `gemini-4-hydrogen`...), thay đổi API key, hoặc thay đổi cổng / cấu hình `docker-compose.yml`.
   - Chuyển đổi kiến trúc từ Zalo cá nhân sang **Zalo OA** (có phát sinh chi phí gói OA và thay đổi luồng báo nhân viên).

## 2. Quy tắc Bảo mật & Dữ liệu
- **TUYỆT ĐỐI KHÔNG** commit hoặc in ra màn hình các thông tin nhạy cảm: `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, file `.env*`, `bot_state*.json`, `sandoutfit_memory.db*`, hoặc `threadId` khách hàng thật.
- Khi người bên shop chỉ muốn **test thử** → ưu tiên hướng dẫn chạy Web Giả Lập cục bộ (`http://127.0.0.1:3456` qua `start_test.bat` / `start_test.sh`) vì hoàn toàn không gửi tin ra Zalo thật.
- Tham khảo lịch sử nâng cấp chi tiết tại `BAN_GIAO_VA_CHANGELOG.md` và `README.md`.
