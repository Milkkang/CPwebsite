-- Archive the 28 orders reviewed in production on 2026-12-12 (Singapore time).
-- New orders, payment records, inventory and order numbering are outside this operation.
do $$
declare
  locked_count integer;
begin
  perform 1 from public.orders
  where order_number between 1001 and 1028
  order by order_number
  for update;
  get diagnostics locked_count = row_count;
  if locked_count <> 28 then
    raise exception 'Expected 28 reviewed acceptance orders, found %', locked_count;
  end if;

  if exists (
    select 1 from public.orders o
    where o.order_number between 1001 and 1028
      and not coalesce((
        o.order_number <= 1016 and not o.live_payment
        and o.payment_status in ('paid', 'failed', 'refunded')
        and (
          exists (select 1 from public.admin_roles a where a.user_id = o.user_id)
          or exists (select 1 from public.checkout_testers t where t.user_id = o.user_id)
        )
      ) or (
        o.order_number >= 1017 and o.live_payment
        and exists (select 1 from public.admin_roles a where a.user_id = o.user_id)
        and (
          o.order_number < 1028 and o.payment_status = 'failed'
          and o.paid_at is null and o.stripe_payment_intent_id is null
          or o.order_number = 1028 and o.payment_status = 'refunded'
          and o.paid_at is not null and o.stripe_payment_intent_id is not null
          and o.currency = 'sgd' and o.total_cents = 99 and o.refunded_cents = 99
        )
      ), false)
  ) then
    raise exception 'A reviewed acceptance order no longer matches its verified payment or account';
  end if;

  if exists (
    select 1 from public.order_operations op join public.orders o on o.id = op.order_id
    where o.order_number between 1001 and 1028 and op.status = 'pending'
  ) or exists (
    select 1 from private.order_refunds r join public.orders o on o.id = r.order_id
    where o.order_number between 1001 and 1028 and r.status = 'pending'
  ) then
    raise exception 'An acceptance order has an unfinished operation';
  end if;

  update public.orders
  set archived_at = transaction_timestamp(), version = version + 1
  where order_number between 1001 and 1028 and archived_at is null;
end $$;
