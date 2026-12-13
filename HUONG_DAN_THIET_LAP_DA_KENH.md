# Hướng dẫn Thiết lập Hệ thống AI Đa kênh **Sand OmniAI** (6 Nền tảng — Không dùng n8n)

> Tài liệu này hướng dẫn từng bước để chủ shop và kỹ thuật **Sand Outfit (`sandoutfit.com`)** thiết lập đúng kỹ thuật 100%, không lỗi chữ ký / không lỗi phân quyền / không xung đột Sapo Chat OmniAI cho cả **6 nền tảng**: **Zalo OA (ZOA Premium)**, **Facebook Messenger**, **Website `sandoutfit.com`**, **Shopee Seller Chat**, **TikTok for Business**, và **Zalo Cá Nhân**.

---

## 1. Tổng quan kiến trúc (Thuần Node.js — Đã xóa hoàn toàn `n8n`)

```
[Khách / Nhân viên trên 6 nền tảng]
  ├─ Facebook Messenger ──► /webhook/facebook        (connectors/facebook.mjs)
  ├─ Zalo OA (ZOA Premium)─► /webhook/zalo-oa         (connectors/zalo_oa.mjs)
  ├─ Shopee Seller Chat ───► /webhook/shopee          (connectors/shopee.mjs — cấm link ngoài)
  ├─ TikTok for Business ──► /webhook/tiktok          (connectors/tiktok.mjs — 48h & max 1 ảnh)
  ├─ Website sandoutfit ───► /api/v1/chat             (connectors/website.mjs — CORS)
  └─ Zalo Cá Nhân (zca-js) ► /webhook/zalo-personal   (connectors/zalo_personal.mjs)
                                     │
                                     ▼
                    [test_local.mjs + core_engine.mjs]
          ├─ Echo Guard & Auto-Mute 12h (khi NV nhắn tay hoặc /bot off)
          ├─ RAG 5.506 sản phẩm + Visual Search CLIP (port 3457)
          ├─ SILENT_HANDOFF (nhắc /bot on khi NV xử lý xong)
          └─ SQLite Cache + Supabase Sync (sand_conversations / sand_messages / sand_handoffs)
```

### Quy tắc an toàn mặc định
- Chế độ test cục bộ (`http://127.0.0.1:3456`) **KHÔNG gửi tin nhắn ra tài khoản khách thật**.
- Key/Token bạn nhập trong tab **`🔌 Kết nối Kênh`** trên trình duyệt chỉ lưu trong `localStorage` để kiểm tra/giả lập, tuyệt đối không tự ghi vào mã nguồn hay đẩy lên GitHub.
- Khi đưa lên chạy thật bằng biến môi trường (`.env.local` hoặc VPS), chỉ mở đúng từng kênh đã kiểm thử xong và giữ nguyên bộ lọc bảo vệ **Echo Guard**, **Auto-Mute 12h**, **Zero-Leak Handoff**.

---

## 2. Bước 0 — Chuẩn bị chạy cục bộ & Đưa Webhook lên HTTPS thật

1. **Chạy giả lập cục bộ (không cần tên miền HTTPS):**
   - Windows: mở `start_test.bat` (hoặc chạy `node --no-warnings test_local.mjs`).
   - Truy cập `http://127.0.0.1:3456`, mở tab **`🔌 Kết nối Kênh`** để kiểm tra cấu hình và bấm **🧪 Gửi Webhook giả lập** cho từng nền tảng.
2. **Khi nối vào Webhook thật (Zalo OA / Meta / Shopee / TikTok):**
   - Tất cả 4 nền tảng trên **BẮT BUỘC URL Webhook phải là HTTPS (`https://...`) có chứng chỉ SSL hợp lệ** (Meta/Zalo/Shopee/TikTok không gọi về `http://127.0.0.1`).
   - Cách triển khai khuyến nghị:
     - **Thử nghiệm nhanh từ máy tính của shop:** dùng **Cloudflare Tunnel (`cloudflared`)** trỏ domain `https://bot.sandoutfit.com` (hoặc subdomain tạm `trycloudflare.com`) về `http://127.0.0.1:3456`.
     - **Chạy vận hành 24/7:** đặt trên VPS (hoặc Cloudflare + VPS) với **Nginx / Caddy** làm Reverse Proxy SSL (`https://bot.sandoutfit.com` → `127.0.0.1:3456`).

