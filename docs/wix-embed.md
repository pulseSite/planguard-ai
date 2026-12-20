# הטמעה בוויקס

הממשק הוא Custom Element אחד: `<planguard-app>`. הוא לא מחזיק מפתחות סודיים; כל ההרשאות נאכפות בשרת PlanGuard וב-Supabase.

## אפשרות א׳ (מומלצת): קובץ מאתר השרת
1. לפרוס את השרת ולהגיש את `web/dist/element/planguard-app.js` מכתובת HTTPS קבועה (אפשר מאותו שרת או מאחסון סטטי).
2. בעורך וויקס: Add → Embed Code → Custom Element → Server URL = כתובת הקובץ, Tag name = `planguard-app`.
3. מאפיינים (Set Attributes):
   - `api-base` = `https://<api-host>`
   - `supabase-url` = `https://<project>.supabase.co`
   - `supabase-anon-key` = מפתח ה-anon (ציבורי מעצם הגדרתו)
   - `theme` = `dark` או `light`
4. בשרת: להוסיף את כתובת אתר הוויקס ל-`ALLOWED_ORIGINS`.
5. בסופבייס: Auth → URL Configuration → להוסיף את כתובת דף הוויקס ל-Redirect URLs (לקישורי כניסה במייל).
6. לתת לאלמנט גובה מלא של הדף (למשל 100vh) ולבדוק במובייל.

## אפשרות ב׳: קובץ בתוך פרויקט Velo/CLI (כמו בחנות)
להעתיק את `planguard-app.js` אל `src/public/custom-elements/planguard-app.js` ולהגדיר את ה-Custom Element לבחור בקובץ מתוך Velo. המאפיינים זהים.

## מה לא עושים
- לא שמים ב-Wix את `SCHEDULER_TOKEN`, את מפתח ה-service של Supabase או מפתחות AI.
- לא מסתמכים על הסתרת עמוד בוויקס כהרשאה: גם עמוד גלוי לכולם יציג רק מסך כניסה למי שלא הוזמן.
- לא עורכים אתר וויקס קיים לפני שמזהים במפורש איזה אתר ואיזה עמוד.
