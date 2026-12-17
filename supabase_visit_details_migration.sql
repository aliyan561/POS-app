-- Run once in Supabase SQL Editor for an installation with lab services.
-- Existing visits keep their current patient details. No data is backfilled.
begin;
alter table public.orders
  add column if not exists visit_details jsonb;
alter table public.order_items
  add column if not exists reporting_at timestamptz;
commit;
