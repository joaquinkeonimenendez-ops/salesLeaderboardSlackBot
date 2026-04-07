-- Test data backfill for sales_data.
-- Update the values in params before running.
-- This script inserts historical sales across multiple years so you can test:
-- - month-to-date leaderboard behavior
-- - weekly summaries
-- - monthly summaries
-- - leaderboard message splitting with larger teams

with params as (
  select
    'T0ANFC0N6RY'::text as workspace_id,
    date '2022-01-01' as start_date,
    current_date as end_date,
    10::int as user_count,
    0.30::numeric as sales_probability_per_user_per_day
),
users as (
  select
    p.workspace_id,
    format('U%03s', user_number)::text as user_id,
    user_number
  from params p
  cross join generate_series(1, (select user_count from params)) as user_number
),
calendar as (
  select
    p.workspace_id,
    sale_day::date as sale_day
  from params p
  cross join generate_series(p.start_date, p.end_date, interval '1 day') as sale_day
),
user_days as (
  select
    c.workspace_id,
    u.user_id,
    u.user_number,
    c.sale_day
  from calendar c
  join users u
    on u.workspace_id = c.workspace_id
),
candidate_sales as (
  select
    ud.workspace_id,
    ud.user_id,
    ud.user_number,
    ud.sale_day,
    sale_slot
  from user_days ud
  cross join lateral generate_series(
    1,
    case
      when extract(isodow from ud.sale_day) in (6, 7) then 1
      else 3
    end
  ) as sale_slot
  where random() < (
    select sales_probability_per_user_per_day from params
  ) * case
    when extract(day from ud.sale_day) <= 7 then 1.25
    when extract(day from ud.sale_day) >= 24 then 1.15
    else 1.0
  end
),
prepared_sales as (
  select
    workspace_id,
    user_id,
    (
      sale_day::timestamp
      + make_interval(hours => 8 + floor(random() * 9)::int)
      + make_interval(mins => floor(random() * 60)::int)
    ) at time zone 'America/Los_Angeles' as "timestamp",
    (array[
      'Cyber',
      'GL',
      'E&O',
      'D&O',
      'Workers Comp',
      'Umbrella',
      'Property',
      'BOP',
      'Auto',
      'Crime'
    ])[1 + floor(random() * 10)::int]::text as product,
    format(
      '%s %s',
      (array[
        'Acme',
        'Apex',
        'Northstar',
        'Bluebird',
        'Cobalt',
        'Redwood',
        'Summit',
        'Harbor',
        'Pioneer',
        'Evergreen'
      ])[1 + floor(random() * 10)::int],
      (array[
        'Logistics',
        'Health',
        'Foods',
        'Tech',
        'Manufacturing',
        'Retail',
        'Capital',
        'Partners',
        'Systems',
        'Group'
      ])[1 + floor(random() * 10)::int]
    )::text as company,
    round(
      (
        2500
        + (user_number * 650)
        + (sale_slot * 1800)
        + (extract(month from sale_day)::numeric * 75)
        + (random() * 18000)
      )::numeric,
      2
    ) as annual_premium
  from candidate_sales
)
insert into sales_data (
  workspace_id,
  user_id,
  "timestamp",
  product,
  company,
  annual_premium
)
select
  workspace_id,
  user_id,
  "timestamp",
  product,
  company,
  annual_premium
from prepared_sales
order by "timestamp", user_id;

