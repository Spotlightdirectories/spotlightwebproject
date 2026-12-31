-- Extend the launch bonus (3 extra months on yearly plans) from 31 Dec 2026 to 31 Mar 2027 (Lagos time).
-- Decided by Cyril on 2026-12-31. Applied to the live database together with the website push.
create or replace function public.plan_bonus_applies(p_billing text, p_paid_at timestamptz, p_eligible_at timestamptz default null)
 returns boolean
 language sql
 immutable
 set search_path to 'public'
as $function$
  select p_billing is distinct from 'monthly'
     and coalesce(p_eligible_at, p_paid_at) < timestamptz '2027-04-01 00:00:00+01';
$function$;
