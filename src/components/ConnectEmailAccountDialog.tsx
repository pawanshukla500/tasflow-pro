import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  Server,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import {
  EMAIL_PROVIDER_PRESETS,
  detectEmailProviderFromAddress,
  discoverEmailProvider,
  getOutlookOAuthStatus,
  type ConnectImapInput,
  type DiscoveredMailProvider,
  type EmailBackendMode,
  type EmailProvider,
  type EmailProviderPreset,
  type OutlookOAuthStatus,
  type StartGmailConnectOptions,
} from "@/lib/emailIntegration";
import { getGoogleOAuthStatus, type GoogleOAuthStatus } from "@/lib/googleIntegration";
import { prewarmGmailPopupAuth } from "@/integrations/firebase/auth";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ConnectEmailAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialPresetId?: string | null;
  backendMode: EmailBackendMode;
  onConnectGmailOAuth: (
    redirectTo?: string,
    loginHint?: string,
    options?: StartGmailConnectOptions,
  ) => Promise<{ mode: "redirect" | "popup" } | void>;
  onConnectOutlookOAuth?: (redirectTo?: string, loginHint?: string) => Promise<void>;
  onConnectImap: (input: ConnectImapInput) => Promise<unknown>;
  onConnectPreviewMailbox: (
    emailAddress: string,
    displayName?: string,
    provider?: EmailProvider,
  ) => Promise<unknown>;
  onAfterConnect?: () => Promise<void> | void;
}

type WizardStep = "choose" | "imap";

const QUICK_IMAP_CHIPS = [
  { id: "zoho_imap", label: "Zoho Mail" },
  { id: "yahoo_imap", label: "Yahoo" },
  { id: "icloud_imap", label: "iCloud" },
  { id: "fastmail_imap", label: "Fastmail" },
  { id: "gmail_imap", label: "Gmail App Password" },
  { id: "custom_imap", label: "Custom IMAP" },
] as const;

/**
 * Asana / Monday.com-style universal Connect Mail Account wizard.
 * Any user can connect Gmail (1-click OAuth / Google popup), Outlook / Microsoft 365
 * (Microsoft Graph OAuth 2.0), or any custom email address with automatic MX/domain discovery.
 */
