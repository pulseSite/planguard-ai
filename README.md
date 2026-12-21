# PlanGuard AI

ניטור מוקדם של שינויים תכנוניים בישראל: קליטה יומית ממקור רשמי, זיהוי אירועים (הפקדה, אישור, שינוי כמויות/גבול), כרטיס תוכנית עם ראיות, מפה, תיקי פעולה וסטטוס מקורות. עברית מלאה, RTL, מחשב ונייד. כניסה בהזמנה בלבד (שני משתמשים).

> מצב נוכחי: שלב א׳ פועל מקצה לקצה מקומית על נתונים אמיתיים מ-XPLAN. הפריסה, Supabase והחיבור לוויקס ממתינים לחשבונות (ראו "מה נדרש ממך").

## מבנה
```
db/migrations/     סכמת Postgres+PostGIS (תואמת Supabase), RLS deny-by-default
db/local/          סטאב מקומי של Supabase (auth.uid, roles) — לפיתוח ובדיקות בלבד
db/ops/            תזמון Supabase Cron (מריצים פעם אחת, עם secrets ב-Vault)
server/            API (Fastify) + מחבר XPLAN + worker סריקה + בדיקות
web/               ממשק React + MapLibre, נבנה כ-<planguard-app> לוויקס וכעמוד עצמאי
.claude/skills/    4 Skills מקוריים לפיתוח המשך (לא נדרשים להרצה)
docs/              יומן אימות ומדריך הטמעה בוויקס
```

## הרצה מקומית
דרישות: Node 22+, PostgreSQL 15+ עם PostGIS.
```bash
npm install
export DATABASE_URL="postgresql://postgres@localhost:5432/planguard"
npm run db:local                                    # סכמה + סטאב Supabase מקומי
NODE_USE_ENV_PROXY=1 npm run scan -- --trigger backfill --since 2000-01-01   # קליטה ראשונית (כ-38 אלף תוכניות)
npm run scan                                        # סריקה רגילה (מה-cursor האחרון)

# משתמש פיתוח מקומי (ללא Supabase)
export SUPABASE_JWT_SECRET=$(openssl rand -hex 32)
npm run member -w server -- create-workspace --name "PlanGuard"
npm run dev-token -w server -- --email dev@planguard.local   # מדפיס אסימון
npm run member -w server -- add --email dev@planguard.local --role owner

npm run dev:api        # http://localhost:8787
npm run dev:web        # http://localhost:5173 — מדביקים את האסימון במסך הכניסה
```

## בדיקות
```bash
npm test -w server                         # 23 בדיקות: dedup, אירועים, כשל מקור, RLS, בידוד תיקים, מרחקים
PLANGUARD_DEV_TOKEN=<token> npm run e2e -w web   # Playwright + axe ב-1440/768/390, כהה ובהיר
```
צילומי מסך נשמרים ב-`web/qa-screenshots/` (לא נכנסים ל-git). פירוט מה אומת בפועל: [docs/verification.md](docs/verification.md).

