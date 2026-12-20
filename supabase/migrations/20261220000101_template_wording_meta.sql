-- Meta refused these formats before review ("variables can't be at the end", "too many variables for its length").
-- Same variables in the same order, more fixed text. Resubmitted to Meta on 20 Dec 2026.
update public.wa_templates set body_preview = E'Hi {{1}}, a reminder about the Branditude Growth Plan for {{2}}: {{3}}. Renew here to keep your reviews, loyalty cards and offers running: {{4}}\n\nNeed help? Just reply to this message. Thank you, Team Branditude.'
 where name = 'plan_reminder' and business_id is null;
update public.wa_templates set body_preview = E'Hi {{1}}, you have a new online order #{{2}} at {{3}}.\n\nItems: {{4}}\nTotal and type: {{5}}\n\nPlease open your orders page and accept it quickly so the customer is not kept waiting: {{6}}\n\nThank you, Team Branditude.'
 where name = 'fd_new_order' and business_id is null;
update public.wa_templates set body_preview = E'Hi {{1}}, here is an update on your order #{{2}} from {{3}}.\n\nStatus: {{4}}\n\nYou can see the full order and track it here: {{5}}\n\nThank you for ordering with us.'
 where name = 'fd_order_update' and business_id is null;