export function ConnectEmailAccountDialog({
  open,
  onOpenChange,
  initialPresetId,
  backendMode,
  onConnectGmailOAuth,
  onConnectOutlookOAuth,
  onConnectImap,
  onConnectPreviewMailbox,
  onAfterConnect,
}: ConnectEmailAccountDialogProps) {
  const [step, setStep] = useState<WizardStep>("choose");
  const [quickEmail, setQuickEmail] = useState("");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("465");
  const [verifyConnection, setVerifyConnection] = useState(true);
  const [showServerFields, setShowServerFields] = useState(false);
  const [showAdminDetails, setShowAdminDetails] = useState(false);
  const [detected, setDetected] = useState<DiscoveredMailProvider | null>(null);
  const [activePreset, setActivePreset] = useState<EmailProviderPreset | null>(null);
  const [busyAction, setBusyAction] = useState<"gmail" | "outlook" | "discover" | "imap" | "preview" | null>(null);
  const [googleStatus, setGoogleStatus] = useState<GoogleOAuthStatus | null>(null);
  const [outlookStatus, setOutlookStatus] = useState<OutlookOAuthStatus | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    prewarmGmailPopupAuth();
    void Promise.all([getGoogleOAuthStatus(), getOutlookOAuthStatus()]).then(([g, m]) => {
      if (!active) return;
      setGoogleStatus(g);
      setOutlookStatus(m);
    });
    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (!initialPresetId || initialPresetId === "gmail_oauth" || initialPresetId === "outlook_oauth") {
      setStep("choose");
      setDetected(null);
      setActivePreset(null);
      setShowServerFields(false);
      return;
    }
    const preset = EMAIL_PROVIDER_PRESETS.find((p) => p.id === initialPresetId);
    if (preset && preset.provider === "imap") {
      applyImapPreset(preset);
    } else {
      setStep("choose");
    }
  }, [open, initialPresetId]);

  const applyImapPreset = (preset: EmailProviderPreset) => {
    setActivePreset(preset);
    setDetected(null);
    setImapHost(preset.imapHost || "");
    setImapPort(String(preset.imapPort || 993));
    setSmtpHost(preset.smtpHost || "");
    setSmtpPort(String(preset.smtpPort || 465));
    setShowServerFields(!preset.imapHost);
    setStep("imap");
  };

  const resetAll = () => {
    setQuickEmail("");
    setEmail("");
    setDisplayName("");
    setPassword("");
    setDetected(null);
    setActivePreset(null);
    setShowServerFields(false);
    setStep("choose");
  };

  const handleConnectGmail = async (hint?: string) => {
    setBusyAction("gmail");
    try {
      const res = await onConnectGmailOAuth(
        `${window.location.origin}/inbox`,
        hint || quickEmail.trim() || undefined,
        googleStatus ? { oauthConfigured: googleStatus.configured } : undefined,
      );
      if (res && res.mode === "popup") {
        toast.success("Gmail connected. Syncing your inbox…");
        resetAll();
        onOpenChange(false);
        await onAfterConnect?.();
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect Gmail");
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnectOutlook = async (hint?: string) => {
    if (outlookStatus && !outlookStatus.configured) {
      // Smoothly pivot into Outlook IMAP/SMTP so the user is never blocked
      const outlookPreset: EmailProviderPreset = {
        id: "outlook_imap",
        name: "Outlook / Microsoft 365",
        provider: "imap",
        description: "Connect Outlook.com or Microsoft 365 with App Password over TLS IMAP & SMTP.",
        imapHost: "outlook.office365.com",
        imapPort: 993,
        smtpHost: "smtp.office365.com",
        smtpPort: 587,
        helpText: "Create an Outlook App Password or ask your admin to enable Microsoft OAuth.",
        appPasswordUrl: "https://account.live.com/proofs/manage/additional",
      };
      if (hint || quickEmail.trim()) setEmail(hint || quickEmail.trim());
      applyImapPreset(outlookPreset);
      toast.info("Microsoft 1-click OAuth is not enabled yet. Connect with your Outlook App Password below.");
      return;
    }

    if (!onConnectOutlookOAuth) {
      toast.error("Outlook OAuth handler is unavailable");
      return;
    }

    setBusyAction("outlook");
    try {
      await onConnectOutlookOAuth(
        `${window.location.origin}/inbox`,
        hint || quickEmail.trim() || undefined,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect Outlook");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSmartDetectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickEmail.trim().toLowerCase();
    if (!trimmed || !trimmed.includes("@") || !trimmed.includes(".")) {
      toast.error("Enter a valid email address (for example, you@company.com).");
      return;
    }

    setBusyAction("discover");
    try {
      const result = await discoverEmailProvider(trimmed);
      setDetected(result);
      setEmail(trimmed);
      setImapHost(result.imapHost);
      setImapPort(String(result.imapPort || 993));
      setSmtpHost(result.smtpHost);
      setSmtpPort(String(result.smtpPort || 465));
      setShowServerFields(result.detectedVia === "fallback" || !result.imapHost);
      setActivePreset(null);
      setStep("imap");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSubmitImap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim() || !imapHost.trim()) {
      toast.error("Enter your email address, app password, and IMAP server.");
      return;
    }
    setBusyAction("imap");
    try {
      await onConnectImap({
        email: email.trim(),
        displayName: displayName.trim() || email.trim(),
        password: password.trim(),
        imapHost: imapHost.trim(),
        imapPort: Number(imapPort) || 993,
        smtpHost: smtpHost.trim() || undefined,
        smtpPort: Number(smtpPort) || 465,
        verifyConnection,
      });
      toast.success(`Connected ${email.trim()} and started syncing messages`);
      resetAll();
      onOpenChange(false);
      await onAfterConnect?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect mailbox");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePreviewConnect = async (provider: EmailProvider) => {
    const fallbackAddr =
      provider === "outlook_oauth" ? "ops@contoso.onmicrosoft.com" : "ops@youthnic.shop";
    const addr = quickEmail.trim() || email.trim() || fallbackAddr;
    setBusyAction("preview");
    try {
      await onConnectPreviewMailbox(
        addr,
        displayName.trim() || (provider === "outlook_oauth" ? "Outlook Work" : "Work Gmail"),
        provider,
      );
      toast.success(`Connected ${addr} (preview mode)`);
      resetAll();
      onOpenChange(false);
      await onAfterConnect?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to initialize preview mailbox");
    } finally {
      setBusyAction(null);
    }
  };

  const liveHint = detectEmailProviderFromAddress(quickEmail);
  const currentAppPasswordUrl = detected?.appPasswordUrl || activePreset?.appPasswordUrl;
  const currentProviderTitle = detected?.providerName || activePreset?.name || "Connect Email Account";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) resetAll();
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="max-w-[520px] max-h-[90dvh] flex flex-col p-0 overflow-hidden gap-0"
        data-testid="connect-email-dialog"
      >
        <DialogHeader className="px-5 py-4 border-b bg-card shrink-0">
          <div className="flex items-center gap-2.5">
            {step === "imap" ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 -ml-1 cursor-pointer"
                onClick={() => setStep("choose")}
                aria-label="Back to providers"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            ) : (
              <div className="h-9 w-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Mail className="h-4 w-4" />
              </div>
            )}
            <div className="min-w-0">
              <DialogTitle className="text-[15px] font-semibold">
                {step === "choose" ? "Connect your email" : currentProviderTitle}
              </DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                {step === "choose"
                  ? "Sync your mailbox into TaskFlow Inbox, send replies, and turn emails into tasks."
                  : "Credentials are AES-256-GCM encrypted and isolated strictly to your account."}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="p-5 space-y-4 bg-background overflow-y-auto flex-1 min-h-0">
          {step === "choose" ? (
            <>
              {/* Asana / Monday.com-style 1-Click OAuth Providers */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  data-testid="connect-gmail-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleConnectGmail()}
                  className="group text-left rounded-lg border border-border bg-card p-3.5 hover:border-primary/50 hover:bg-muted/30 transition-colors cursor-pointer space-y-2.5 disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="h-9 w-9 rounded-lg bg-muted/70 border border-border/70 flex items-center justify-center shrink-0">
                      <AiBrandIcon brand="google" size={20} />
                    </span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-5">
                      {googleStatus?.configured ? "OAuth 2.0" : "1-Click Google"}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                      {busyAction === "gmail" && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
                      Gmail / Workspace
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                      {googleStatus?.configured
                        ? "Offline auto-sync, direct replies & Google Calendar."
                        : "Connect any Gmail or Workspace inbox in one click."}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  data-testid="connect-outlook-btn"
                  disabled={busyAction !== null}
                  onClick={() => void handleConnectOutlook()}
                  className="group text-left rounded-lg border border-border bg-card p-3.5 hover:border-primary/50 hover:bg-muted/30 transition-colors cursor-pointer space-y-2.5 disabled:opacity-60"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="h-9 w-9 rounded-lg bg-muted/70 border border-border/70 flex items-center justify-center shrink-0">
                      <AiBrandIcon brand="microsoft" size={20} />
                    </span>
                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-5">
                      {outlookStatus?.configured ? "1-click" : "OAuth / IMAP"}
                    </Badge>
                  </div>
                  <div>
                    <p className="text-[13px] font-semibold text-foreground flex items-center gap-1.5">
                      {busyAction === "outlook" && <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />}
                      Outlook / Microsoft 365
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                      Connect Outlook.com, Hotmail, or Office 365 work mail.
                    </p>
                  </div>
                </button>
              </div>

              {/* Quick helper for 24/7 Gmail App Password sync when server OAuth isn't enabled yet */}
              {!googleStatus?.configured && (
                <div className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/25 px-3 py-2 text-[11px]">
                  <span className="text-muted-foreground">
                    Need 24/7 background Gmail sync without re-authorizing?
                  </span>
                  <button
                    type="button"
                    data-testid="gmail-app-password-shortcut"
                    onClick={() => {
                      const gmailImap = EMAIL_PROVIDER_PRESETS.find((p) => p.id === "gmail_imap");
                      if (gmailImap) applyImapPreset(gmailImap);
                    }}
                    className="font-medium text-primary hover:underline shrink-0 cursor-pointer"
                  >
                    Use Gmail App Password
                  </button>
                </div>
              )}

              <div className="relative flex items-center">
                <div className="flex-1 border-t border-border/70" />
                <span className="px-2.5 text-[11px] text-muted-foreground">
                  Or connect any email address
                </span>
                <div className="flex-1 border-t border-border/70" />
              </div>

              {/* Smart Email Auto-Discovery (Domain + Live DNS MX) */}
              <form onSubmit={handleSmartDetectSubmit} className="space-y-2.5">
                <div className="space-y-1.5">
                  <Label htmlFor="quick-connect-email" className="text-xs font-medium">
                    Work or personal email address
                  </Label>
                  <div className="flex items-center gap-2">
                    <Input
                      id="quick-connect-email"
                      data-testid="quick-connect-email-input"
                      type="email"
                      value={quickEmail}
                      onChange={(e) => setQuickEmail(e.target.value)}
                      placeholder="you@company.com"
                      className="h-9 text-xs flex-1"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      className="h-9 px-3.5 text-xs shrink-0 cursor-pointer"
                      data-testid="quick-detect-email-btn"
                      disabled={busyAction !== null}
                    >
                      {busyAction === "discover" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <>
                          <span>Continue</span>
                          <ArrowRight className="h-3.5 w-3.5 ml-1" />
                        </>
                      )}
                    </Button>
                  </div>
                  {liveHint && (
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                      <Wand2 className="h-3 w-3 text-primary shrink-0" />
                      <span>
                        {liveHint.detectedVia === "domain" ? (
                          <>
                            Detected <strong className="text-foreground">{liveHint.providerName}</strong>
                            {liveHint.imapHost ? ` (${liveHint.imapHost})` : ""}
                          </>
                        ) : (
                          <>
                            Custom domain: click <strong className="text-foreground">Continue</strong> to auto-detect mail server via MX
                          </>
                        )}
                      </span>
                    </p>
                  )}
                </div>

                {/* Quick provider chips */}
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {QUICK_IMAP_CHIPS.map((chip) => {
                    const preset = EMAIL_PROVIDER_PRESETS.find((p) => p.id === chip.id);
                    if (!preset) return null;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => applyImapPreset(preset)}
                        className="rounded-md border border-border/70 bg-muted/40 hover:bg-muted px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </form>

              {/* Privacy guarantee strip */}
              <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 flex items-start gap-2.5 text-[11px] text-muted-foreground">
                <ShieldCheck className="h-4 w-4 text-success shrink-0 mt-0.5" />
                <span>
                  <strong className="text-foreground">Private to you:</strong> Your emails are encrypted at rest and only visible to your account under Postgres RLS. Connect multiple work or personal mailboxes anytime.
                </span>
              </div>

              {backendMode === "local_preview" && (
                <div className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
                    <Sparkles className="h-3.5 w-3.5 text-primary" />
                    Preview mode: test syncing instantly
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] cursor-pointer"
                      disabled={busyAction !== null}
                      onClick={() => void handlePreviewConnect("gmail_oauth")}
                    >
                      Demo Gmail
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 text-[11px] cursor-pointer"
                      disabled={busyAction !== null}
                      onClick={() => void handlePreviewConnect("outlook_oauth")}
                    >
                      Demo Outlook
                    </Button>
                  </div>
                </div>
              )}

              {/* Subtle collapsible admin OAuth callback details */}
              <div className="border-t border-border/60 pt-2.5">
                <button
                  type="button"
                  aria-expanded={showAdminDetails}
                  aria-controls="connect-mail-admin-oauth"
                  onClick={() => setShowAdminDetails((v) => !v)}
                  className="flex w-full items-center justify-between text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <span className="whitespace-nowrap">Workspace admin: OAuth callbacks</span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 transition-transform duration-150",
                      showAdminDetails && "rotate-180",
                    )}
                  />
                </button>
                {showAdminDetails && (
                  <div
                    id="connect-mail-admin-oauth"
                    className="mt-2 rounded-md border border-border/70 bg-muted/25 p-2.5 space-y-2 text-[11px]"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-foreground">
                          <CheckCircle2
                            className={cn(
                              "h-3.5 w-3.5 shrink-0",
                              googleStatus?.configured ? "text-success" : "text-primary",
                            )}
                          />
                          Google OAuth:{" "}
                          {googleStatus?.configured
                            ? "Server OAuth active (offline refresh)"
                            : "1-click Google Popup active (add GOOGLE_OAUTH_CLIENT_ID + SECRET for offline refresh)"}
                        </span>
                        {googleStatus?.redirectUri && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard?.writeText(googleStatus.redirectUri);
                              toast.success("Google callback URI copied");
                            }}
                            className="inline-flex items-center gap-1 text-primary hover:underline shrink-0 cursor-pointer"
                          >
                            <Copy className="h-3 w-3" />
                            Copy URI
                          </button>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-2 pl-5 text-[10px] text-muted-foreground">
                        <span className="font-mono truncate">
                          Branded callback: {window.location.origin}/api/google/oauth/callback
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              `${window.location.origin}/api/google/oauth/callback`,
                            );
                            toast.success("Branded Google callback URI copied");
                          }}
                          className="inline-flex items-center gap-1 text-primary hover:underline shrink-0 cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          Copy
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-foreground">
                        <CheckCircle2
                          className={cn(
                            "h-3.5 w-3.5",
                            outlookStatus?.configured ? "text-success" : "text-muted-foreground",
                          )}
                        />
                        Microsoft 365 OAuth:{" "}
                        {outlookStatus?.configured
                          ? "Ready (Graph API)"
                          : "Set MICROSOFT_OAUTH_CLIENT_ID + SECRET (or use IMAP)"}
                      </span>
                      {outlookStatus?.redirectUri && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(outlookStatus.redirectUri);
                            toast.success("Microsoft callback URI copied");
                          }}
                          className="inline-flex items-center gap-1 text-primary hover:underline shrink-0 cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          Copy URI
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleSubmitImap} className="space-y-3.5">
              {/* If MX detected Google Workspace or Microsoft 365, offer 1-click OAuth right at the top */}
              {detected && (detected.recommendedAuth === "gmail_oauth" || detected.recommendedAuth === "outlook_oauth") && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-foreground">
                      {detected.providerName} detected for {email}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      Recommended: connect in 1 click without needing an App Password.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    className="h-8 text-xs shrink-0 cursor-pointer"
                    disabled={busyAction !== null}
                    onClick={() =>
                      detected.recommendedAuth === "gmail_oauth"
                        ? void handleConnectGmail(email)
                        : void handleConnectOutlook(email)
                    }
                  >
                    {detected.recommendedAuth === "gmail_oauth" ? (
                      <>
                        <AiBrandIcon brand="google" size={14} className="mr-1.5" />
                        Connect with Google
                      </>
                    ) : (
                      <>
                        <AiBrandIcon brand="microsoft" size={14} className="mr-1.5" />
                        Connect with Microsoft
                      </>
                    )}
                  </Button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="imap-email" className="text-xs">
                    Email address
                  </Label>
                  <Input
                    id="imap-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="imap-name" className="text-xs">
                    Label (optional)
                  </Label>
                  <Input
                    id="imap-name"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Work Inbox"
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="imap-pass" className="text-xs flex items-center gap-1.5">
                    <Lock className="h-3 w-3 text-muted-foreground" />
                    App password / mail password
                  </Label>
                  {currentAppPasswordUrl && (
                    <a
                      href={currentAppPasswordUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
                    >
                      Get App Password
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <Input
                  id="imap-pass"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your app password"
                  className="h-9 text-xs font-mono"
                  autoComplete="off"
                />
                {activePreset?.helpText && (
                  <p className="text-[11px] text-muted-foreground">{activePreset.helpText}</p>
                )}
              </div>

              {/* Collapsible auto-filled IMAP & SMTP server details */}
              <div className="rounded-lg border border-border/70 bg-muted/20 overflow-hidden">
                <button
                  type="button"
                  aria-expanded={showServerFields}
                  aria-controls="connect-mail-server-fields"
                  onClick={() => setShowServerFields((v) => !v)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/40 transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground min-w-0 truncate">
                    <Server className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                    <span className="truncate">
                      {imapHost
                        ? `Server: ${imapHost}:${imapPort}${smtpHost ? ` · SMTP ${smtpHost}:${smtpPort}` : ""}`
                        : "Configure IMAP & SMTP servers"}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3.5 w-3.5 text-muted-foreground shrink-0 transition-transform duration-150",
                      showServerFields && "rotate-180",
                    )}
                  />
                </button>

                {showServerFields && (
                  <div
                    id="connect-mail-server-fields"
                    className="p-3 pt-2 border-t border-border/60 space-y-2.5 bg-background/60"
                  >
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2 space-y-1">
                        <Label htmlFor="imap-host" className="text-[11px]">
                          IMAP server (incoming)
                        </Label>
                        <Input
                          id="imap-host"
                          required
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                          placeholder="imap.zoho.in"
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="imap-port" className="text-[11px]">
                          TLS Port
                        </Label>
                        <Input
                          id="imap-port"
                          type="number"
                          value={imapPort}
                          onChange={(e) => setImapPort(e.target.value)}
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2 space-y-1">
                        <Label htmlFor="smtp-host" className="text-[11px]">
                          SMTP server (replies & compose)
                        </Label>
                        <Input
                          id="smtp-host"
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                          placeholder="smtp.zoho.in"
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="smtp-port" className="text-[11px]">
                          Port
                        </Label>
                        <Input
                          id="smtp-port"
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(e.target.value)}
                          className="h-8 text-xs font-mono"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between rounded-md border bg-card px-3 py-2">
                <div>
                  <p className="text-xs font-medium text-foreground">Verify live TLS login before saving</p>
                  <p className="text-[11px] text-muted-foreground">
                    Confirms incoming IMAP works and starts syncing immediately.
                  </p>
                </div>
                <Switch
                  checked={verifyConnection}
                  onCheckedChange={setVerifyConnection}
                  aria-label="Verify live TLS login before saving"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs cursor-pointer"
                  onClick={() => onOpenChange(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 text-xs cursor-pointer"
                  disabled={busyAction !== null}
                >
                  {busyAction === "imap" && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                  Connect & Sync
                </Button>
              </div>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
