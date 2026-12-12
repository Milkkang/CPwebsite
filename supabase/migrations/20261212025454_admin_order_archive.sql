alter table public.orders add column archived_at timestamptz;

comment on column public.orders.archived_at is
  'When a verified test order was moved out of day-to-day admin views.';

create function public.read_admin_orders_with_archive(p_actor uuid)
returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(
    entry.order_json || jsonb_build_object('archived_at', o.archived_at)
    order by entry.position
  ), '[]'::jsonb)
  from jsonb_array_elements(public.read_admin_orders(p_actor)) with ordinality
    as entry(order_json, position)
  left join public.orders o on o.id = (entry.order_json->>'id')::uuid;
$$;

revoke all on function public.read_admin_orders_with_archive(uuid) from public, anon, authenticated;
grant execute on function public.read_admin_orders_with_archive(uuid) to service_role;
