-- Per-user connected email accounts (Gmail OAuth + IMAP/SMTP) and synced Inbox emails.
-- Inspired by Huly Platform's Integration lifecycle and SyncManager incremental cursor design.

CREATE TABLE IF NOT EXISTS public.user_email_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('gmail_oauth', 'imap')),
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

CREATE INDEX IF NOT EXISTS idx_user_email_accounts_user
  ON public.user_email_accounts (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_user_email_accounts_org
  ON public.user_email_accounts (organization_id);

CREATE TABLE IF NOT EXISTS public.inbox_emails (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  organization_id UUID REFERENCES public.organizations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.user_email_accounts(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  thread_id TEXT,
  folder TEXT NOT NULL DEFAULT 'inbox' CHECK (folder IN ('inbox', 'sent', 'archived', 'trash')),
  subject TEXT NOT NULL DEFAULT '(No subject)',
  sender_name TEXT,
  sender_email TEXT NOT NULL,
  to_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  cc_addresses JSONB NOT NULL DEFAULT '[]'::jsonb,
  snippet TEXT,
  body_text TEXT,
  body_html TEXT,
  labels JSONB NOT NULL DEFAULT '[]'::jsonb,
  has_attachments BOOLEAN NOT NULL DEFAULT FALSE,
  attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  is_starred BOOLEAN NOT NULL DEFAULT FALSE,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  linked_task_id UUID REFERENCES public.tasks(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (account_id, provider_message_id)
);

CREATE INDEX IF NOT EXISTS idx_inbox_emails_user_received
  ON public.inbox_emails (user_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_emails_account_received
  ON public.inbox_emails (account_id, received_at DESC);

CREATE INDEX IF NOT EXISTS idx_inbox_emails_user_unread
  ON public.inbox_emails (user_id, is_read, is_archived)
  WHERE is_archived = FALSE;

ALTER TABLE public.google_oauth_states
  ADD COLUMN IF NOT EXISTS scope_mode TEXT NOT NULL DEFAULT 'calendar';

ALTER TABLE public.user_email_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inbox_emails ENABLE ROW LEVEL SECURITY;

-- Account rows: authenticated users can read their own metadata and remove/toggle their own account.
-- Credential/token ciphertexts are only written by service-role Edge Functions and never selected by clients.
DROP POLICY IF EXISTS "Users read own email accounts" ON public.user_email_accounts;
CREATE POLICY "Users read own email accounts"
  ON public.user_email_accounts FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own email accounts" ON public.user_email_accounts;
CREATE POLICY "Users delete own email accounts"
  ON public.user_email_accounts FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users read own inbox emails" ON public.inbox_emails;
CREATE POLICY "Users read own inbox emails"
  ON public.inbox_emails FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own inbox emails" ON public.inbox_emails;
CREATE POLICY "Users update own inbox emails"
  ON public.inbox_emails FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own inbox emails" ON public.inbox_emails;
CREATE POLICY "Users delete own inbox emails"
  ON public.inbox_emails FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.touch_email_inbox_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_email_accounts_updated_at ON public.user_email_accounts;
CREATE TRIGGER trg_user_email_accounts_updated_at
  BEFORE UPDATE ON public.user_email_accounts
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_email_inbox_updated_at();

DROP TRIGGER IF EXISTS trg_inbox_emails_updated_at ON public.inbox_emails;
CREATE TRIGGER trg_inbox_emails_updated_at
  BEFORE UPDATE ON public.inbox_emails
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_email_inbox_updated_at();
