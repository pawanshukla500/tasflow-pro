import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { uniqueRealtimeChannelName } from "@/lib/realtimeChannel";
import { useAuth } from "@/contexts/AuthContext";
import {
  type ComposeEmailInput,
  type ConnectImapInput,
  type CreateEmailRuleInput,
  type EmailAccount,
  type EmailAutomationRule,
  type EmailBackendMode,
  type EmailProvider,
  type InboxEmail,
  type ReplyEmailOptions,
  type StartGmailConnectOptions,
  composeAndSendEmail,
  connectImapAccount,
  createEmailAutomationRule,
  createLocalPreviewGmailAccount,
  deleteEmailAutomationRule,
  disconnectEmailAccount,
  listEmailAccounts,
  listEmailAutomationRules,
  listInboxEmails,
  markAllInboxEmailsRead,
  sendEmailReply,
  startGmailAccountOAuth,
  startOutlookAccountOAuth,
  syncEmailAccounts,
  toggleEmailAccountSync,
  toggleEmailAutomationRule,
  updateInboxEmailFlags,
} from "@/lib/emailIntegration";
import { getGoogleOAuthStatus } from "@/lib/googleIntegration";
import { prewarmGmailPopupAuth } from "@/integrations/firebase/auth";

export interface SyncAccountResult {
  accountId: string;
  email: string;
  synced: number;
  error?: string;
  errorCode?: string;
}

export interface UseEmailInboxResult {
  accounts: EmailAccount[];
  emails: InboxEmail[];
  rules: EmailAutomationRule[];
  backendMode: EmailBackendMode;
  googleOAuthConfigured: boolean | null;
  loading: boolean;
  syncing: boolean;
  unreadEmailCount: number;
  refresh: () => Promise<void>;
  connectGmailOAuth: (
    redirectTo?: string,
    loginHint?: string,
    options?: StartGmailConnectOptions,
  ) => Promise<{ mode: "redirect" | "popup"; account?: EmailAccount }>;
  connectOutlookOAuth: (redirectTo?: string, loginHint?: string) => Promise<void>;
  connectImap: (input: ConnectImapInput) => Promise<EmailAccount>;
  connectPreviewMailbox: (emailAddress: string, displayName?: string, provider?: EmailProvider) => Promise<EmailAccount>;
  syncNow: (
    accountId?: string | null,
  ) => Promise<{ synced: number; tasksCreated?: number; accounts: SyncAccountResult[] }>;
  disconnect: (accountId: string) => Promise<void>;
  toggleSync: (accountId: string, syncEnabled: boolean) => Promise<void>;
  markEmailRead: (emailId: string, isRead: boolean) => Promise<void>;
  toggleEmailStar: (emailId: string, isStarred: boolean) => Promise<void>;
  archiveEmail: (emailId: string, isArchived: boolean) => Promise<void>;
  linkEmailToTask: (emailId: string, taskId: string | null) => Promise<void>;
  markAllRead: (emailIds?: string[]) => Promise<void>;
  replyToEmail: (email: InboxEmail, body: string, options?: ReplyEmailOptions) => Promise<InboxEmail | null>;
  composeEmail: (input: ComposeEmailInput) => Promise<InboxEmail | null>;
  createRule: (input: CreateEmailRuleInput) => Promise<EmailAutomationRule>;
  toggleRule: (ruleId: string, enabled: boolean) => Promise<void>;
  deleteRule: (ruleId: string) => Promise<void>;
}

