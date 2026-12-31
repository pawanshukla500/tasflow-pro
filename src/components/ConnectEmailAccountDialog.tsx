import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Mail,
  ShieldCheck,
  Server,
  ExternalLink,
  Loader2,
  Sparkles,
  CheckCircle2,
  Lock,
  Copy,
  AlertCircle,
} from "lucide-react";
import {
  EMAIL_PROVIDER_PRESETS,
  type EmailBackendMode,
  type EmailProviderPreset,
  type ConnectImapInput,
} from "@/lib/emailIntegration";
import { getGoogleOAuthStatus, type GoogleOAuthStatus } from "@/lib/googleIntegration";
import { cn } from "@/lib/utils";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { toast } from "sonner";

interface ConnectEmailAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  backendMode: EmailBackendMode;
  onConnectGmailOAuth: (redirectTo?: string) => Promise<void>;
  onConnectImap: (input: ConnectImapInput) => Promise<unknown>;
  onConnectPreviewMailbox: (emailAddress: string, displayName?: string) => Promise<unknown>;
  onAfterConnect?: () => Promise<void> | void;
}

export function ConnectEmailAccountDialog({
  open,
  onOpenChange,
  backendMode,
  onConnectGmailOAuth,
  onConnectImap,
  onConnectPreviewMailbox,
  onAfterConnect,
}: ConnectEmailAccountDialogProps) {
  const [selectedPresetId, setSelectedPresetId] = useState<string>("gmail_oauth");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [imapHost, setImapHost] = useState("imap.gmail.com");
  const [imapPort, setImapPort] = useState("993");
  const [smtpHost, setSmtpHost] = useState("smtp.gmail.com");
  const [smtpPort, setSmtpPort] = useState("465");
  const [verifyConnection, setVerifyConnection] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [oauthStatus, setOauthStatus] = useState<GoogleOAuthStatus | null>(null);

  useEffect(() => {
    if (!open || selectedPresetId !== "gmail_oauth") return;
    let active = true;
    void getGoogleOAuthStatus().then((st) => {
      if (active) setOauthStatus(st);
    });
    return () => {
      active = false;
    };
  }, [open, selectedPresetId]);

  const selectedPreset: EmailProviderPreset =
    EMAIL_PROVIDER_PRESETS.find((p) => p.id === selectedPresetId) || EMAIL_PROVIDER_PRESETS[0];

  const handleSelectPreset = (preset: EmailProviderPreset) => {
    setSelectedPresetId(preset.id);
    if (preset.provider === "imap") {
      setImapHost(preset.imapHost || "");
      setImapPort(String(preset.imapPort || 993));
      setSmtpHost(preset.smtpHost || "");
      setSmtpPort(String(preset.smtpPort || 465));
    }
  };

  const resetForm = () => {
    setEmail("");
    setDisplayName("");
    setPassword("");
  };

  const handleGmailOAuth = async () => {
    setSubmitting(true);
    try {
      await onConnectGmailOAuth(`${window.location.origin}/inbox`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not launch Google OAuth");
    } finally {
      setSubmitting(false);
    }
  };

  const handlePreviewMailbox = async () => {
    const addr = email.trim() || "ops@youthnic.shop";
    setSubmitting(true);
    try {
      await onConnectPreviewMailbox(addr, displayName.trim() || "Work Mailbox");
      toast.success(`Connected ${addr} and synced messages (local preview)`);
      resetForm();
      onOpenChange(false);
      await onAfterConnect?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to initialize local mailbox");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitImap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim() || !imapHost.trim()) {
      toast.error("Please fill in email address, app password, and IMAP host.");
      return;
    }
    setSubmitting(true);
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
      toast.success(`Connected ${email.trim()}`);
      resetForm();
      onOpenChange(false);
      await onAfterConnect?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to connect email account");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl p-0 overflow-hidden gap-0">
        <DialogHeader className="px-6 py-4 border-b bg-card">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Mail className="h-4 w-4" />
            </div>
            <div>
              <DialogTitle className="text-base font-semibold">Connect email account</DialogTitle>
              <DialogDescription className="text-xs mt-0.5">
                Sync messages directly into your TaskFlow Inbox and turn action items into tasks.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="grid grid-cols-1 md:grid-cols-[210px_minmax(0,1fr)] min-h-[340px]">
          {/* Provider list (Huly Configure / Integrations pattern) */}
          <div className="border-b md:border-b-0 md:border-r bg-sidebar p-2.5 space-y-1">
            <p className="text-xs font-medium text-muted-foreground px-2 py-1">
              Providers
            </p>
            {EMAIL_PROVIDER_PRESETS.map((preset) => {
              const active = preset.id === selectedPresetId;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset)}
                  className={cn(
                    "w-full text-left px-2.5 py-2 rounded-md text-xs font-medium transition-colors flex items-center justify-between gap-2 cursor-pointer",
                    active
                      ? "bg-sidebar-accent text-sidebar-accent-foreground font-semibold"
                      : "text-sidebar-foreground/80 hover:bg-muted/70 hover:text-foreground",
                  )}
                >
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    {preset.id.startsWith("gmail") ? (
                      <AiBrandIcon brand="google" size={14} />
                    ) : preset.id.startsWith("outlook") ? (
                      <AiBrandIcon brand="microsoft" size={14} />
                    ) : (
                      <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate">{preset.name}</span>
                  </span>
                  {preset.provider === "gmail_oauth" && (
                    <Badge variant="secondary" className="text-[9px] px-1.5 py-0 h-4">
                      OAuth
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>

          {/* Configuration panel */}
          <div className="p-5 flex flex-col justify-between bg-background">
            {selectedPreset.provider === "gmail_oauth" ? (
              <div className="space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{selectedPreset.name}</h3>
                  <p className="text-xs text-muted-foreground mt-1 leading-relaxed">
                    {selectedPreset.description}
                  </p>
                </div>

                <div className="rounded-lg border bg-card p-3.5 space-y-2.5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="h-4 w-4 text-success shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-foreground">Per-user encrypted OAuth tokens & RLS isolation</p>
                      <p className="text-muted-foreground mt-0.5">
                        Every team member authenticates with their own Google account. Tokens are AES-256-GCM encrypted server-side and messages are scoped strictly to your user ID.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-foreground">Multi-account Gmail + Google Calendar sync</p>
                      <p className="text-muted-foreground mt-0.5">
                        Uses Google account picker (<code className="font-mono text-[10px]">select_account consent</code>) so any user can link work or personal Gmail and reply straight from Inbox.
                      </p>
                    </div>
                  </div>
                </div>

                {oauthStatus && (
                  <div
                    className={cn(
                      "rounded-lg border p-3 text-xs space-y-2",
                      oauthStatus.configured
                        ? "border-success/30 bg-success/8"
                        : "border-warning/35 bg-warning/8",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                        {oauthStatus.configured ? (
                          <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                        ) : (
                          <AlertCircle className="h-3.5 w-3.5 text-warning" />
                        )}
                        {oauthStatus.configured
                          ? "Google OAuth 2.0 ready for all users"
                          : "Google OAuth setup required on Supabase Edge"}
                      </span>
                      {oauthStatus.redirectUri && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(oauthStatus.redirectUri);
                            toast.success("Callback URI copied");
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline cursor-pointer"
                        >
                          <Copy className="h-3 w-3" />
                          Copy Redirect URI
                        </button>
                      )}
                    </div>
                    {!oauthStatus.configured && (
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        Configure an External Google Cloud OAuth Client with redirect URI{" "}
                        <code className="font-mono text-[10px] text-foreground">
                          {oauthStatus.redirectUri}
                        </code>{" "}
                        and set secrets{" "}
                        <code className="font-mono text-[10px] text-foreground">
                          {oauthStatus.missingSecrets.join(", ")}
                        </code>
                        . See <code className="font-mono text-[10px]">docs/GOOGLE-OAUTH-SETUP.md</code>.
                      </p>
                    )}
                  </div>
                )}

                {backendMode === "local_preview" && (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3.5 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                      <Sparkles className="h-3.5 w-3.5" />
                      Localhost preview mode detected
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      Remote email inbox tables are pending migration approval. Connect a local preview mailbox below to test syncing, reading, replying, and email-to-task workflows on localhost immediately.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <Input
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@youthnic.shop"
                        className="h-9 text-xs bg-background"
                      />
                      <Input
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Display name (optional)"
                        className="h-9 text-xs bg-background"
                      />
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="w-full h-9 text-xs"
                      onClick={handlePreviewMailbox}
                      disabled={submitting}
                    >
                      {submitting ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 mr-1.5" />}
                      Connect & sync preview mailbox
                    </Button>
                  </div>
                )}

                <DialogFooter className="pt-2 border-t gap-2 sm:justify-between">
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                    Cancel
                  </Button>
                  <Button type="button" size="sm" onClick={handleGmailOAuth} disabled={submitting}>
                    {submitting ? (
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                    )}
                    Continue with Google OAuth
                  </Button>
                </DialogFooter>
              </div>
            ) : (
              <form onSubmit={handleSubmitImap} className="space-y-3.5">
                <div>
                  <h3 className="text-sm font-semibold text-foreground">{selectedPreset.name}</h3>
                  <p className="text-xs text-muted-foreground mt-0.5">{selectedPreset.helpText}</p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="imap-email" className="text-xs">Email address</Label>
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
                    <Label htmlFor="imap-name" className="text-xs">Account label</Label>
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
                  <Label htmlFor="imap-pass" className="text-xs flex items-center gap-1.5">
                    <Lock className="h-3 w-3 text-muted-foreground" />
                    App password / IMAP password
                  </Label>
                  <Input
                    id="imap-pass"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="•••• •••• •••• ••••"
                    className="h-9 text-xs font-mono"
                    autoComplete="off"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2 space-y-1.5">
                    <Label htmlFor="imap-host" className="text-xs flex items-center gap-1">
                      <Server className="h-3 w-3 text-muted-foreground" />
                      IMAP server
                    </Label>
                    <Input
                      id="imap-host"
                      required
                      value={imapHost}
                      onChange={(e) => setImapHost(e.target.value)}
                      placeholder="imap.gmail.com"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="imap-port" className="text-xs">TLS Port</Label>
                    <Input
                      id="imap-port"
                      type="number"
                      value={imapPort}
                      onChange={(e) => setImapPort(e.target.value)}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div className="col-span-2 space-y-1.5">
                    <Label htmlFor="smtp-host" className="text-xs">SMTP server (optional)</Label>
                    <Input
                      id="smtp-host"
                      value={smtpHost}
                      onChange={(e) => setSmtpHost(e.target.value)}
                      placeholder="smtp.gmail.com"
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="smtp-port" className="text-xs">Port</Label>
                    <Input
                      id="smtp-port"
                      type="number"
                      value={smtpPort}
                      onChange={(e) => setSmtpPort(e.target.value)}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-md border bg-card px-3 py-2">
                  <div>
                    <p className="text-xs font-medium text-foreground">Verify TLS IMAP login before saving</p>
                    <p className="text-[11px] text-muted-foreground">Credentials are encrypted with AES-GCM server-side.</p>
                  </div>
                  <Switch checked={verifyConnection} onCheckedChange={setVerifyConnection} />
                </div>

                <DialogFooter className="pt-2 border-t gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={submitting}>
                    {submitting && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                    Connect account
                  </Button>
                </DialogFooter>
              </form>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
