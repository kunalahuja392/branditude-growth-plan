-- Give or change the discount on an unpaid / part-paid bill (same rule as at Stop & bill: owner or logins allowed to give discounts).
create or replace function public.gc_bill_discount(p_bill uuid, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = public as $$
declare bl public.gc_bills; old numeric; v numeric := round(coalesce(p_amount, 0), 2);
begin
  select * into bl from public.gc_bills where id = p_bill for update; if not found then raise exception 'Bill not found'; end if;
  perform public.gc_guard(bl.business_id);
  if not (public.is_staff() or public.has_perm(bl.business_id, 'g_discount')) then raise exception 'Your login can''t give discounts. Ask the owner.'; end if;
  if bl.status = 'void' then raise exception 'This bill is cancelled'; end if;
  if bl.due <= 0 then raise exception 'This bill is already fully paid'; end if;
  if v < 0 then raise exception 'Discount can''t be below zero'; end if;
  if v > bl.subtotal then raise exception 'Discount can''t be more than the bill (₹%)', bl.subtotal; end if;
  old := bl.discount;
  update public.gc_bills set discount = v,
         notes = trim(coalesce(notes, '') || ' [Discount ' || case when old > 0 then '₹' || old || ' → ' else '' end || '₹' || v || ' on ' || to_char(now() at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') || ']')
   where id = bl.id;
  bl := public.gc_bill_recalc(bl.id);
  if bl.total < bl.paid then raise exception 'With this discount the bill (₹%) would be less than what is already paid (₹%)', bl.total, bl.paid; end if;
  return public.gc_bill_json(bl);
end $$;
revoke execute on function public.gc_bill_discount(uuid, numeric) from public, anon;
grant execute on function public.gc_bill_discount(uuid, numeric) to authenticated;
notify pgrst, 'reload schema';
