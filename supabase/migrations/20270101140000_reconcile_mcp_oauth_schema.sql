-- Reconcile existing mcp_oauth_clients, mcp_oauth_codes, and mcp_oauth_tokens tables
-- on databases where older dashboard migrations created partial versions of these tables
-- without columns like provider_hint, scope, token_prefix, or token_endpoint_auth_method.

CREATE TABLE IF NOT EXISTS public.mcp_oauth_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL UNIQUE,
  client_secret_hash text,
  client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  provider_hint text NOT NULL DEFAULT 'custom',
  redirect_uris text[] NOT NULL DEFAULT '{}',
  grant_types text[] NOT NULL DEFAULT ARRAY['authorization_code', 'refresh_token'],
  scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  token_endpoint_auth_method text NOT NULL DEFAULT 'none',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mcp_oauth_clients
  ADD COLUMN IF NOT EXISTS client_id text,
  ADD COLUMN IF NOT EXISTS client_secret_hash text,
  ADD COLUMN IF NOT EXISTS client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  ADD COLUMN IF NOT EXISTS provider_hint text NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS redirect_uris text[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS grant_types text[] NOT NULL DEFAULT ARRAY['authorization_code', 'refresh_token'],
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  ADD COLUMN IF NOT EXISTS token_endpoint_auth_method text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.mcp_oauth_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code_hash text NOT NULL UNIQUE,
  client_id text NOT NULL,
  client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  provider_hint text NOT NULL DEFAULT 'custom',
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  code_challenge text NOT NULL,
  code_challenge_method text NOT NULL DEFAULT 'S256',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mcp_oauth_codes
  ADD COLUMN IF NOT EXISTS code_hash text,
  ADD COLUMN IF NOT EXISTS client_id text,
  ADD COLUMN IF NOT EXISTS client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  ADD COLUMN IF NOT EXISTS provider_hint text NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS redirect_uri text,
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  ADD COLUMN IF NOT EXISTS code_challenge text,
  ADD COLUMN IF NOT EXISTS code_challenge_method text NOT NULL DEFAULT 'S256',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS consumed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.mcp_oauth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  provider_hint text NOT NULL DEFAULT 'custom',
  access_token_hash text NOT NULL UNIQUE,
  refresh_token_hash text UNIQUE,
  token_prefix text NOT NULL DEFAULT 'tfp_oauth_',
  scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.mcp_oauth_tokens
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS organization_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS client_id text,
  ADD COLUMN IF NOT EXISTS client_name text NOT NULL DEFAULT 'MCP OAuth Client',
  ADD COLUMN IF NOT EXISTS provider_hint text NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS access_token_hash text,
  ADD COLUMN IF NOT EXISTS refresh_token_hash text,
  ADD COLUMN IF NOT EXISTS token_prefix text NOT NULL DEFAULT 'tfp_oauth_',
  ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'tasks:read tasks:write projects:read projects:write inbox:read inbox:write workflows:read workflows:write',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_used_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

-- Relax NOT NULL on any legacy unknown columns created by older dashboard migrations
-- so DCR / approve / token inserts never fail on deprecated columns.
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT c.table_name, c.column_name
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.is_nullable = 'NO'
      AND c.column_default IS NULL
      AND (
        (c.table_name = 'mcp_oauth_clients' AND c.column_name NOT IN (
          'id', 'client_id', 'client_secret_hash', 'client_name', 'provider_hint',
          'redirect_uris', 'grant_types', 'scope', 'token_endpoint_auth_method',
          'created_by', 'created_at'
        ))
        OR (c.table_name = 'mcp_oauth_codes' AND c.column_name NOT IN (
          'id', 'code_hash', 'client_id', 'client_name', 'provider_hint',
          'user_id', 'organization_id', 'redirect_uri', 'scope',
          'code_challenge', 'code_challenge_method', 'expires_at', 'consumed_at', 'created_at'
        ))
        OR (c.table_name = 'mcp_oauth_tokens' AND c.column_name NOT IN (
          'id', 'user_id', 'organization_id', 'client_id', 'client_name', 'provider_hint',
          'access_token_hash', 'refresh_token_hash', 'token_prefix', 'scope',
          'expires_at', 'last_used_at', 'revoked_at', 'created_at'
        ))
      )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN %I DROP NOT NULL', rec.table_name, rec.column_name);
  END LOOP;
END;
$$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_oauth_clients_client_id
  ON public.mcp_oauth_clients (client_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_oauth_codes_code_hash
  ON public.mcp_oauth_codes (code_hash);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_access_hash
  ON public.mcp_oauth_tokens (access_token_hash);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_refresh_hash
  ON public.mcp_oauth_tokens (refresh_token_hash)
  WHERE refresh_token_hash IS NOT NULL;

ALTER TABLE public.mcp_oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mcp_oauth_tokens ENABLE ROW LEVEL SECURITY;

GRANT SELECT, UPDATE, DELETE ON public.mcp_oauth_tokens TO authenticated;
GRANT ALL ON public.mcp_oauth_clients, public.mcp_oauth_codes, public.mcp_oauth_tokens TO service_role;

-- Immediately refresh PostgREST schema cache so newly added columns are visible to Edge Functions.
NOTIFY pgrst, 'reload schema';
