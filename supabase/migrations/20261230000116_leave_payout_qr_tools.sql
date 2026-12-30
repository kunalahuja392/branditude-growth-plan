-- =====================================================================================================
-- Two shop switches asked for by Glapss (30 Dec 2026), useful for any shop, so both are toggles, off by default:
--  * att_settings.leave_payout: "Pay for paid leaves not taken". The salary (payroll.js) adds unused paid leaves
--    × one day's pay once the month is over. Off = salaries exactly as before.
--  * businesses.qr_tools: shows Download QR (large PNG) and Print QR beside the feedback QR. Off = page as before.
-- Owners already update their own att_settings row; for businesses they may update named columns only, so qr_tools is added below.
-- To undo: drop the two columns.
-- =====================================================================================================
alter table public.att_settings add column if not exists leave_payout boolean not null default false;
alter table public.businesses add column if not exists qr_tools boolean not null default false;
-- owners change businesses only through named columns: allow this switch too
grant update (qr_tools) on public.businesses to authenticated;
