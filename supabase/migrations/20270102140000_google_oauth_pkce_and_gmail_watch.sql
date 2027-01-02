-- Add RFC 7636 PKCE S256 verifier column on google_oauth_states (service-role only)
-- and Gmail Cloud Pub/Sub real-time push watch metadata on user_email_accounts.

ALTER TABLE public.google_oauth_states
  ADD COLUMN IF NOT EXISTS code_verifier TEXT;

ALTER TABLE public.user_email_accounts
  ADD COLUMN IF NOT EXISTS watch_expiration TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS watch_history_id TEXT;

-- Extend column-scoped SELECT grant with non-secret watch metadata only
-- (ciphertext columns remain strictly service_role only).
GRANT SELECT (watch_expiration, watch_history_id)
  ON public.user_email_accounts TO authenticated;

-- Index for fast email lookup when Gmail Cloud Pub/Sub push notifications arrive.
CREATE INDEX IF NOT EXISTS idx_user_email_accounts_gmail_email_active
  ON public.user_email_accounts (provider, lower(email_address))
  WHERE sync_enabled = TRUE;

NOTIFY pgrst, 'reload schema';