export function useEmailInbox(options?: { enabled?: boolean; userIdOverride?: string }): UseEmailInboxResult {
  const { user, profile } = useAuth();
  const enabled = options?.enabled ?? true;
  const effectiveUserId = options?.userIdOverride ?? user?.id;

  const [accounts, setAccounts] = useState<EmailAccount[]>([]);
  const [emails, setEmails] = useState<InboxEmail[]>([]);
  const [rules, setRules] = useState<EmailAutomationRule[]>([]);
  const [backendMode, setBackendMode] = useState<EmailBackendMode>("supabase");
  const [googleOAuthConfigured, setGoogleOAuthConfigured] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  // Preload Google OAuth readiness & prewarm the isolated Gmail popup Auth instance so
  // clicking "Connect Gmail" anywhere in the app fires synchronously with zero popup blocking.
  useEffect(() => {
    if (!enabled || !effectiveUserId) return;
    let active = true;
    prewarmGmailPopupAuth();
    void getGoogleOAuthStatus()
      .then((status) => {
        if (!active) return;
        setGoogleOAuthConfigured(status.configured);
      })
      .catch(() => {
        if (!active) return;
        setGoogleOAuthConfigured(false);
      });
    return () => {
      active = false;
    };
  }, [enabled, effectiveUserId]);

  const refresh = useCallback(async () => {
    if (!enabled || !effectiveUserId) {
      setAccounts([]);
      setEmails([]);
      setRules([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [accRes, emailRes] = await Promise.all([
        listEmailAccounts(),
        listInboxEmails({ limit: 150 }),
      ]);
      const mode: EmailBackendMode =
        accRes.backendMode === "local_preview" || emailRes.backendMode === "local_preview"
          ? "local_preview"
          : "supabase";
      setAccounts(accRes.accounts);
      setEmails(emailRes.emails);
      setBackendMode(mode);
      const nextRules = await listEmailAutomationRules(mode).catch(() => []);
      setRules(nextRules);
    } catch {
      // Non-fatal: keep existing state
    } finally {
      setLoading(false);
    }
  }, [enabled, effectiveUserId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Realtime sync when Supabase tables exist
  useEffect(() => {
    if (!enabled || !user?.id || backendMode !== "supabase") return;
    const ch = supabase
      .channel(uniqueRealtimeChannelName(`inbox-emails-${user.id}`))
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inbox_emails", filter: `user_id=eq.${user.id}` },
        () => {
          void refresh();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [enabled, user?.id, backendMode, refresh]);

  const unreadEmailCount = useMemo(
    () => emails.filter((e) => !e.is_read && !e.is_archived && e.folder === "inbox").length,
    [emails],
  );

  const syncNow = useCallback(
    async (accountId?: string | null) => {
      setSyncing(true);
      try {
        const res = await syncEmailAccounts(accountId, effectiveUserId || "local-preview-user");
        setBackendMode(res.backendMode);
        await refresh();
        return { synced: res.synced, tasksCreated: res.tasksCreated, accounts: res.accounts };
      } finally {
        setSyncing(false);
      }
    },
    [effectiveUserId, refresh],
  );

  const connectGmailOAuth = useCallback(
    async (redirectTo?: string, loginHint?: string, options?: StartGmailConnectOptions) => {
      const oauthConfigured =
        typeof options?.oauthConfigured === "boolean"
          ? options.oauthConfigured
          : googleOAuthConfigured ?? undefined;
      const res = await startGmailAccountOAuth(redirectTo, loginHint, {
        ...options,
        oauthConfigured,
      });
      if (res.mode === "popup" && res.account) {
        await refresh();
        void syncNow(res.account.id).catch(() => {});
      }
      return res;
    },
    [googleOAuthConfigured, refresh, syncNow],
  );

  const connectOutlookOAuth = useCallback(async (redirectTo?: string, loginHint?: string) => {
    await startOutlookAccountOAuth(redirectTo, loginHint);
  }, []);

  const connectImap = useCallback(
    async (input: ConnectImapInput) => {
      const res = await connectImapAccount(input, effectiveUserId || "local-preview-user");
      setBackendMode(res.backendMode);
      await refresh();
      void syncNow(res.account.id).catch(() => {});
      return res.account;
    },
    [effectiveUserId, refresh, syncNow],
  );

  const connectPreviewMailbox = useCallback(
    async (emailAddress: string, displayName?: string, provider: EmailProvider = "gmail_oauth") => {
      const { account } = createLocalPreviewGmailAccount(
        emailAddress,
        effectiveUserId || "local-preview-user",
        displayName,
        provider,
      );
      setBackendMode("local_preview");
      await refresh();
      return account;
    },
    [effectiveUserId, refresh],
  );

  const disconnect = useCallback(
    async (accountId: string) => {
      await disconnectEmailAccount(accountId, backendMode);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      setEmails((prev) => prev.filter((e) => e.account_id !== accountId));
    },
    [backendMode],
  );

  const toggleSync = useCallback(
    async (accountId: string, syncEnabled: boolean) => {
      let previous: boolean | undefined;
      setAccounts((prev) =>
        prev.map((a) => {
          if (a.id !== accountId) return a;
          previous = a.sync_enabled;
          return { ...a, sync_enabled: syncEnabled };
        }),
      );
      try {
        await toggleEmailAccountSync(accountId, syncEnabled, backendMode);
      } catch (err) {
        if (previous !== undefined) {
          setAccounts((prev) =>
            prev.map((a) => (a.id === accountId ? { ...a, sync_enabled: previous! } : a)),
          );
        }
        throw err;
      }
    },
    [backendMode],
  );

  const markEmailRead = useCallback(
    async (emailId: string, isRead: boolean) => {
      let previous: boolean | undefined;
      setEmails((prev) =>
        prev.map((e) => {
          if (e.id !== emailId) return e;
          previous = e.is_read;
          return { ...e, is_read: isRead };
        }),
      );
      try {
        await updateInboxEmailFlags(emailId, { is_read: isRead }, backendMode);
      } catch (err) {
        if (previous !== undefined) {
          setEmails((prev) =>
            prev.map((e) => (e.id === emailId ? { ...e, is_read: previous! } : e)),
          );
        }
        throw err;
      }
    },
    [backendMode],
  );

  const toggleEmailStar = useCallback(
    async (emailId: string, isStarred: boolean) => {
      let previous: boolean | undefined;
      setEmails((prev) =>
        prev.map((e) => {
          if (e.id !== emailId) return e;
          previous = e.is_starred;
          return { ...e, is_starred: isStarred };
        }),
      );
      try {
        await updateInboxEmailFlags(emailId, { is_starred: isStarred }, backendMode);
      } catch (err) {
        if (previous !== undefined) {
          setEmails((prev) =>
            prev.map((e) => (e.id === emailId ? { ...e, is_starred: previous! } : e)),
          );
        }
        throw err;
      }
    },
    [backendMode],
  );

  const archiveEmail = useCallback(
    async (emailId: string, isArchived: boolean) => {
      let prevState: { is_archived: boolean; is_read: boolean } | undefined;
      setEmails((prev) =>
        prev.map((e) => {
          if (e.id !== emailId) return e;
          prevState = { is_archived: e.is_archived, is_read: e.is_read };
          return { ...e, is_archived: isArchived, is_read: isArchived ? true : e.is_read };
        }),
      );
      try {
        await updateInboxEmailFlags(
          emailId,
          { is_archived: isArchived, ...(isArchived ? { is_read: true } : {}) },
          backendMode,
        );
      } catch (err) {
        if (prevState) {
          setEmails((prev) =>
            prev.map((e) => (e.id === emailId ? { ...e, ...prevState! } : e)),
          );
        }
        throw err;
      }
    },
    [backendMode],
  );

  const linkEmailToTask = useCallback(
    async (emailId: string, taskId: string | null) => {
      let previous: string | null | undefined;
      setEmails((prev) =>
        prev.map((e) => {
          if (e.id !== emailId) return e;
          previous = e.linked_task_id;
          return { ...e, linked_task_id: taskId };
        }),
      );
      try {
        await updateInboxEmailFlags(emailId, { linked_task_id: taskId }, backendMode);
      } catch (err) {
        if (previous !== undefined) {
          setEmails((prev) =>
            prev.map((e) => (e.id === emailId ? { ...e, linked_task_id: previous! } : e)),
          );
        }
        throw err;
      }
    },
    [backendMode],
  );

  const markAllRead = useCallback(
    async (emailIds?: string[]) => {
      const targetIds =
        emailIds ?? emails.filter((e) => !e.is_read && !e.is_archived).map((e) => e.id);
      if (targetIds.length === 0) return;
      const set = new Set(targetIds);
      setEmails((prev) => prev.map((e) => (set.has(e.id) ? { ...e, is_read: true } : e)));
      await markAllInboxEmailsRead(targetIds, backendMode);
    },
    [emails, backendMode],
  );

  const replyToEmail = useCallback(
    async (email: InboxEmail, body: string, options?: ReplyEmailOptions) => {
      const sent = await sendEmailReply(email, body, backendMode, options);
      if (sent) {
        setEmails((prev) => [sent, ...prev.filter((e) => e.id !== sent.id)]);
      }
      return sent;
    },
    [backendMode],
  );

  const composeEmail = useCallback(
    async (input: ComposeEmailInput) => {
      const sent = await composeAndSendEmail(
        input,
        backendMode,
        effectiveUserId || "local-preview-user",
      );
      if (sent) {
        setEmails((prev) => [sent, ...prev.filter((e) => e.id !== sent.id)]);
      }
      return sent;
    },
    [backendMode, effectiveUserId],
  );

  const createRule = useCallback(
    async (input: CreateEmailRuleInput) => {
      const created = await createEmailAutomationRule(
        input,
        backendMode,
        effectiveUserId || "local-preview-user",
        profile?.organization_id ?? null,
      );
      setRules((prev) => [created, ...prev]);
      return created;
    },
    [backendMode, effectiveUserId, profile?.organization_id],
  );

  const toggleRule = useCallback(
    async (ruleId: string, enabledVal: boolean) => {
      setRules((prev) => prev.map((r) => (r.id === ruleId ? { ...r, enabled: enabledVal } : r)));
      try {
        await toggleEmailAutomationRule(ruleId, enabledVal, backendMode);
      } catch (err) {
        setRules((prev) => prev.map((r) => (r.id === ruleId ? { ...r, enabled: !enabledVal } : r)));
        throw err;
      }
    },
    [backendMode],
  );

  const deleteRule = useCallback(
    async (ruleId: string) => {
      const prev = rules;
      setRules((list) => list.filter((r) => r.id !== ruleId));
      try {
        await deleteEmailAutomationRule(ruleId, backendMode);
      } catch (err) {
        setRules(prev);
        throw err;
      }
    },
    [backendMode, rules],
  );

  return {
    accounts,
    emails,
    rules,
    backendMode,
    googleOAuthConfigured,
    loading,
    syncing,
    unreadEmailCount,
    refresh,
    connectGmailOAuth,
    connectOutlookOAuth,
    connectImap,
    connectPreviewMailbox,
    syncNow,
    disconnect,
    toggleSync,
    markEmailRead,
    toggleEmailStar,
    archiveEmail,
    linkEmailToTask,
    markAllRead,
    replyToEmail,
    composeEmail,
    createRule,
    toggleRule,
    deleteRule,
  };
}
