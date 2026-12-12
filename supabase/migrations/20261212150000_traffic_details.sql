-- Marginal counters only. No per-session records or combinations of attributes.
alter table public.daily_site_traffic add column breakdown jsonb not null default '{}';

create function public.record_traffic_details(p_event text, p_country text, p_device text, p_source text, p_entry text)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
 local_time timestamp := now() at time zone 'Asia/Singapore';
 counters jsonb;
 bucket text;
 buckets text[] := array['country:' || p_country, 'device:' || p_device, 'hour:' || to_char(local_time,'HH24')];
begin
 -- Existing upsert locks today's row until this transaction finishes.
 perform public.record_site_traffic(p_event);
 if p_event = 'visit' then
  buckets := buckets || array['source:' || p_source, 'entry:' || p_entry];
 end if;
 select breakdown into counters from public.daily_site_traffic where day = local_time::date;
 foreach bucket in array buckets loop
  bucket := p_event || ':' || bucket;
  counters := counters || jsonb_build_object(bucket, coalesce((counters ->> bucket)::bigint,0) + 1);
 end loop;
 update public.daily_site_traffic set breakdown = counters where day = local_time::date;
end;
$$;
revoke all on function public.record_traffic_details(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.record_traffic_details(text,text,text,text,text) to service_role;
