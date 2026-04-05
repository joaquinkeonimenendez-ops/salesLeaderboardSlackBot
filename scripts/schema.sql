create extension if not exists pgcrypto;

create table if not exists config (
  workspace_id text primary key,
  leaderboard_channel_id text,
  sales_channel_id text,
  leaderboard_message_ts_list jsonb not null default '[]'::jsonb,
  updates_channel_id text
);

create table if not exists sales_data (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  user_id text not null,
  timestamp timestamptz not null default now(),
  product text not null,
  company text not null,
  annual_premium numeric not null check (annual_premium > 0),
  effective_start_date date
);

/*
create table if not exists leaderboard_all_time (
  workspace_id text not null,
  user_id text not null,
  total_annual_premium numeric not null default 0 check (total_annual_premium >= 0),
  sale_count integer not null default 0 check (sale_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
*/

create index if not exists sales_data_workspace_timestamp_idx
  on sales_data (workspace_id, timestamp);

create or replace function record_sale(
  input_workspace_id text,
  input_user_id text,
  input_product text,
  input_company text,
  input_annual_premium numeric,
  input_effective_start_date date default null
)
returns table (sale_id text)
language plpgsql
as $$
declare
  inserted_sale_id text;
begin
  insert into sales_data (
    workspace_id,
    user_id,
    product,
    company,
    annual_premium,
    effective_start_date
  )
  values (
    input_workspace_id,
    input_user_id,
    input_product,
    input_company,
    input_annual_premium,
    input_effective_start_date
  )
  returning id::text into inserted_sale_id;

  /*
  insert into leaderboard_all_time (
    workspace_id,
    user_id,
    total_annual_premium,
    sale_count,
    updated_at
  )
  values (
    input_workspace_id,
    input_user_id,
    input_annual_premium,
    1,
    now()
  )
  on conflict (workspace_id, user_id)
  do update
  set
    total_annual_premium = leaderboard_all_time.total_annual_premium + excluded.total_annual_premium,
    sale_count = leaderboard_all_time.sale_count + 1,
    updated_at = now();
  */

  return query select inserted_sale_id;
end;
$$;