## כיסוי מקורות
| מקור | מצב | הערות |
|---|---|---|
| XPLAN (מינהל התכנון) | **מחובר** | כל הארץ, תוכניות מקוונות מ-2011, רישיון CC-BY. סטטוס מדויק לתוכניות מחוזיות/ארציות. |
| שכבות ציבוריות של מנהל התכנון (שימור, ות"ל, ותמ"ל, תמ"א 35, רכבת, דרכים, עצים) | **מחובר, לפי בקשה** | "מה עוד חל במקום" בכרטיס התוכנית: ספירה ושמות בתחום התוכנית או בטווח 100 מ׳. שמור 14 יום. זו תמונת המפה, לא קביעה של השפעה. |
| מתחמי התחדשות עירונית מוכרזים (data.gov.il, משרד הבינוי והשיכון) | **מחובר, שבועי** | כ-1,000 מתחמים. מקושרים לתוכנית לפי מספר תוכנית. |
| מבא"ת | קישור בלבד | לכל תוכנית קישור רשמי. האתר מוגן ב-reCAPTCHA, ולכן גם רשימת ההתנגדויות שהוגשו לא נקראת אוטומטית: המערכת מסמנת את שלב ההתנגדויות לפי XPLAN, מקשרת לעמוד התוכנית, ומאפשרת לרשום בתיק התנגדויות ידועות (בלי פרטים אישיים). |
| GovMap / מפ"י (מבנים, כתובות, חלקות) | לא מחובר | נדרש אישור רישוי. המערכת מציגה במפורש "שכבת מבנים לא מחוברת". |
| רשומות / פרסומי הפקדה | לא מחובר | עד אז כל מועד התנגדות מסומן "דרוש אימות". |
| מפת רקע | OpenFreeMap (נתוני OSM, ODbL) | ללא מפתח. ניתן להחליף דרך מאפייני האלמנט. |

## API
`GET /api/plans` · `GET /api/plans.geojson?bbox=&zoom=` · `GET /api/plans/:number` · `GET /api/plans/:number/impacts` · `GET /api/plans/:number/bands.geojson` · `GET /api/plans/:number/documents` · `GET /api/events` · `GET /api/alerts` · `POST /api/alerts/:id/ack` · `GET|POST /api/watchlists` · `GET|POST /api/cases` · `GET|PATCH /api/cases/:id` · `POST /api/cases/:id/tasks|notes|export` · `GET /api/plans/:number/context|timeline|objections` · `POST /api/cases/:id/objections` · `DELETE /api/cases/:id/objections/:oid` · `GET /api/cases/:id/objection-package` · `GET /api/renewal?city=&upcoming=1` · `GET /api/digest?since=` · `GET /api/calendar.ics` · `GET /api/health/sources` · `GET /api/stats` · `GET /api/facets` · `POST /api/internal/scan` (מתזמן בלבד).
כל נתיב מלבד `/api/health` דורש אסימון Supabase של משתמש פעיל בסביבת העבודה. ההרשאות נאכפות גם ב-Postgres (RLS).

## התראה מוקדמת, תקציר ויומן
- **בדרך להפקדה:** כשתוכנית עוברת לשלב "במילוי תנאים להפקדה" (הוחלט להפקיד, טרם פורסם) נוצר אירוע בחשיבות גבוהה. מועד ההתנגדות מתחיל רק עם פרסום ההפקדה.
- **שלב ההתנגדויות:** אירוע כשהתוכנית מגיעה ל"רישום התנגדויות" או "הכרעה בהתנגדויות". זה השלב, לא סימן שמישהו התנגד.
- **תקציר:** מה חדש מאז הביקור האחרון, 7 או 30 ימים. כשאין חדש כתוב זאת במפורש, עם זמן הבדיקה של כל מקור.
- **יומן:** קובץ ‎.ics‎ עם מועדי התיקים הפתוחים. מועד שלא אומת מסומן "(דרוש אימות)" בכותרת.
- **חבילת התנגדות:** מסמך להדפסה לפי דף השירות ב-gov.il: מועד, לאן מגישים, רשימת תיוג, התנגדויות ידועות, וטיוטת קובץ פירוט שנשענת רק על ראיות. טיוטה בלבד; המערכת לא מגישה.

## סריקה יומית
המתזמן (Supabase Cron, `db/ops/supabase_cron.sql`) שולח בקשה כל שעה; השרת מתחיל ריצה רק ב-06:00–06:59 שעון ישראל (`SCAN_LOCAL_HOUR`), כך ששעון קיץ/חורף לא מזיז אותה. מפתח הריצה (מקור + תאריך ישראלי) מונע ריצה כפולה, וריצה שנכשלה ממשיכה מאותו מפתח. הסריקה רצה בשרת גם כשהאתר סגור.

## פריסה
מדריך Railway צעד-אחר-צעד: [docs/deploy-railway.md](docs/deploy-railway.md).

1. Supabase: פרויקט חדש → להריץ את `db/migrations/*.sql` (בלי `db/local`) → Auth: לכבות הרשמה ציבורית, להזמין את שני המשתמשים.
2. שרת API: `Dockerfile` (שירות אחד ל-API ול-worker) בכל ספק שמריץ קונטיינר קבוע, עם המשתנים מ-`.env.example`.
3. `npm run member -w server -- create-workspace` ו-`add --email ...` לכל משתמש.
4. `npm run build -w web` → `web/dist/element/planguard-app.js` להטמעה בוויקס ([docs/wix-embed.md](docs/wix-embed.md)).
5. `db/ops/supabase_cron.sql` לתזמון.

## החלטות שחורגות מהמפרט (ולמה)
- **Vite + custom element במקום Next.js:** הממשק נטען בוויקס כ-Custom Element (כמו בפרויקט החנות), ולכן הוא חבילה אחת עם Shadow DOM. ה-API הוא שרת Node נפרד. מפתחות נשארים בשרת בלבד.
- **CSS tokens משלנו במקום shadcn/Tailwind, בלי TanStack Table ו-Motion:** בתוך Shadow DOM בוויקס זה פשוט וקל יותר. אפשר להוסיף כשיהיה צורך אמיתי (טבלאות גדולות).
- **MapLibre 6 עם worker מוטמע:** כדי שהאלמנט יהיה קובץ יחיד. גודל: כ-2.4MB (כ-610KB ב-gzip).
- **מועדי התנגדות:** XPLAN מפרסם שדה "תאריך אחרון להתנגדויות", אבל בפועל הוא ריק או בעבר גם בתוכניות בהפקדה. לכן הדשבורד מציג "בהפקדה לפי המקור" ולא ספירה לאחור.

## מה עוד לא נבנה (לפי סדר)
שלב ב׳: קליטת מסמכים (תקנון/תשריט) עם חילוץ AI וראיות לפי עמוד, Evidence Diff ו-Evidence Copilot. שלב ג׳: שכבת מבנים מורשית וחישובי השפעה, ייצוא ZIP. שלב ד׳: פריסה וחיבור לוויקס. P1/P2 לפי המפרט, רק אחרי שהנתונים מאומתים.
