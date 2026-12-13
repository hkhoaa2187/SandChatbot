-- ============================================================================
-- Sand Outfit Zalo Chatbot — Schema PostgreSQL trên Supabase (Tối ưu & An toàn)
-- Hướng dẫn: Copy toàn bộ file này -> Mở Supabase Dashboard -> SQL Editor -> Run
-- Đảm bảo 100% Idempotent: chạy lại nhiều lần KHÔNG làm mất dữ liệu đang có.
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

-- ============================================================================
-- PHẦN MIGRATION BỔ SUNG AN TOÀN (KHÔNG XÓA DỮ LIỆU CŨ)
-- ============================================================================

-- 4. Bổ sung cột nghiệp vụ cho quy trình chốt đơn của nhân viên
alter table public.sand_handoffs add column if not exists intake_date text default '';
alter table public.sand_handoffs add column if not exists intake_qty text default '';
alter table public.sand_handoffs add column if not exists intake_size text default '';
alter table public.sand_handoffs add column if not exists staff_note text default '';
alter table public.sand_handoffs add column if not exists resolved_by text default '';
alter table public.sand_handoffs add column if not exists updated_at timestamptz not null default now();
alter table public.sand_handoffs add column if not exists resolved_at timestamptz default null;

-- 5. Index chuẩn hóa tăng tốc truy vấn theo ID & thời gian cập nhật
create index if not exists idx_sand_messages_thread_id_desc
  on public.sand_messages (thread_id, id desc);

create index if not exists idx_sand_conversations_updated
  on public.sand_conversations (updated_at desc);

create index if not exists idx_sand_handoffs_thread_status
  on public.sand_handoffs (thread_id, status, created_at desc);

-- 6. Trigger tự động cập nhật updated_at mỗi khi sửa dòng
create or replace function public.sand_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_sand_conversations_updated_at on public.sand_conversations;
create trigger trg_sand_conversations_updated_at
  before update on public.sand_conversations
  for each row execute function public.sand_set_updated_at();

drop trigger if exists trg_sand_handoffs_updated_at on public.sand_handoffs;
create trigger trg_sand_handoffs_updated_at
  before update on public.sand_handoffs
  for each row execute function public.sand_set_updated_at();

-- 7. View vận hành cho chủ shop xem nhanh đơn cần chốt & thống kê ngày
create or replace view public.v_sand_open_handoffs as
select
  h.id,
  h.thread_id,
  h.sender_name,
  coalesce(nullif(h.active_sku, ''), c.active_sku, '') as active_sku,
  h.sample_summary,
  h.customer_request,
  h.intake_date,
  h.intake_qty,
  h.intake_size,
  h.status,
  h.staff_note,
  h.created_at,
  h.updated_at,
  c.updated_at as last_chat_at
from public.sand_handoffs h
left join public.sand_conversations c on c.thread_id = h.thread_id
where h.status in ('open', 'in_progress')
order by h.created_at desc;

create or replace view public.v_sand_daily_metrics as
with msg_days as (
  select
    date_trunc('day', m.created_at)::date as day,
    count(*) filter (where m.role = 'user') as customer_messages,
    count(*) filter (where m.role = 'model') as bot_replies,
    count(*) filter (where m.role = 'model' and (m.meta ->> 'fastPathType') is not null) as fast_path_replies,
    count(distinct m.thread_id) as unique_customers
  from public.sand_messages m
  group by 1
),
handoff_days as (
  select
    date_trunc('day', h.created_at)::date as day,
    count(*) as handoffs_count
  from public.sand_handoffs h
  group by 1
)
select
  md.day,
  md.customer_messages,
  md.bot_replies,
  md.fast_path_replies,
  md.unique_customers,
  coalesce(hd.handoffs_count, 0) as handoffs_count
from msg_days md
left join handoff_days hd on hd.day = md.day
order by md.day desc;

-- 8. Hàm dọn tin nhắn quá cũ (giúp tiết kiệm dung lượng gói Free Supabase)
create or replace function public.cleanup_old_sand_messages(keep_days integer default 90)
returns integer
language plpgsql
security definer
as $$
declare
  deleted_count integer;
begin
  delete from public.sand_messages
  where created_at < now() - make_interval(days => greatest(keep_days, 7));
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

-- 9. Bật RLS an toàn (Backend / n8n sử dụng service_role key sẽ toàn quyền đọc/ghi)
alter table public.sand_conversations enable row level security;
alter table public.sand_messages enable row level security;
alter table public.sand_handoffs enable row level security;
