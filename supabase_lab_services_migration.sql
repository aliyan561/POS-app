-- Run in Supabase SQL Editor before deploying. Safe to rerun after the earlier lab draft.
begin;
alter table public.services
  add column if not exists is_lab boolean not null default false;

-- Each visit gets its own sample time, including repeat visits under the same MR.
alter table public.orders
  add column if not exists sample_collected_at timestamptz;

alter table public.order_items
  add column if not exists reporting_at timestamptz,
  add column if not exists unit_discount_pkr integer check (unit_discount_pkr >= 0),
  add column if not exists unit_price_pkr integer check (unit_price_pkr >= 0);

-- Preserve existing service permissions. Allow staff to insert top-level lab tests.
drop policy if exists lab_service_insert on public.services;
create policy lab_service_insert on public.services for insert to authenticated
with check (
  is_lab and parent_id is null and length(trim(service_name)) > 0 and price_pkr >= 0
  and exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role in ('admin', 'receptionist')
  )
);
commit;
