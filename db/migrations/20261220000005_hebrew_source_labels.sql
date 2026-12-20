-- Plain Hebrew source labels in the UI (no unexplained English product names).
update public.sources set name = 'מאגר התוכניות של מנהל התכנון (קווים כחולים)',
                          attribution = 'מקור: מנהל התכנון, מידע פתוח'
 where id = 'xplan';
