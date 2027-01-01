-- Universal per-user mail account connections (Gmail OAuth, Outlook/Microsoft 365 OAuth,
-- and any IMAP/SMTP provider) plus Asana/Monday.com-style Email-to-Task automation rules.

-- Ensure base tables exist even if run standalone
CREATE TABLE IF NOT EXISTS public.user_email_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'imap',
  email_address TEXT NOT NULL,
  display_name TEXT,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'syncing', 'error', 'disconnected')),
  scope TEXT NOT NULL DEFAULT '',
  imap_host TEXT,
  imap_port INTEGER DEFAULT 993,
  imap_secure BOOLEAN DEFAULT TRUE,
  smtp_host TEXT,
  smtp_port INTEGER DEFAULT 465,
  smtp_secure BOOLEAN DEFAULT TRUE,
  credentials_ciphertext TEXT,
  access_token_ciphertext TEXT,
  refresh_token_ciphertext TEXT,
  expires_at TIMESTAMPTZ,
  sync_cursor TEXT,
  sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_synced_at TIMESTAMPTZ,
  last_error TEXT,
  synced_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, provider, email_address)
);

-- Expand provider check constraint to include native Outlook / Microsoft 365 OAuth 2.0
DO $$
DECLARE
  con_name TEXT;
BEGIN
  FOR con_name IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'user_email_accounts'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%provider%'
  LOOP
    EXECUTE format('ALTER TABLE public.user_email_accounts DROP CONSTRAINT IF EXISTS %I', con_name);
  END LOOP;
END;
$$;

ALTER TABLE public.user_email_accounts
  ADD CONSTRAINT user_email_accounts_provider_check
  CHECK (provider IN ('gmail_oauth', 'outlook_oauth', 'imap'));

ALTER TABLE public.user_email_accounts
  ADD COLUMN IF NOT EXISTS auth_mode TEXT NOT NULL DEFAULT 'oauth'
  CHECK (auth_mode IN ('oauth', 'firebase_popup', 'imap'));

UPDATE public.user_email_accounts
  SET auth_mode = 'imap'
  WHERE provider = 'imap' AND auth_mode = 'oauth';

-- Microsoft OAuth 2.0 CSRF state table (mirrors google_oauth_states)
CREATE TABLE IF NOT EXISTS public.microsoft_oauth_states (
  state TEXT PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  redirect_to TEXT NOT NULL DEFAULT '/inbox',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_microsoft_oauth_states_expires
  ON public.microsoft_oauth_states (expires_at);

ALTER TABLE public.microsoft_oauth_states ENABLE ROW LEVEL SECURITY;

-- Per-user Email-to-Task Automation Rules (Asana / Monday.com email workflow recipes)
CREATE TABLE IF NOT EXISTS public.email_automation_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  account_id UUID REFERENCES public.user_email_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  match_from TEXT NOT NULL DEFAULT '',
  match_subject TEXT NOT NULL DEFAULT '',
  project_id UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  default_priority TEXT NOT NULL DEFAULT 'medium' CHECK (default_priority IN ('low', 'medium', 'high', 'urgent')),
  auto_assign_self BOOLEAN NOT NULL DEFAULT TRUE,
  triggered_count INTEGER NOT NULL DEFAULT 0,
  last_triggered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_automation_rules_user
  ON public.email_automation_rules (user_id, created_at DESC);

ALTER TABLE public.email_automation_rules ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own email rules" ON public.email_automation_rules;
CREATE POLICY "Users read own email rules"
  ON public.email_automation_rules FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users create own email rules" ON public.email_automation_rules;
CREATE POLICY "Users create own email rules"
  ON public.email_automation_rules FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own email rules" ON public.email_automation_rules;
CREATE POLICY "Users update own email rules"
  ON public.email_automation_rules FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own email rules" ON public.email_automation_rules;
CREATE POLICY "Users delete own email rules"
  ON public.email_automation_rules FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.touch_email_rules_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_email_automation_rules_updated_at ON public.email_automation_rules;
CREATE TRIGGER trg_email_automation_rules_updated_at
  BEFORE UPDATE ON public.email_automation_rules
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_email_rules_updated_at();
