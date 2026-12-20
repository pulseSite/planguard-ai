-- Run ONCE in the Supabase SQL editor after deploying the API (not a migration: it needs secrets).
-- 1) Store the two secrets in Vault (Dashboard → Project Settings → Vault, or SQL below).
--    select vault.create_secret('https://<api-host>/api/internal/scan', 'planguard_scan_url');
--    select vault.create_secret('<SCHEDULER_TOKEN value, 32+ chars>', 'planguard_scheduler_token');
-- 2) Enable extensions pg_cron and pg_net (Dashboard → Database → Extensions).
-- 3) Schedule an hourly ping. The API starts the run only at SCAN_LOCAL_HOUR (default 06) Israel time,
--    so daylight-saving changes never shift the scan, and a second ping the same day is a no-op.
select cron.schedule(
  'planguard-scan-hourly',
  '30 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'planguard_scan_url'),
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'planguard_scheduler_token'),
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);
-- To remove: select cron.unschedule('planguard-scan-hourly');
