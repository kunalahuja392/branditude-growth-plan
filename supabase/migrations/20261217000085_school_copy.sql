-- School Pro said "Accounts & GST: fees go into the books", but school fees don't post to Accounts automatically yet.
-- Same fix as Coaching Pro (migration 072).
update public.packages
   set features = array_replace(features, 'Accounts & GST: fees go into the books', 'Accounts & GST: income, expenses, profit and GST reports')
 where 'Accounts & GST: fees go into the books' = any(features);
