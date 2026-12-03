# Hướng dẫn Nâng cấp lên Zalo OA (Zalo Official Account)

> **Lưu ý:** Theo quy tắc trong [GEMINI.md](../GEMINI.md), mọi thay đổi liên quan đến chuyển đổi từ Zalo cá nhân sang **Zalo OA** (có phát sinh chi phí gói OA, webhook công khai HTTPS và cấu trúc nhóm nhân viên) **cần chủ shop xác nhận trước khi thực hiện**.

Tài liệu này giúp đội kỹ thuật bên shop hiểu rõ vì sao workflow [sandoutfit_zalo_chatbot.json](../sandoutfit_zalo_chatbot.json) đã được thiết kế sẵn sàng 90% cho Zalo OA và cần chỉnh những điểm nào khi nâng cấp.

---

## 1. Phần KHÔNG cần sửa (Giữ nguyên 100%)

Toàn bộ phần não bộ xử lý nghiệp vụ Sand Outfit hoạt động độc lập với kênh Zalo:
1. **Lọc sản phẩm & RAG (`Lọc Sản Phẩm Thông Minh (Pre-filter)`)**: toàn bộ tìm kiếm 3 tầng, phân trang `xem thêm`, tính tiền thuê nhiều ngày (`PRICE_QUOTE_CALCULATOR`), gợi ý phụ kiện (`ACCESSORY_CROSS_SELL`), so sánh mẫu (`COMPARE_TOPK`), tư vấn size (`SIZE_ADVISOR`), Smart Intake đều giữ nguyên.
2. **Visual Vector Search (`visual_search.py` + `sandoutfit_visual_embeddings.npz`)**: API HTTP cục bộ không phụ thuộc loại tài khoản Zalo.
3. **Trí nhớ SQLite / Supabase (`memory_store.mjs` + `supabase_schema.sql`)**: sử dụng `thread_id` (lúc lên OA sẽ truyền `user_id` của khách trên OA).

---

## 2. Điểm đã chuẩn bị sẵn trong `Tách ảnh sản phẩm`

Node **`Tách ảnh sản phẩm`** trong workflow n8n đã xuất sẵn trường **`quickActions`** chứa các nút chọn nhanh cho từng sản phẩm trả về:
```json
[
  { "label": "Chọn 1", "text": "1" },
  { "label": "Chọn 2", "text": "2" },
  { "label": "Xem thêm mẫu khác →", "text": "xem thêm" }
]
```
Khi dùng Zalo OA (hỗ trợ tin nhắn tương tác / nút bấm nhanh hoặc gửi nhiều ảnh chuẩn API `oa/message/cs`), bạn chỉ cần map mảng `quickActions` này sang payload `buttons` hoặc `list` của Zalo OA.

---

## 3. Các điểm cần thay khi chuyển sang Zalo OA

| Thành phần hiện tại (Zalo cá nhân) | Thành phần thay thế khi dùng Zalo OA | Ghi chú |
| :--- | :--- | :--- |
| **`Zalo Message Trigger`** (node cộng đồng) | **`Webhook` node (POST)** nhận sự kiện từ Zalo OA (`event_name: user_send_text`, `user_send_image`) | Cần domain HTTPS (Cloudflare Tunnel / Reverse Proxy) và cấu hình `OA Secret Key` để xác thực chữ ký X-ZEvent-Signature. |
| **`Zalo Send Message` / `Zalo Send Image`** | **`HTTP Request`** gọi `https://openapi.zalo.me/v3.0/oa/message/cs` với header `access_token` | Ảnh đính kèm gửi qua `attachment.payload.elements` hoặc upload media qua OA API trước khi gửi. |
| **`STAFF_ZALO_THREAD_ID` (Nhóm nội bộ trên Zalo cá nhân)** | Kênh báo nhân viên mới: **Nhóm Telegram / Slack / Webhook nội bộ** hoặc tài khoản Zalo nhân viên đã follow OA | Lý do: API Zalo OA không cho bot tự nhắn vào một nhóm Zalo cá nhân bất kỳ. Giải pháp phổ biến nhất là đẩy `SILENT_HANDOFF` về bảng `sand_handoffs` trên Supabase kết hợp webhook thông báo cho nhân viên. |
| **Echo Guard (`isSelf`)** | Kiểm tra `event_name === 'oa_send_text'` hoặc webhook nhân viên nhắn từ trang OA Dashboard | Khi nhân viên trả lời từ Zalo OA Chat Dashboard, webhook `oa_send_text` gửi về vẫn có thể kích hoạt cơ chế **Auto-Mute 12h** y hệt hiện tại. |
| **Quản lý `access_token` OA** | Scheduled workflow trong n8n (chạy mỗi 20 giờ) dùng `refresh_token` để đổi `access_token` mới từ `https://oauth.zaloapp.com/v4/oa/access_token` | Lưu token vào n8n Credential / Supabase / `.env`. |

---

## 4. Quy trình chuyển đổi khuyến nghị (Không gián đoạn)

1. Giữ nguyên hệ thống Zalo cá nhân hiện tại chạy bình thường.
2. Nhân bản workflow [sandoutfit_zalo_chatbot.json](../sandoutfit_zalo_chatbot.json) thành `sandoutfit_zalo_oa.json`.
3. Thay 2 đầu vào/ra (`Zalo Message Trigger` → Webhook OA, `Zalo Send Message/Image` → HTTP Request OA, `Soạn thông báo nhân viên` → Telegram/Supabase Alert).
4. Test kỹ từng loại sự kiện (`user_send_text`, `user_send_image`, `oa_send_text` để verify Auto-Mute) trên một OA Sandbox trước khi chuyển traffic thật.
