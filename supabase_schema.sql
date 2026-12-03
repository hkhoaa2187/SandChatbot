-- ============================================================================
-- Sand Outfit Zalo Chatbot — Schema PostgreSQL trên Supabase
-- Hướng dẫn: Copy toàn bộ file này -> Mở Supabase Dashboard -> SQL Editor -> Run
-- ============================================================================

-- 1. Lưu trạng thái hội thoại & bộ nhớ sản phẩm đang xem của từng khách Zalo
create table if not exists public.sand_conversations (
  thread_id text primary key,
  sender_name text default '',
  active_sku text default '',
  active_product jsonb default null,
  last_results jsonb default '[]'::jsonb,
  page_offset integer default 0,
  query_context jsonb default '{}'::jsonb,
  pending_handoff jsonb default null,
  muted_info jsonb default null,
  updated_at timestamptz not null default now()
);

-- 2. Lưu lịch sử tin nhắn đầy đủ (bao gồm cả Fast-Path & gửi ảnh) để AI Agent có trí nhớ liên tục
create table if not exists public.sand_messages (
  id bigserial primary key,
  thread_id text not null,
  role text not null check (role in ('user', 'model', 'staff', 'system')),
  content text not null default '',
  image_urls jsonb default '[]'::jsonb,
  meta jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_sand_messages_thread_ts
  on public.sand_messages (thread_id, created_at desc);

-- 3. Bảng theo dõi các ca SILENT_HANDOFF để nhân viên shop kiểm tra lịch kho & chốt đơn
create table if not exists public.sand_handoffs (
  id bigserial primary key,
  thread_id text not null,
  sender_name text default '',
  active_sku text default '',
  sample_summary text default '',
  customer_request text not null default '',
  status text not null default 'open' check (status in ('open', 'in_progress', 'done')),
  created_at timestamptz not null default now()
);

create index if not exists idx_sand_handoffs_status_ts
  on public.sand_handoffs (status, created_at desc);

-- Bật RLS an toàn (Backend / n8n sử dụng service_role key sẽ toàn quyền đọc/ghi)
alter table public.sand_conversations enable row level security;
alter table public.sand_messages enable row level security;
alter table public.sand_handoffs enable row level security;
