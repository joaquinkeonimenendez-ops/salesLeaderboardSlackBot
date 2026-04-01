create or replace function increment_leaderboard_totals(
  input_workspace_id text,
  input_user_id text,
  input_annual_premium numeric
)
returns void
language sql
as $$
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
$$;
