-- Harden per-user Gmail & Google credential isolation (column-scoped SELECT grants)
-- and schedule periodic background inbox sync via pg_cron for offline-refresh & IMAP accounts.

-- 1. Enforce column-scoped SELECT on user_email_accounts so encrypted token / password
--    ciphertexts can never be queried by authenticated clients via PostgREST.
REVOKE ALL ON public.user_email_accounts FROM anon, authenticated;
GRANT SELECT (
  id,
  user_id,
  organization_id,
  provider,
  auth_mode,
  email_address,
  display_name,
  status,
  scope,
  imap_host,
  imap_port,
  imap_secure,
  smtp_host,
  smtp_port,
  smtp_secure,
  expires_at,
  sync_cursor,
  sync_enabled,
  last_synced_at,
  last_error,
  synced_count,
  created_at,
  updated_at
) ON public.user_email_accounts TO authenticated;
GRANT DELETE ON public.user_email_accounts TO authenticated;
GRANT ALL ON public.user_email_accounts TO service_role;

-- 2. Enforce column-scoped SELECT on user_google_connections so Google OAuth
--    access/refresh token ciphertexts are strictly service-role only.
REVOKE ALL ON public.user_google_connections FROM anon, authenticated;
GRANT SELECT (
  user_id,
  organization_id,
  google_email,
  google_sub,
  scope,
  expires_at,
  calendar_sync_enabled,
  gmail_tasks_enabled,
  last_calendar_sync_at,
  created_at,
  updated_at
) ON public.user_google_connections TO authenticated;
GRANT DELETE ON public.user_google_connections TO authenticated;
GRANT ALL ON public.user_google_connections TO service_role;

-- 3. Lock OAuth CSRF state tables strictly to service_role.
REVOKE ALL ON public.google_oauth_states FROM anon, authenticated;
GRANT ALL ON public.google_oauth_states TO service_role;

DO $$
BEGIN
  IF to_regclass('public.microsoft_oauth_states') IS NOT NULL THEN
    REVOKE ALL ON public.microsoft_oauth_states FROM anon, authenticated;
    GRANT ALL ON public.microsoft_oauth_states TO service_role;
  END IF;
END $$;

-- 4. Index for efficient background sync scheduling across connected accounts.
CREATE INDEX IF NOT EXISTS idx_user_email_accounts_bg_sync
  ON public.user_email_accounts (sync_enabled, provider, last_synced_at)
  WHERE sync_enabled = TRUE;

-- 5. Schedule background email sync every 10 minutes via pg_cron for accounts with
--    offline OAuth refresh tokens or IMAP credentials.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name IN ('report_cron_service_role_key', 'gmail_cron_key')
  ) THEN
    RAISE NOTICE 'Skipping pg_cron schedule for email-inbox-background-sync: vault cron secret not present.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'report_cron_service_role_key') THEN
    PERFORM vault.create_secret(
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'gmail_cron_key' LIMIT 1),
      'report_cron_service_role_key'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'email-inbox-background-sync') THEN
    PERFORM cron.unschedule('email-inbox-background-sync');
  END IF;

  PERFORM cron.schedule(
    'email-inbox-background-sync',
    '*/10 * * * *',
    $cron$
    SELECT net.http_post(
      url := 'https://nekdjoquirhecmejuoba.supabase.co/functions/v1/email-sync',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'report_cron_service_role_key'
        ),
        'x-internal-service-key', (
          SELECT decrypted_secret FROM vault.decrypted_secrets
          WHERE name = 'report_cron_service_role_key'
        )
      ),
      body := '{"sync_all":true}'::jsonb
    );
    $cron$
  );
END $$;

NOTIFY pgrst, 'reload schema';
