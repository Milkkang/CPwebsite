-- Exercise the upgrade on an already-populated catalog and roll everything back.
begin;
insert into public.categories(id,name) values('sku-test','Test');
insert into public.products(id,sku,name,variant_name,brand,category_id,status,featured,sort_order,
  image_url,original_image_url,r2_image_url,price_cents,stock)
select key,key,'Example','One','Brand','sku-test',status,featured,position,
  'https://example.invalid/a','https://example.invalid/b','https://example.invalid/c',100,7
from (values ('A','Draft',true,0),('B','Published',false,0),
  ('C','Published',true,2),('D-REF','Published',true,1)) v(key,status,featured,position);

\ir ../supabase/migrations/20261213150306_store_sku.sql
set local role service_role;
do $$
begin
  if (select array_agg(sku order by store_sku) from public.products) <> array['D-REF','C','B','A']
    or exists (select from public.products where version<>1 or stock<>7 or id<>sku) then
    raise exception 'Backfill changed product data or assigned SKUs out of order';
  end if;
  update public.products set featured=false,sort_order=50 where id='D-REF';
  if not exists (select from public.products where id='D-REF' and store_sku='CPVM-00001' and version=2) then
    raise exception 'Reordering changed the SKU or broke versioning';
  end if;
  insert into public.products(id,sku,name,variant_name,brand,category_id,image_url,original_image_url,r2_image_url,price_cents)
    select 'E','E',name,variant_name,brand,category_id,image_url,original_image_url,r2_image_url,price_cents
    from public.products where id='A';
  if not exists (select from public.products where id='E' and store_sku='CPVM-00005') then
    raise exception 'New listing did not continue numbering';
  end if;
end $$;
set local role anon;
do $$
begin
  if public.read_catalog('cpvm-00001') #>> '{products,0,sku}' is distinct from 'D-REF'
    or public.read_catalog('D-REF') #>> '{products,0,store_sku}' is null
    or public.read_catalog_brands('CPVM-00001') <> '["Brand"]'::jsonb
    or public.read_catalog('CPVM-00004') -> 'products' <> '[]'::jsonb
    or has_sequence_privilege('anon','public.store_sku_seq','usage') then
    raise exception 'Published SKU search, brand filter or privilege check failed';
  end if;
end $$;
rollback;
