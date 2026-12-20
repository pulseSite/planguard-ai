# פריסה ב-Railway

שירות אחד: API + סריקה יומית + קובץ האלמנט לוויקס (`/element/planguard-app.js`).
בהפעלה הראשונה על מסד ריק השרת טוען את כל התוכניות מ-XPLAN ברקע (כ-45 דקות).

## 1. יצירת השירות
railway.com → Login with GitHub → New Project → Deploy from GitHub repo → `pulseSite/planguard-ai`.
Railway מזהה את `railway.json` ובונה מה-`Dockerfile`.

## 2. משתנים (Service → Variables)
| משתנה | ערך |
|---|---|
| `DATABASE_URL` | Supabase → Connect → **Session pooler** → URI (עם סיסמת ה-DB) |
| `DATABASE_SSL` | `no-verify` |
| `SUPABASE_JWKS_URL` | `https://zhizjkuiceckntbmbefq.supabase.co/auth/v1/.well-known/jwks.json` |
| `SUPABASE_JWT_ISSUER` | `https://zhizjkuiceckntbmbefq.supabase.co/auth/v1` |
| `SCHEDULER_TOKEN` | `${{ secret(48) }}` (Railway מייצר ערך אקראי) |
| `SCAN_LOCAL_HOUR` | `6` |
| `ALLOWED_ORIGINS` | כתובת אתר הוויקס, למשל `https://www.example.com` (אפשר להוסיף אחר כך) |

## 3. כתובת ציבורית
Service → Settings → Networking → **Generate Domain**. בדיקה: `https://<domain>/api/health` מחזיר `{"ok":true}`.

## 4. תזמון יומי
ב-Supabase SQL Editor: שני ה-`vault.create_secret` מ-`db/ops/supabase_cron.sql` (כתובת `https://<domain>/api/internal/scan` והערך של `SCHEDULER_TOKEN` מ-Railway), ואז `cron.schedule` מאותו קובץ. צריך להפעיל קודם את ההרחבות `pg_cron` ו-`pg_net` (Database → Extensions).
