-- =============================================================================
-- Huly Tracker Project Priority Segregation (P0–P3) + MCP OAuth 2.1 (ChatGPT, Claude, Grok)
-- =============================================================================

-- 1. Huly Tracker fields on public.projects
ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS priority_tier text NOT NULL DEFAULT 'P2'
    CHECK (priority_tier IN ('P0', 'P1', 'P2', 'P3')),
  ADD COLUMN IF NOT EXISTS identifier text,
  ADD COLUMN IF NOT EXISTS lifecycle_status text NOT NULL DEFAULT 'created'
    CHECK (lifecycle_status IN ('created', 'working', 'completed')),
  ADD COLUMN IF NOT EXISTS health_status text NOT NULL DEFAULT 'on_track'
    CHECK (health_status IN ('on_track', 'at_risk', 'off_track', 'completed')),
  ADD COLUMN IF NOT EXISTS lead_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- Expand allowed default_view values to include Huly Overview & Issues views
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'projects_default_view_check'
  ) THEN
    ALTER TABLE public.projects DROP CONSTRAINT projects_default_view_check;
  END IF;
  ALTER TABLE public.projects
    ADD CONSTRAINT projects_default_view_check
    CHECK (default_view IN ('overview', 'issues', 'board', 'list', 'calendar', 'workflows'));
END $$;

CREATE INDEX IF NOT EXISTS idx_projects_org_priority_tier
  ON public.projects (organization_id, priority_tier, lifecycle_status, status);

-- 1b. Huly Time-Blocking Work Slots (Team Planner)
CREATE TABLE IF NOT EXISTS public.task_work_slots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  task_id uuid REFERENCES public.tasks(id) ON DELETE SET NULL,
  title text NOT NULL,
  slot_date date NOT NULL,
  start_hour numeric(4,2) NOT NULL CHECK (start_hour >= 0 AND start_hour < 24),
  duration_hours numeric(4,2) NOT NULL DEFAULT 1.0 CHECK (duration_hours > 0 AND duration_hours <= 12),
  done boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_task_work_slots_org_date
  ON public.task_work_slots (organization_id, slot_date, user_id);

ALTER TABLE public.task_work_slots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read org work slots" ON public.task_work_slots;
CREATE POLICY "Users read org work slots" ON public.task_work_slots
  FOR SELECT TO authenticated
  USING (
    auth.uid() = user_id
    OR organization_id IN (
      SELECT p.organization_id FROM public.profiles p WHERE p.id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Users manage own work slots" ON public.task_work_slots;
CREATE POLICY "Users manage own work slots" ON public.task_work_slots
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.task_work_slots TO authenticated;

-- Optional issue number & labels on tasks for Huly-style issue keys (e.g. OPS-14)
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS issue_number integer,
  ADD COLUMN IF NOT EXISTS labels text[] NOT NULL DEFAULT '{}';

-- 2. MCP OAuth 2.1 Dynamic Client Registration + PKCE Codes + Access/Refresh Tokens
-- Enables ChatGPT, Claude, and Grok Connectors to authenticate via OAuth 2.1
-- alongside Personal Access Tokens (PATs) for coding agents (Cursor, Claude Code, Antigravity, Codex).

CREATE TABLE IF NOT EXISTS public.mcp_oauth_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL UNIQUE,
  client_secret_hash text,
  client_name text NOT NULL,
  provider_hint text NOT NULL DEFAULT 'custom'
    CHECK (provider_hint IN ('chatgpt', 'claude', 'grok', 'custom')),
  redirect_uris text[] NOT NULL DEFAULT '{}',
  grant_types text[] NOT NULL DEFAULT ARRAY['authorization_code', 'refresh_token'],
  scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.mcp_oauth_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  client_id text NOT NULL,
  client_name text NOT NULL,
  provider_hint text NOT NULL DEFAULT 'custom',
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  scope text NOT NULL,
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_codes_expires
  ON public.mcp_oauth_codes (expires_at)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS public.mcp_oauth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  client_name text NOT NULL,
  provider_hint text NOT NULL DEFAULT 'custom'
    CHECK (provider_hint IN ('chatgpt', 'claude', 'grok', 'custom')),
  access_token_hash text NOT NULL UNIQUE,
  refresh_token_hash text UNIQUE,
  token_prefix text NOT NULL,
  scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read',
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_user_active
  ON public.mcp_oauth_tokens (user_id, created_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_access_active
  ON public.mcp_oauth_tokens (access_token_hash)
  WHERE revoked_at IS NULL;

ALTER TABLE public.mcp_oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_tokens ENABLE ROW LEVEL SECURITY;

-- Users can inspect and revoke their own OAuth connections (ChatGPT / Claude / Grok)
DROP POLICY IF EXISTS "Users read own mcp oauth tokens" ON public.mcp_oauth_tokens;
CREATE POLICY "Users read own mcp oauth tokens" ON public.mcp_oauth_tokens
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users revoke own mcp oauth tokens" ON public.mcp_oauth_tokens;
CREATE POLICY "Users revoke own mcp oauth tokens" ON public.mcp_oauth_tokens
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own mcp oauth tokens" ON public.mcp_oauth_tokens;
CREATE POLICY "Users delete own mcp oauth tokens" ON public.mcp_oauth_tokens
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

GRANT SELECT, UPDATE, DELETE ON public.mcp_oauth_tokens TO authenticated;
GRANT ALL ON public.mcp_oauth_clients, public.mcp_oauth_codes, public.mcp_oauth_tokens TO service_role;

COMMENT ON TABLE public.mcp_oauth_tokens IS
  'OAuth 2.1 access and refresh tokens for ChatGPT, Claude, and Grok MCP connectors (SHA-256 hashed, per-user RLS).';
