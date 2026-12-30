-- Interns' CRM: WhatsApp and ad leads arrive like the website ones.
-- Every Branditude ad opens a WhatsApp chat on 88558, and the WhatsApp round adds each new lead to in_clients by SQL.
-- Those rows looked as if somebody had typed them in. From now on, for a row added by SQL with a creator named:
--   · its source is WhatsApp, it counts as a new enquiry and comes up today, with "Came in by itself" in its history
--   · it counts in the same turn-by-turn sharing as the website leads (in_crm_next)
--   · a phone number that is already in the CRM is refused, and the message says whose client it is
-- Rows typed in the portal (signed-in user) and rows from in_crm_take_in (no creator) are not touched.
create or replace function public.in_clients_whatsapp() returns trigger
language plpgsql set search_path = public as $$
declare k text := right(regexp_replace(coalesce(new.phone, ''), '\D', '', 'g'), 10); d record;
begin
  if auth.uid() is not null or new.created_by is null or new.source not in ('manual','whatsapp') then
    if tg_when = 'BEFORE' then return new; end if;
    return null;
  end if;
  if tg_when = 'BEFORE' then
    perform pg_advisory_xact_lock(hashtext('in_crm'));   -- the same lock as in_crm_take_in: a form and a chat sent together make one client
    if length(k) = 10 then
      select c.sr, p.name into d from public.in_clients c left join public.in_people p on p.id = c.person_id
       where right(regexp_replace(c.phone, '\D', '', 'g'), 10) = k order by (c.status <> 'dropped') desc, (c.person_id is not null) desc, c.sr desc limit 1;
      if found then
        raise exception 'Already in the CRM: client no. %, with %. Not added again. Update that client and keep that intern.', d.sr, coalesce(d.name, 'nobody yet');
      end if;
    end if;
    new.source := 'whatsapp';
    new.last_enquiry_at := coalesce(new.last_enquiry_at, now());
    new.enquiries := greatest(new.enquiries, 1);
    if new.status not in ('continued','dropped') then new.next_follow := coalesce(new.next_follow, public.in_today()); end if;
    return new;
  end if;
  insert into public.in_client_log (client_id, status, note, by_user) values (new.id, new.status, left('Came in by itself: WhatsApp' || coalesce(' · ' || nullif(new.notes, ''), ''), 500), null);
  insert into public.in_lead_links (source, ref, client_id, is_new) values ('whatsapp', new.id, new.id, true) on conflict do nothing;
  return null;
end $$;
revoke execute on function public.in_clients_whatsapp() from public, anon, authenticated;
create or replace trigger in_clients_a_whatsapp before insert on public.in_clients for each row execute function public.in_clients_whatsapp();
create or replace trigger in_clients_z_whatsapp after insert on public.in_clients for each row execute function public.in_clients_whatsapp();
