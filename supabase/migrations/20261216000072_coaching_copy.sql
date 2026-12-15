-- Coaching Pro plan text: fees don't flow into Accounts automatically yet, so don't say they do.
update public.packages
   set features = array_replace(features, 'Accounts & GST: fees go into the books', 'Accounts & GST: income, expenses, profit and GST reports')
 where slug = 'coaching-pro';
