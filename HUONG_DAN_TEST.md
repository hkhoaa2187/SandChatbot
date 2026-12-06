# Hướng dẫn Tự Test bằng Web Giả Lập Zalo × AI (Local Only)

> **An toàn 100%:** Web giả lập chỉ chạy cục bộ tại máy người mở (`http://127.0.0.1:3456`), **không cần tài khoản Zalo chính thức** và **không bao giờ gửi tin nhắn ra Zalo thật**.

---

## 1. Cách mở Web Giả Lập

- **Windows:** Nhấp đúp [start_test.bat](./start_test.bat).
- **macOS / Linux:** Chạy `chmod +x start_test.sh && ./start_test.sh` (hoặc `node --no-warnings test_local.mjs`).
- Mở trình duyệt tới `http://127.0.0.1:3456`.
- Muốn chạy bộ test tự động toàn hệ thống: `node --no-warnings tests/run_tests.mjs` (40 kịch bản).

---

## 2. 3 chế độ chạy trong nút **⚙️ Cài đặt AI**

1. **Offline RAG Thông minh (Mặc định — Không cần API Key):** Chạy trực tiếp trên 5.506 sản phẩm & 234 danh mục, kèm Visual Search cục bộ nhận diện ảnh 0đ.
2. **Live Gemini AI:** Dán **Gemini API Key** vào phần **⚙️ Cài đặt AI** (lưu riêng trên trình duyệt) hoặc tạo `.env.local` với `GEMINI_API_KEY=...` (đã được [.gitignore](./.gitignore) chặn không đẩy lên Git).
3. **Kết nối n8n Chat Trigger Local:** Nối thẳng vào n8n đang chạy Docker ở `localhost:5678`.

---

## 3. Các bài test quan trọng cần kiểm tra

- **Hỏi chung / Lọc 1-4 mẫu ngắn gọn + giá từng mẫu:** Bấm *"có bà ba đỏ không"* → bot trả 4 mẫu kèm tên ngắn gọn + giá thuê từng mẫu + 4 ảnh thật.
- **Phân trang (`xem thêm`):** Bấm *"xem thêm mẫu khác"* hoặc nút **Xem thêm mẫu khác →** → bot trả tiếp 4 mẫu tiếp theo không trùng mẫu cũ.
- **Thuê lẻ từng món trong set (`OUTFIT PHỐI SẴN`):** Bấm *"Xem giá set phối sẵn & thuê lẻ"* rồi hỏi *"thuê lẻ áo không lấy quần giá sao"* → bot bóc rõ giá từng món.
- **Tính tiền thuê / Phụ kiện / So sánh / Tư vấn size / Dịp múa:** Bấm 5 nút test mới ở cột trái (*Tính tiền thuê 5 bộ 5 ngày*, *Phụ kiện phối cùng mẫu này*, *So sánh mẫu 1 và 2*, *1m60 52kg mặc size gì*, *Múa Hào Khí Việt Nam mặc gì*).
- **Tra Kho Sản Phẩm trực quan:** Bấm **🔍 Tra Kho SP** trên thanh tiêu đề để lọc nhanh theo tên/SKU/danh mục/tầm giá và bấm **Test hỏi mẫu này**.
- **Test gửi ảnh (`📷` hoặc `Ctrl+V`):**
  - Theo dõi nhãn **Visual AI** ở đầu khung chat (xanh = sẵn sàng).
  - Ảnh trang phục thật → tự khớp 1-1 mẫu + giá chính xác (kể cả ở chế độ `Offline RAG`).
  - **Ảnh không phải trang phục (ảnh chụp chat Zalo, meme, giấy tờ)** → bot chặn lại nhắc gửi ảnh mẫu đồ thay vì trả bừa sản phẩm.
- **Smart Intake + Bàn giao nhân viên:** Nhắn *"mẫu này còn đồ không shop"* → bot hỏi gọn ngày lấy + số lượng + size → trả lời xong mới tự im lặng & bắn phiếu tóm tắt sang **🔔 Nhóm Nhân Viên**.
- **Nhân viên nhắn tay / Echo Guard / Quản lý Phiếu Handoff & Xuất báo cáo QA:** Mở **🛠️ Bảng NV & Debug** ở góc phải để test Auto-Mute, chống Echo, theo dõi trạng thái đồng bộ Supabase, cập nhật trạng thái phiếu chốt đơn (`Đang xử lý` / `Đã chốt`) và bấm **📥 Xuất báo cáo QA (.json)** khi cần gửi log kiểm thử.
