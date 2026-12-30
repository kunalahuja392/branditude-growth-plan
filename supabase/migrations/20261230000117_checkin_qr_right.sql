-- =====================================================================================================
-- "Check-in QR only" staff right (Glapss, 30 Dec 2026). A shop switch, off by default:
--  * att_settings.qr_only_right: when on, Team & logins offers the right "Check-in QR only" (att_qr).
--  * perm_areas() gains 'att_qr' so team_save / team_attach accept it.
-- A login with only att_qr can open the staff check-in QR (att_qr_token already allows any member). It gets no staff,
-- attendance, salary, advance or rules data: those policies need the 'attendance' right, which att_qr is not.
-- To undo: remove 'att_qr' from perm_areas() and drop the column.
-- =====================================================================================================
alter table public.att_settings add column if not exists qr_only_right boolean not null default false;

create or replace function public.perm_areas() returns text[]
language sql immutable set search_path = public as $$
  select '{customers,reviews,whatsapp,menu,attendance,accounts,settings,gaming,g_sales,g_reports,g_stock,g_discount,classes,c_fees,att_qr}'::text[]
$$;
