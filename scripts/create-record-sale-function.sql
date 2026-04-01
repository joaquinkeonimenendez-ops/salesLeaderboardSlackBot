create or replace function record_sale(
  input_workspace_id text,
  input_user_id text,
  input_product text,
  input_company text,
  input_annual_premium numeric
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
    annual_premium
  )
  values (
    input_workspace_id,
    input_user_id,
    input_product,
    input_company,
    input_annual_premium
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
