-- Keep the original product IDs for saved items, orders, inventory, imports and URLs.
-- One atomic operation, including on clients that autocommit individual statements.
do $migration$
begin
  set local lock_timeout = '5s';
  alter table public.products add column store_sku text;
  -- The table is locked by the ALTER. This backfill is not a merchant edit.
  alter table public.products disable trigger products_version;
  with ranked as (
    select id, row_number() over (
      order by (status='Published') desc, featured desc, sort_order, id
    ) as position from public.products
  )
  update public.products p set store_sku='CPVM-' || lpad(r.position::text,5,'0')
    from ranked r where r.id=p.id;
  alter table public.products enable trigger products_version;

  create sequence public.store_sku_seq maxvalue 99999 owned by public.products.store_sku;
  revoke all on sequence public.store_sku_seq from public, anon, authenticated;
  grant usage on sequence public.store_sku_seq to service_role;
  perform setval('public.store_sku_seq', greatest(count(*),1), count(*)>0) from public.products;
  alter table public.products
    alter column store_sku set default ('CPVM-' || lpad(nextval('public.store_sku_seq')::text,5,'0')),
    alter column store_sku set not null,
    add constraint products_store_sku_unique unique (store_sku),
    add constraint products_store_sku_format check (store_sku ~ '^CPVM-[0-9]{5}$' and store_sku <> 'CPVM-00000'),
    add constraint products_reserved_store_sku check (sku !~* '^CPVM-[0-9]{5}$');

  -- Both catalog and brand filters use the same generated search field (PostgreSQL 17).
  alter table public.products alter column search_text set expression as
    (lower(name || ' ' || brand || ' ' || sku || ' ' || keywords || ' ' || store_sku));
end
$migration$;
