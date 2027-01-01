-- =============================================================================
-- GitHub Repository & Pull Request Integration + Daily Verified Backups (12:00 AM IST)
-- =============================================================================

-- 1. Connected GitHub Accounts (optional org/user GitHub API PAT connections for private repos & 1-click repo browse)
CREATE TABLE IF NOT EXISTS public.github_account_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  github_login text NOT NULL,
  github_name text,
  avatar_url text,
  access_token_encrypted text NOT NULL,
  scopes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (github_login = lower(github_login)),
  UNIQUE NULLS NOT DISTINCT (organization_id, github_login)
);

CREATE INDEX IF NOT EXISTS idx_github_account_connections_org
  ON public.github_account_connections (organization_id, updated_at DESC);

DROP TRIGGER IF EXISTS github_account_connections_set_updated_at ON public.github_account_connections;
CREATE TRIGGER github_account_connections_set_updated_at
BEFORE UPDATE ON public.github_account_connections
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.github_account_connections ENABLE ROW LEVEL SECURITY;

-- Encrypted GitHub tokens are NEVER readable or writable directly via PostgREST by authenticated users.
-- All account operations go through the `github-connect` Edge Function (service_role), which returns safe metadata only.
DROP POLICY IF EXISTS "View org github accounts" ON public.github_account_connections;
DROP POLICY IF EXISTS "Manage own or admin github accounts" ON public.github_account_connections;
REVOKE ALL ON public.github_account_connections FROM anon, authenticated;
GRANT ALL ON public.github_account_connections TO service_role;

-- 2. Project-to-GitHub Repository Connections (1+ repos per TaskFlow project)
CREATE TABLE IF NOT EXISTS public.project_github_repos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  github_account_id uuid REFERENCES public.github_account_connections(id) ON DELETE SET NULL,
  repo_owner text NOT NULL,
  repo_name text NOT NULL,
  repo_full_name text GENERATED ALWAYS AS (repo_owner || '/' || repo_name) STORED,
  default_branch text NOT NULL DEFAULT 'main',
  webhook_secret text NOT NULL,
  webhook_id bigint,
  sync_enabled boolean NOT NULL DEFAULT true,
  last_synced_at timestamptz,
  last_sync_status text NOT NULL DEFAULT 'never'
    CHECK (last_sync_status IN ('never', 'ok', 'error')),
  last_sync_error text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (repo_owner = lower(repo_owner) AND repo_name = lower(repo_name)),
  UNIQUE (project_id, repo_owner, repo_name)
);

CREATE INDEX IF NOT EXISTS idx_project_github_repos_project
  ON public.project_github_repos (project_id);

CREATE INDEX IF NOT EXISTS idx_project_github_repos_full_name
  ON public.project_github_repos (lower(repo_owner), lower(repo_name));

DROP TRIGGER IF EXISTS project_github_repos_set_updated_at ON public.project_github_repos;
CREATE TRIGGER project_github_repos_set_updated_at
BEFORE UPDATE ON public.project_github_repos
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.project_github_repos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "View project github repos in org" ON public.project_github_repos;
CREATE POLICY "View project github repos in org"
  ON public.project_github_repos FOR SELECT TO authenticated
  USING (
    organization_id = public.user_organization_id(auth.uid())
    OR public.is_admin_or_md(auth.uid())
  );

-- Column-scoped read-only grant for authenticated clients: never expose `webhook_secret` over PostgREST.
-- All writes go through `github-connect` / `github-sync` / `github-webhook` Edge Functions (service_role).
DROP POLICY IF EXISTS "Manage project github repos in org" ON public.project_github_repos;
REVOKE ALL ON public.project_github_repos FROM anon, authenticated;
GRANT SELECT (
  id,
  organization_id,
  project_id,
  github_account_id,
  repo_owner,
  repo_name,
  repo_full_name,
  default_branch,
  webhook_id,
  sync_enabled,
  last_synced_at,
  last_sync_status,
  last_sync_error,
  created_by,
  created_at,
  updated_at
) ON public.project_github_repos TO authenticated;
GRANT ALL ON public.project_github_repos TO service_role;

-- 3. Task-to-GitHub Pull Request Links
-- Supports multiple PRs per task; UNIQUE (task_id, repo_full_name, pr_number) prevents duplicates.
CREATE TABLE IF NOT EXISTS public.task_github_prs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  project_id uuid REFERENCES public.projects(id) ON DELETE CASCADE,
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  repo_id uuid REFERENCES public.project_github_repos(id) ON DELETE SET NULL,
  repo_full_name text NOT NULL,
  pr_number integer NOT NULL CHECK (pr_number > 0),
  pr_title text NOT NULL,
  pr_url text NOT NULL,
  pr_state text NOT NULL DEFAULT 'open'
    CHECK (pr_state IN ('open', 'draft', 'merged', 'closed')),
  head_branch text,
  base_branch text,
  author_login text,
  author_avatar_url text,
  matched_by text NOT NULL DEFAULT 'title'
    CHECK (matched_by IN ('title', 'description', 'branch', 'manual')),
  matched_token text,
  additions integer,
  deletions integer,
  changed_files integer,
  merged_at timestamptz,
  closed_at timestamptz,
  github_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (repo_full_name = lower(repo_full_name)),
  UNIQUE (task_id, repo_full_name, pr_number)
);

