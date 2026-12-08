-- Gaming Loft: "1 frame" on S2 is ₹100 (all day). Other snooker tables keep ₹120 (₹130 after midnight).
update public.gc_settings cf set flat_opts = (
  select jsonb_agg(case when o->>'key' = 'frame'
                        then (o - 'types') || jsonb_build_object('stations', (select coalesce(jsonb_agg(st.name), '[]') from public.gc_stations st
                                                                              where st.business_id = cf.business_id and st.type = 'Snooker' and st.name <> 'S2'))
                        else o end order by ord)
         || '[{"key":"frame_s2","label":"1 frame","unit":"frame","stations":["S2"],"amount":100}]'::jsonb
  from jsonb_array_elements(cf.flat_opts) with ordinality t(o, ord))
where cf.business_id in (select id from public.businesses where name ilike 'gaming loft')
  and not cf.flat_opts @> '[{"key":"frame_s2"}]'
  and exists (select 1 from public.gc_stations st where st.business_id = cf.business_id and st.name = 'S2');