---

## 3. Hướng dẫn Thiết lập chi tiết cho 6 Nền tảng

---

### Kênh 1: Zalo OA (`ZOA Premium / Gói Tăng trưởng & Toàn diện`)
- **Song song với Sapo OmniChat:** ✅ **ĐƯỢC.** Nhân viên cứ trực trên Sapo bình thường; bot nối song song qua Official API.
- **Độ khó lấy key:** Dễ (1–3 ngày nếu OA đã xác thực và ở gói Premium/Tăng trưởng).
- **Webhook URL:** `https://<ten-mien-cua-ban>/webhook/zalo-oa`
- **Connector:** `connectors/zalo_oa.mjs`

#### Các bước thiết lập
1. Kiểm tra OA đang ở gói **Nâng cao / Premium (ZOA)** để có quyền Official Account API v3 gửi tin CSKH.
2. Vào [developers.zalo.me](https://developers.zalo.me) → **Tạo Ứng dụng mới** → Liên kết với Zalo OA của Sand Outfit.
3. Trong mục **Official Account → Thiết lập quyền**: xin kích hoạt quyền gửi/nhận tin nhắn OA v3 & OAuth v4.
4. Vào mục **Webhook** của App → dán `https://<ten-mien>/webhook/zalo-oa` → bật đủ **4 sự kiện bắt buộc**:
   - `user_send_text` (nhận tin chữ từ khách)
   - `user_send_image` (nhận ảnh khách gửi)
   - `oa_send_text` (nhân viên gõ tay trên Sapo/Zalo OA → **kích hoạt Auto-Mute 12h** để bot nhường nhân viên)
   - `oa_send_image` (nhân viên gửi ảnh trên Sapo → **kích hoạt Auto-Mute 12h**)
5. Lấy đủ các thông số điền vào bảng **Zalo OA (ZOA)**:
   - `oaId`, `appId`, `appSecret`, `oaSecretKey`, `accessToken`, `refreshToken`.
   - Khi chạy server thật, đặt biến môi trường `SAND_ZOA_APP_ID` và `SAND_ZOA_SECRET_KEY`.

#### Lưu ý kỹ thuật quan trọng (tránh lỗi)
- **Công thức chữ ký `X-ZEvent-Signature`:** Zalo tính `mac = "mac=" + sha256(appId + rawBody + timestamp + oaSecretKey)`. Backend bắt buộc băm nguyên **raw JSON string** nhận được, không stringify lại JSON (đã xử lý sẵn trong `test_local.mjs` + `connectors/zalo_oa.mjs`).
- **Quy tắc trả `200 OK` dưới 2 giây:** Nếu server trả chậm quá 2 giây, Zalo OA coi như lỗi và **gửi lại webhook nhiều lần**. Route `POST /webhook/zalo-oa` đã thiết kế trả `200 OK` ngay lập tức (`~1–5ms`), sau đó mới chạy AI & gửi phản hồi bất đồng bộ.
- **Access Token hết hạn sau 25 giờ & Refresh Token dùng 1 lần:** Mỗi lần gọi OAuth v4 làm mới, Zalo cấp `access_token` mới (25h) + `refresh_token` mới và **hủy ngay `refresh_token` cũ**. Connector `connectors/zalo_oa.mjs` dùng khóa đơn luồng (`refreshInFlight` mutex) để tránh 2 tin nhắn đến cùng lúc cùng gọi refresh gây mất token.

---

### Kênh 2: Facebook Messenger (`Meta Graph API`)
- **Song song với Sapo OmniChat:** ✅ **ĐƯỢC.** Sapo và Bot cùng lắng nghe webhook độc lập từ Meta.
- **Độ khó lấy key:** Trung bình (1–2 tuần để Meta duyệt `pages_messaging`; trong lúc chờ duyệt chỉ test được với nick Admin/Tester trong App).
- **Webhook URL:** `https://<ten-mien-cua-ban>/webhook/facebook`
- **Connector:** `connectors/facebook.mjs`

#### Các bước thiết lập
1. Vào [developers.facebook.com](https://developers.facebook.com) → tạo App loại **Business** → thêm sản phẩm **Messenger**.
2. Trong **Messenger → Access Tokens**: nối Fanpage của Sand Outfit để sinh **`pageAccessToken`** dài hạn và lấy **`pageId`**.
3. Lấy **`appSecret`** tại **App Settings → Basic**. Đặt một chuỗi **`verifyToken`** bí mật tự chọn (ví dụ `sand_fb_verify_2026`, khai báo biến `SAND_FB_VERIFY_TOKEN` và `SAND_FB_APP_SECRET` trên server).
4. Trong mục **Webhooks**: nhập Callback URL `https://<ten-mien>/webhook/facebook` và Verify Token vừa đặt. Meta sẽ gửi request `GET` có `hub.challenge` — server tự trả lại chuẩn xác.
5. **Subscribe** đủ 2 trường sự kiện:
   - `messages`: tin nhắn/ảnh từ khách.
   - `message_echoes`: phát hiện khi nhân viên gõ tay trả lời từ Page / Meta Business Suite / Sapo → kích hoạt **Auto-Mute 12h**.
   - *(Lưu ý: `connectors/facebook.mjs` tự động bỏ qua `delivery`/`read`/`reaction`, tự bỏ qua **Bot Self-Echo** theo `mid` + `SAND_FB_APP_ID` để bot không tự khóa chính mình, tự tải ảnh khách gửi từ CDN Facebook về chạy Visual Search, và tự cắt đoạn tin `<= 1.900` ký tự).*
6. **Điền vào `.env.local` (copy từ `.env.example`) và chạy test an toàn 2 lớp:**
   - Copy `.env.example` → `.env.local`, điền `SAND_FB_PAGE_ID`, `SAND_FB_PAGE_ACCESS_TOKEN`, `SAND_FB_APP_SECRET`, `SAND_FB_VERIFY_TOKEN`, `SAND_FB_APP_ID`.
   - Khởi động lại server, mở tab **Kết nối Kênh → Facebook Messenger** bấm **Kiểm tra cấu hình** để test Token trực tiếp với Meta Graph API (`/v21.0/me`).
   - Khi muốn bot trả lời thật: bật `SAND_FB_LIVE_SEND=true` và điền `SAND_FB_ALLOWED_PSIDS=<PSID nick test>` để test riêng nick của shop trước; ổn định 100% mới xóa `SAND_FB_ALLOWED_PSIDS` để mở cho toàn bộ khách.
6. Nộp **App Review** cho quyền **`pages_messaging`** (quay video minh họa luồng CSKH tự động) để bot trả lời được mọi khách hàng thật.

---

### Kênh 3: Website `sandoutfit.com` (`Chat Widget API`)
- **Song song với Sapo OmniChat:** ✅ **ĐƯỢC.** Tự chủ 100%, không phụ thuộc bên thứ ba nào.
- **Độ khó lấy key:** ⭐ **Rất dễ** (0 ngày duyệt — gắn mã là chạy ngay).
- **Endpoint API:** `https://<ten-mien-cua-ban>/api/v1/chat`
- **Connector:** `connectors/website.mjs`

#### Các bước thiết lập
1. Copy đoạn mã `<script>` hiển thị sẵn trong tab **`🔌 Kết nối Kênh → Website sandoutfit.com`** của Sand OmniAI (trỏ `endpoint` về `https://<ten-mien>/api/v1/chat`).
2. Dán vào phần Footer / Theme HTML của website `sandoutfit.com` (Haravan / Sapo Web).
3. **Lưu ý CORS khi lên live:** Server đã hỗ trợ sẵn `OPTIONS /api/v1/chat` và header `Access-Control-Allow-Origin`. Khi chạy production, đặt biến môi trường `SAND_WIDGET_ALLOWED_ORIGIN=https://sandoutfit.com` để chỉ website của shop gọi được endpoint này.

---

### Kênh 4: Shopee Seller Chat (`Shopee Open Platform`)
- **Song song với Sapo OmniChat:** ✅ **ĐƯỢC** (sau khi Shopee duyệt App).
- **Độ khó lấy key:** Khó (cần xác minh doanh nghiệp KYC + 2–4 tuần duyệt Shopee Partner App).
- **Webhook URL:** `https://<ten-mien-cua-ban>/webhook/shopee`
- **Connector:** `connectors/shopee.mjs`

#### Các bước thiết lập
1. Đăng ký tại [open.shopee.com](https://open.shopee.com) → hoàn tất **KYC Doanh nghiệp** (GPKD + thông tin người đại diện).
2. Tạo App loại **Seller In-House App** → xin quyền **Seller Chat API (`v2.sellerchat.send_message`)** → lấy **`partnerId`** và **`partnerKey`**.
3. Vào **Push Mechanism** của App → cấu hình Webhook URL `https://<ten-mien>/webhook/shopee` → bật sự kiện **`webchat_push`**.
4. Dùng luồng OAuth ủy quyền gian hàng Sand Outfit (`shopId`) để nhận **`accessToken`**. Trên server thật cấu hình `SAND_SHOPEE_PARTNER_KEY` để verify chữ ký `Authorization = HMAC-SHA256(url + "|" + rawBody, partnerKey)`.

#### ⚠️ 2 Lưu ý SỐNG CÒN trên Shopee (Bắt buộc nhớ!)
1. **LUẬT CẤM LINK NGOÀI SÀN:** Shopee khóa hoặc phạt nặng shop gửi URL website ngoài (`sandoutfit.com`) trong chat. `Sand OmniAI` đã **khóa cứng `allowExternalLinks: false`** cho kênh Shopee ở cả 2 lớp (`core_engine.mjs` + `connectors/shopee.mjs`) để **cắt sạch 100% đường link ngoài sàn**, chỉ giữ lại tên mẫu + giá thuê + ảnh sản phẩm gửi qua Shopee Chat.
2. **TẮT "Chat Distribution" (Phân bổ chat tài khoản phụ):** Nếu shop đang bật chia chat tự động theo tài khoản phụ trong Shopee Seller Center, Open API `v2.sellerchat.send_message` có thể bị chặn với lỗi **`shop_bound_subaccount`**. Cần tắt mục này nếu để AI trả lời trực tiếp qua API.

---

### Kênh 5: TikTok for Business (`Business Messaging API`)
- **Song song với Sapo OmniChat:** ✅ **ĐƯỢC** (sau khi TikTok duyệt App).
- **Độ khó lấy key:** Khó (2–4 tuần xét duyệt Business Messaging API).
- **Webhook URL:** `https://<ten-mien-cua-ban>/webhook/tiktok`
- **Connector:** `connectors/tiktok.mjs`

#### Các bước thiết lập
1. Đăng ký app tại [developers.tiktok.com](https://developers.tiktok.com) gắn với tài khoản TikTok Business của Sand Outfit (`businessAccountId`).
2. Xin cấp quyền **Business Messaging API** → lấy **`clientKey`**, **`clientSecret`**, **`accessToken`**.
3. Khai báo Webhook URL `https://<ten-mien>/webhook/tiktok`.
4. **Giới hạn nền tảng:**
   - Chỉ trả lời được trong **cửa sổ 48 giờ** kể từ tin nhắn gần nhất của khách (`within48hWindow`).
   - API gửi ảnh của TikTok chỉ hỗ trợ **tối đa 1 ảnh / 1 tin nhắn** (`maxImages: 1`). Connector đã tự động cắt đúng giới hạn này.

---

### Kênh 6: Zalo Cá Nhân (`zca-js` / Zalo Web Session)
- **Song song với Sapo OmniChat:** ❌ **KHÔNG ĐƯỢC trên cùng một tài khoản Zalo cá nhân!**
- **Lý do kỹ thuật:** Zalo cá nhân chỉ cho phép **duy nhất 1 phiên Zalo Web** hoạt động tại một thời điểm. Nếu nối tài khoản Zalo cá nhân đang chạy trên Sapo sang `Cookie + IMEI + User-Agent` của bot riêng, thì **Zalo đó trên Sapo sẽ bị đăng xuất (out)** ngay lập tức.
- **Webhook / Adapter:** `/webhook/zalo-personal` (`connectors/zalo_personal.mjs`).

#### Khi nào mới nên dùng kênh này?
- Khi shop dùng **1 số Zalo phụ riêng** không gắn vào Sapo, **HOẶC** khi shop đã sẵn sàng ngắt hẳn kênh Zalo cá nhân khỏi Sapo để chạy hoàn toàn trên hệ thống riêng.
- **Trong giai đoạn thử nghiệm:** luôn điền `allowedThreadIds` (danh sách ID nick nội bộ test) để không trả lời nhầm khách thật.

---

## 4. Bộ 16 Nhãn Màu (Tags) Vận Hành Trong Giao Diện **Sand OmniAI**

Thanh **16 nhãn màu** nằm ngay dưới khung chat của tab **`💬 Hội thoại`**, dùng để gắn/gỡ 1 chạm và lọc hội thoại ở cột trái giống hệt quy trình trên Sapo Chat OmniAI:

| Hàng 1 (Xử lý đơn & Kho) | Ý nghĩa / Khi nào gắn | Hàng 2 (Thanh toán, Giao nhận & Sản xuất) | Ý nghĩa / Khi nào gắn |
|---|---|---|---|
| **Follow chốt đơn** | Khách đang cân nhắc mẫu/giá, cần nhắn lại bám đơn | **Vietcom Bank** | Khách hẹn chuyển khoản qua VCB / đối soát CK |
| **Chờ CK cọc** | Đã báo số tiền cọc 50%, chờ khách gửi bill | **Đợi Xuất HĐ** | Khách yêu cầu hóa đơn VAT 5% (đã lấy MST + email) |
| **Chờ book ship** | Đã đủ đồ & size, chờ đặt Grab/AhaMove/đơn vị ship | **Đơn Website** | Hội thoại đến từ widget trên `sandoutfit.com` |
| **Chờ kiểm kho** | Có câu hỏi tồn kho / giữ lịch chờ kho kiểm tra | **Ship Tỉnh** | Khách ở ngoại tỉnh (Hà Nội, Bình Dương, Đà Nẵng...) |
| **Gấp giao hôm nay** | Đơn diễn gấp trong ngày hoặc giao hỏa tốc ngay | **Hoa Hồng** | Đơn cộng tác viên / giới thiệu / chiết khấu đối tác |
| **Xác nhận ship** | Đã book ship hoặc đang trên đường giao cho khách | **Bán** | Khách hỏi mua đứt sản phẩm (không phải thuê) |
| **Chờ hoàn TC** | Khách đã trả đồ, chờ kiểm đồ & hoàn tiền thế chân | **Số lượng nhiều** | Đơn đoàn / lớp / công ty đặt số lượng lớn |
| **My follow** | Hội thoại nhân viên đang tự nhận theo dõi riêng | **Xưởng may theo mẫu** | Yêu cầu đặt may riêng hoặc may đo từ 10 bộ trở lên |

---

## 5. Checklist Kiểm tra Trước Khi Vận Hành Thật & Xử lý Lỗi Thường Gặp

| Lỗi / Tình huống | Nguyên nhân gốc | Cách kiểm tra & khắc phục |
|---|---|---|
| Zalo OA báo **Timeout / Gửi lặp nhiều lần** | Server không trả `200 OK` trong 2 giây | Đảm bảo route `/webhook/zalo-oa` trả HTTP 200 trước khi xử lý AI (đã cài sẵn) |
| Zalo OA báo **`Invalid signature`** | Parse JSON rồi stringify lại trước khi hash | Phải băm trên `rawBody` thô đúng thứ tự `appId + rawBody + timestamp + oaSecretKey` |
| Facebook không nhận **Verify Webhook** | Sai `SAND_FB_VERIFY_TOKEN` hoặc URL không HTTPS | Kiểm tra biến môi trường khớp với ô Verify Token trên Meta App |
| Shopee báo **`shop_bound_subaccount`** | Shop đang bật Chat Distribution cho tài khoản phụ | Tắt "Phân bổ chat tài khoản phụ" trong Shopee Seller Center |
| Shopee bị cảnh báo / khóa vì **link ngoài** | Gửi `https://sandoutfit.com/...` qua chat Shopee | Đảm bảo kênh Shopee luôn chạy qua `connectors/shopee.mjs` (`allowExternalLinks: false`) |
| Widget Website báo **lỗi CORS** | Trình duyệt chặn gọi từ `sandoutfit.com` sang domain bot | Đặt `SAND_WIDGET_ALLOWED_ORIGIN=https://sandoutfit.com` hoặc kiểm tra `OPTIONS /api/v1/chat` |
| Khách nhắn mà **bot im lặng** | Phiên đang bị Auto-Mute 12h hoặc `SILENT_HANDOFF` | Kiểm tra huy hiệu trạng thái trên header; bấm **`/bot on`** khi nhân viên xong việc |

---

## 6. Đề xuất Mở rộng Database Supabase cho Đa kênh *(Chờ chủ shop quyết định)*

### Trạng thái hiện tại (Chưa đụng vào Supabase thật)
- Hiện tại hệ thống đã lưu được tên kênh (`channel`) và tên trang (`pageLabel`) bên trong cột JSONB `query_context` của bảng `sand_conversations` và `meta` của `sand_messages`, nên **chạy ổn định ngay trên schema Supabase cũ mà chưa cần chạy thêm SQL**.
- Tuy nhiên, nếu shop quyết định **dùng Sand OmniAI lâu dài thay thế Sapo** và muốn lọc hội thoại/báo cáo từng nền tảng + đồng bộ **bộ 16 nhãn màu** giữa nhiều máy tính của nhân viên, shop có thể xem xét chạy thêm đoạn SQL idempotent dưới đây trong **Supabase Dashboard → SQL Editor** *(tuyệt đối không xóa hay mất dữ liệu cũ)*:

```sql
-- 1. Thêm cột nền tảng, trang và bộ nhãn màu cho bảng hội thoại
alter table public.sand_conversations add column if not exists channel text not null default 'zalo_oa';
alter table public.sand_conversations add column if not exists page_id text default '';
alter table public.sand_conversations add column if not exists page_label text default '';
alter table public.sand_conversations add column if not exists tags jsonb not null default '[]'::jsonb;

create index if not exists idx_sand_conversations_channel_updated
  on public.sand_conversations (channel, updated_at desc);

-- 2. Thêm cột kênh nguồn cho lịch sử tin nhắn & phiếu bàn giao nhân viên
alter table public.sand_messages add column if not exists channel text not null default 'zalo_oa';
alter table public.sand_messages add column if not exists page_id text default '';

alter table public.sand_handoffs add column if not exists channel text not null default 'zalo_oa';
alter table public.sand_handoffs add column if not exists page_id text default '';
alter table public.sand_handoffs add column if not exists page_label text default '';

-- 3. View thống kê số lượng tin nhắn & khách theo từng nền tảng mỗi ngày
create or replace view public.v_sand_channel_metrics as
select
  date_trunc('day', created_at)::date as day,
  channel,
  count(*) filter (where role = 'user') as customer_messages,
  count(*) filter (where role = 'model') as bot_replies,
  count(distinct thread_id) as unique_customers
from public.sand_messages
group by 1, 2
order by 1 desc, 2 asc;
```

> **Ghi chú:** Khi nào bên shop đồng ý triển khai phần DB này trên Supabase thật, kỹ thuật sẽ cập nhật đồng bộ sang [supabase_schema.sql](supabase_schema.sql) và [memory_store.mjs](memory_store.mjs) (có kèm cơ chế fallback an toàn).