CREATE INDEX IF NOT EXISTS idx_task_github_prs_task
  ON public.task_github_prs (task_id, pr_state, github_updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_task_github_prs_project
  ON public.task_github_prs (project_id, pr_state);

CREATE INDEX IF NOT EXISTS idx_task_github_prs_repo_pr
  ON public.task_github_prs (lower(repo_full_name), pr_number);

DROP TRIGGER IF EXISTS task_github_prs_set_updated_at ON public.task_github_prs;
CREATE TRIGGER task_github_prs_set_updated_at
BEFORE UPDATE ON public.task_github_prs
FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

ALTER TABLE public.task_github_prs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "View task github prs in org" ON public.task_github_prs;
CREATE POLICY "View task github prs in org"
  ON public.task_github_prs FOR SELECT TO authenticated
  USING (
    organization_id = public.user_organization_id(auth.uid())
    OR public.is_admin_or_md(auth.uid())
  );

-- Authenticated clients read PR links via RLS; all mutations go through verified Edge Functions.
DROP POLICY IF EXISTS "Manage task github prs in org" ON public.task_github_prs;
REVOKE ALL ON public.task_github_prs FROM anon, authenticated;
GRANT SELECT ON public.task_github_prs TO authenticated;
GRANT ALL ON public.task_github_prs TO service_role;

-- 4. Daily Verified Backup Runs Audit Table (12:00 AM IST background backups to private GCS/Firebase bucket)
CREATE TABLE IF NOT EXISTS public.backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'verifying', 'verified', 'failed')),
  trigger_source text NOT NULL DEFAULT 'scheduled_midnight_ist',
  ist_date text NOT NULL,
  storage_bucket text,
  staging_object_path text,
  verified_object_path text,
  previous_verified_object_path text,
  sha256_checksum text,
  byte_size bigint,
  postgres_table_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  firestore_collection_counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  firestore_status text NOT NULL DEFAULT 'pending',
  restore_verified_at timestamptz,
  restore_verification_summary jsonb,
  alert_sent boolean NOT NULL DEFAULT false,
  error_message text,
  triggered_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_backup_runs_started
  ON public.backup_runs (started_at DESC);

CREATE INDEX IF NOT EXISTS idx_backup_runs_status
  ON public.backup_runs (status, started_at DESC);

-- Prevent concurrent overlapping backups from racing or overwriting latest-verified.json out of order.
CREATE UNIQUE INDEX IF NOT EXISTS idx_backup_runs_single_active
  ON public.backup_runs ((true))
  WHERE status IN ('running', 'verifying');

ALTER TABLE public.backup_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins read backup runs" ON public.backup_runs;
CREATE POLICY "Admins read backup runs"
  ON public.backup_runs FOR SELECT TO authenticated
  USING (public.is_admin_or_md(auth.uid()));

GRANT SELECT ON public.backup_runs TO authenticated;
GRANT ALL ON public.backup_runs TO service_role;

-- 5. Schedule Background Jobs via pg_cron:
--    a) Daily verified backup at 12:00 AM IST (Asia/Kolkata = UTC+05:30 -> 18:30 UTC)
--    b) GitHub PR status reconciliation every 15 minutes
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name IN ('report_cron_service_role_key', 'gmail_cron_key')
  ) THEN
    RAISE NOTICE 'Skipping pg_cron schedules for backup/github sync: vault cron secret not present.';
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'report_cron_service_role_key') THEN
    PERFORM vault.create_secret(
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'gmail_cron_key' LIMIT 1),
      'report_cron_service_role_key'
    );
  END IF;

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'daily-verified-backup-midnight-ist') THEN
    PERFORM cron.unschedule('daily-verified-backup-midnight-ist');
  END IF;

  PERFORM cron.schedule(
    'daily-verified-backup-midnight-ist',
    '30 18 * * *', -- 12:00 AM IST (Asia/Kolkata) every day
    $cron$
    SELECT net.http_post(
      url := 'https://nekdjoquirhecmejuoba.supabase.co/functions/v1/run-daily-backup',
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
      body := '{"action":"backup","trigger_source":"scheduled_midnight_ist"}'::jsonb
    );
    $cron$
  );

  IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'github-pr-status-sync') THEN
    PERFORM cron.unschedule('github-pr-status-sync');
  END IF;

  PERFORM cron.schedule(
    'github-pr-status-sync',
    '*/15 * * * *', -- Reconcile connected GitHub repo PR statuses every 15 min
    $cron$
    SELECT net.http_post(
      url := 'https://nekdjoquirhecmejuoba.supabase.co/functions/v1/github-sync',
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
