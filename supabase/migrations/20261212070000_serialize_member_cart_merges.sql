create or replace function public.merge_member_cart(p_user uuid,p_items jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare entry jsonb; item public.products%rowtype; current_qty integer; requested integer; merged jsonb:='[]'::jsonb; skipped jsonb:='[]'::jsonb; sku_value text;
begin
  if p_user is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)>100 then
    raise exception using errcode='22023',message='Invalid cart merge';
  end if;
  -- Serialize merges for this member, including SKUs with no cart row to lock yet.
  perform pg_advisory_xact_lock(hashtextextended('member-cart-merge:'||p_user::text,0));
  for entry in select value from jsonb_array_elements(p_items) as x(value) order by value->>'sku' loop
    sku_value:=entry->>'sku';
    if sku_value is null or length(sku_value)>100 or (entry->>'quantity') !~ '^[1-9][0-9]{0,5}$' then
      raise exception using errcode='22023',message='Invalid cart merge';
    end if;
    requested:=(entry->>'quantity')::integer;
    select * into item from public.products where id=sku_value for share;
    if not found or item.status<>'Published' then
      skipped:=skipped||jsonb_build_object('sku',sku_value,'reason','unavailable');
      continue;
    end if;
    select quantity into current_qty from public.buyer_cart_items where user_id=p_user and sku=sku_value for update;
    requested:=coalesce(current_qty,0)+requested;
    if requested<item.min_quantity or requested>least(item.available_quantity,100000) then
      skipped:=skipped||jsonb_build_object('sku',sku_value,'reason','quantity');
      continue;
    end if;
    insert into public.buyer_cart_items(user_id,sku,quantity) values(p_user,sku_value,requested)
    on conflict (user_id,sku) do update set quantity=excluded.quantity,updated_at=now();
    merged:=merged||jsonb_build_object('sku',sku_value,'quantity',requested);
  end loop;
  return jsonb_build_object('merged',merged,'skipped',skipped);
end $$;
