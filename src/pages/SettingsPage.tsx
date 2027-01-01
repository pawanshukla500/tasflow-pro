import { useCallback, useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useTheme, type FontScale } from "@/contexts/ThemeContext";
import { useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { toast } from "sonner";
import {
  Upload,
  Download,
  User,
  Bell,
  Palette,
  Plug,
  Settings2,
  KeyRound,
  Eye,
  EyeOff,
} from "lucide-react";
import { firebaseChangePassword, isFirebaseAuthError } from "@/integrations/firebase/auth";
import { todayIST } from "@/lib/time";
import { PageHeader } from "@/components/PageHeader";
import { AdminSettingsPanel } from "@/components/AdminSettingsPanel";
import { McpTokensPanel } from "@/components/McpTokensPanel";
import { EmailIntegrationsHub } from "@/components/EmailIntegrationsHub";
import {
  type GoogleConnection,
  connectGoogle,
  disconnectGoogle,
  getGoogleConnection,
  syncGoogleCalendar,
} from "@/lib/googleIntegration";

const baseTabs = [
  { id: "profile", label: "Profile", icon: User },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "integrations", label: "Integrations", icon: Plug },
  { id: "appearance", label: "Appearance", icon: Palette },
] as const;

const notificationEvents = [
  { label: "Task assignment emails", dbKey: "task_assigned" as const },
  { label: "Monthly report email", dbKey: "monthly_report" as const },
  { label: "Daily pending briefing (9:30 AM IST, Mon–Sat)", dbKey: "daily_digest" as const },
];

const SettingsPage = () => {
  const { user, refetchProfile, isAdminOrMD } = useAuth();
  const { theme, setTheme, fontScale, setFontScale } = useTheme();
  const { emailInbox, openConnectEmail } = useWorkspaceNav();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = searchParams.get("tab") || "profile";
  const setActiveTab = (tab: string) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [position, setPosition] = useState("");
  const [mobileNo, setMobileNo] = useState("+91 ");
  const [avatarUploading, setAvatarUploading] = useState(false);

  const [emailPrefs, setEmailPrefs] = useState({
    task_assigned: true,
    task_due_reminder: true,
    monthly_report: true,
    daily_digest: true,
  });
  const [whatsappAlerts, setWhatsappAlerts] = useState(true);
  const [prefsReady, setPrefsReady] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);
  const [googleConnection, setGoogleConnection] = useState<GoogleConnection | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleSyncing, setGoogleSyncing] = useState(false);
  const [googleDisconnecting, setGoogleDisconnecting] = useState(false);

  useEffect(() => {
    if (!user?.id) return;
    setName(user.profile?.name || "");
    setPosition(user.profile?.position || "");
    setMobileNo(user.profile?.mobile_no || "+91 ");
  }, [user?.id, user?.profile?.name, user?.profile?.position, user?.profile?.mobile_no]);

  useEffect(() => {
    const googleStatus = searchParams.get("google");
    const gmailStatus = searchParams.get("gmail");
    const reason = searchParams.get("reason");
    if (googleStatus === "connected" || gmailStatus === "connected") {
      toast.success(gmailStatus === "connected" ? "Google Workspace & Gmail connected" : "Google Calendar connected");
      const next = new URLSearchParams(searchParams);
      next.set("tab", "integrations");
      next.delete("google");
      next.delete("gmail");
      next.delete("reason");
      setSearchParams(next, { replace: true });
      void emailInbox.refresh();
    } else if (googleStatus === "error") {
      toast.error(reason ? `Google connection failed: ${reason}` : "Google connection failed");
      const next = new URLSearchParams(searchParams);
      next.set("tab", "integrations");
      next.delete("google");
      next.delete("reason");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, emailInbox]);

  const refreshGoogleConnection = useCallback(async () => {
    if (!user?.id) return;
    setGoogleLoading(true);
    try {
      setGoogleConnection(await getGoogleConnection());
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to load Google connection");
    } finally {
      setGoogleLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    void refreshGoogleConnection();
  }, [refreshGoogleConnection]);

  useEffect(() => {
    if (!user?.id) return;
    setPrefsReady(false);
    supabase
      .from("notification_preferences")
      .select("task_assigned, task_due_reminder, monthly_report, daily_digest, whatsapp_alerts")
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          toast.error("Failed to load notification preferences");
          return;
        }
        if (data) {
          setEmailPrefs({
            task_assigned: data.task_assigned,
            task_due_reminder: data.task_due_reminder,
            monthly_report: data.monthly_report,
            daily_digest: data.daily_digest ?? true,
          });
          setWhatsappAlerts(data.whatsapp_alerts !== false);
        }
        setPrefsReady(true);
      });
  }, [user?.id]);

  const handleSaveProfile = async () => {
    if (!user) return;
    setSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ name, position, mobile_no: mobileNo })
        .eq("id", user.id);
      if (error) throw error;
      await refetchProfile();
      toast.success("Profile saved successfully");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save profile");
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || !newPassword || !confirmPassword) {
      toast.error("Fill in all password fields");
      return;
    }
    if (newPassword.length < 6) {
      toast.error("New password must be at least 6 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match");
      return;
    }
    setChangingPassword(true);
    try {
      await firebaseChangePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password changed successfully");
    } catch (err: unknown) {
      if (isFirebaseAuthError(err, "auth/wrong-password") || isFirebaseAuthError(err, "auth/invalid-credential")) {
        toast.error("Current password is incorrect");
      } else if (isFirebaseAuthError(err, "auth/weak-password")) {
        toast.error("New password is too weak");
      } else if (isFirebaseAuthError(err, "auth/too-many-requests")) {
        toast.error("Too many attempts — try again in a few minutes");
      } else {
        toast.error(err instanceof Error ? err.message : "Failed to change password");
      }
    } finally {
      setChangingPassword(false);
    }
  };

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("File must be under 2MB");
      return;
    }
    setAvatarUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("folder", "avatars");
      fd.append("filename", file.name);
      const data = await invokeEdgeFunction<{ url?: string }>("firebase-upload", { body: fd });
      if (!data?.url) throw new Error("Upload failed — check Firebase secrets in Supabase Edge Functions");
      const { error: upErr } = await supabase
        .from("profiles")
        .update({ avatar_url: data.url })
        .eq("id", user.id);
      if (upErr) throw upErr;
      await refetchProfile?.();
      toast.success("Profile photo updated");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setAvatarUploading(false);
      e.target.value = "";
    }
  };

  const handleSaveNotifications = async () => {
    if (!user || !prefsReady) return;
    setSaving(true);
    try {
      const { error } = await supabase.from("notification_preferences").upsert({
        user_id: user.id,
        task_assigned: emailPrefs.task_assigned,
        task_due_reminder: emailPrefs.task_due_reminder,
        monthly_report: emailPrefs.monthly_report,
        daily_digest: emailPrefs.daily_digest,
        whatsapp_alerts: whatsappAlerts,
      });
      if (error) throw error;
      toast.success("Notification preferences saved");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to save preferences");
    } finally {
      setSaving(false);
    }
  };

  const handleExportData = async () => {
    if (!user) return;
    try {
      const [{ data: assigneeRows }, { data: tasks }] = await Promise.all([
        supabase.from("task_assignees").select("task_id").eq("user_id", user.id),
        supabase
          .from("tasks")
          .select("id, title, status, priority, due_date, created_at, created_by")
          .order("created_at", { ascending: false }),
      ]);
      const myTaskIds = new Set((assigneeRows || []).map((a) => a.task_id));
      const mine = (tasks || []).filter((t) => myTaskIds.has(t.id) || t.created_by === user.id);
      const csv = [
        "Title,Status,Priority,Due Date,Created",
        ...mine.map((t) =>
          [`"${t.title}"`, t.status, t.priority, t.due_date || "", t.created_at].join(","),
        ),
      ].join("\n");
      const blob = new Blob([csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `taskflow-export-${todayIST()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${mine.length} tasks`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Export failed");
    }
  };

  const handleConnectGoogle = async () => {
    try {
      await connectGoogle(`${window.location.origin}/settings?tab=integrations`, "workspace");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to start Google connection");
    }
  };

  const handleSyncGoogleCalendar = async () => {
    setGoogleSyncing(true);
    try {
      const result = await syncGoogleCalendar();
      await refreshGoogleConnection();
      toast.success(`Google Calendar synced (${result.synced} meetings)`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to sync Google Calendar");
    } finally {
      setGoogleSyncing(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    setGoogleDisconnecting(true);
    try {
      await disconnectGoogle();
      setGoogleConnection(null);
      toast.success("Google disconnected");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to disconnect Google");
    } finally {
      setGoogleDisconnecting(false);
    }
  };

  const getInitials = (n: string) =>
    n
      .split(" ")
      .map((p) => p[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);

  const tabs = isAdminOrMD
    ? [...baseTabs, { id: "admin", label: "Admin", icon: Settings2 }]
    : [...baseTabs];

  return (
    <div className="p-4 md:p-6 lg:p-8 max-w-5xl mx-auto page-enter">
      <PageHeader
        title="Settings"
        description="Manage your profile, email integrations, notifications, and workspace theme."
        actions={
          <Button variant="outline" size="sm" onClick={handleExportData}>
            <Download className="h-3.5 w-3.5 mr-1.5" />
            Export Data
          </Button>
        }
      />

      {/* Mobile / narrow tab bar (on desktop, SecondarySidebar handles section navigation seamlessly) */}
      <nav
        aria-label="Settings sections"
        className="lg:hidden mb-5 flex gap-1 overflow-x-auto rounded-lg border border-border bg-card p-1"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-2 rounded-md text-xs font-medium transition-colors flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === tab.id
                ? "bg-accent text-accent-foreground font-semibold"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <tab.icon className="h-3.5 w-3.5" />
            {tab.label}
          </button>
        ))}
      </nav>

      <div className="space-y-5">
        {activeTab === "profile" && (
          <div className="huly-panel p-6 space-y-6 animate-fade-in">
            <div className="flex items-center gap-4">
              <div className="w-14 h-14 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-lg font-bold relative overflow-hidden">
                {user?.profile?.avatar_url ? (
                  <img
                    src={user.profile.avatar_url}
                    alt=""
                    className="w-full h-full object-cover"
                    decoding="async"
                  />
                ) : (
                  getInitials(user?.profile?.name || "U")
                )}
              </div>
              <div>
                <label className="cursor-pointer">
                  <input type="file" accept="image/jpeg,image/png" className="hidden" onChange={handleAvatarUpload} />
                  <Button variant="outline" size="sm" asChild disabled={avatarUploading}>
                    <span>
                      <Upload className="h-3.5 w-3.5 mr-1.5" />
                      {avatarUploading ? "Uploading..." : "Upload Photo"}
                    </span>
                  </Button>
                </label>
                <p className="text-xs text-muted-foreground mt-1">JPG, PNG. Max 2MB. Stored in Firebase Storage.</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="settings-full-name">Full Name</Label>
                <Input id="settings-full-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-position">Position</Label>
                <Input id="settings-position" value={position} onChange={(e) => setPosition(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-email">Email</Label>
                <Input
                  id="settings-email"
                  value={user?.email || ""}
                  disabled
                  className="opacity-60 font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-mobile-no">Mobile No.</Label>
                <Input
                  id="settings-mobile-no"
                  value={mobileNo}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (!v.startsWith("+91")) setMobileNo("+91 " + v.replace(/^\+?91\s?/, ""));
                    else setMobileNo(v);
                  }}
                  placeholder="+91 XXXXX XXXXX"
                />
                <p className="text-xs text-muted-foreground">WhatsApp task alerts are sent to this number.</p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="settings-role">Role</Label>
                <Input
                  id="settings-role"
                  value={user?.roles[0]?.replace(/_/g, " ") || "Employee"}
                  disabled
                  className="opacity-60 capitalize"
                />
              </div>
            </div>

            <Button onClick={handleSaveProfile} disabled={saving}>
              {saving ? "Saving..." : "Save Changes"}
            </Button>

            <div className="border-t pt-6 space-y-4">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" />
                <h3 className="text-sm font-semibold text-foreground">Change Password</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-2xl">
                <div className="space-y-1.5">
                  <Label htmlFor="settings-current-password">Current password</Label>
                  <Input
                    id="settings-current-password"
                    type={showPasswords ? "text" : "password"}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete="current-password"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="settings-new-password">New password</Label>
                  <Input
                    id="settings-new-password"
                    type={showPasswords ? "text" : "password"}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Min. 6 characters"
                    autoComplete="new-password"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="settings-confirm-password">Confirm new password</Label>
                  <Input
                    id="settings-confirm-password"
                    type={showPasswords ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repeat new password"
                    autoComplete="new-password"
                    onKeyDown={(e) => e.key === "Enter" && handleChangePassword()}
                  />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Button onClick={handleChangePassword} disabled={changingPassword}>
                  {changingPassword ? "Changing…" : "Change Password"}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowPasswords(!showPasswords)}
                  className="text-muted-foreground"
                >
                  {showPasswords ? <EyeOff className="h-3.5 w-3.5 mr-1" /> : <Eye className="h-3.5 w-3.5 mr-1" />}
                  {showPasswords ? "Hide" : "Show"} passwords
                </Button>
              </div>
            </div>
          </div>
        )}

        {activeTab === "notifications" && (
          <div className="space-y-4 animate-fade-in">
            <div className="huly-panel p-6">
              <h2 className="text-base font-semibold text-foreground mb-4">Email Notification Preferences</h2>
              <div className="space-y-4">
                {notificationEvents.map(({ label, dbKey }) => (
                  <div key={dbKey} className="flex items-center justify-between py-1">
                    <span className="text-sm text-foreground">{label}</span>
                    <div className="flex items-center gap-2">
                      <Switch
                        checked={emailPrefs[dbKey]}
                        onCheckedChange={() =>
                          setEmailPrefs((prev) => ({ ...prev, [dbKey]: !prev[dbKey] }))
                        }
                      />
                      <span className="text-xs text-muted-foreground">Email</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <div className="huly-panel p-6">
              <h2 className="text-base font-semibold text-foreground mb-1">WhatsApp alerts</h2>
              <p className="text-xs text-muted-foreground mb-4">
                Assignment alerts and the daily pending-task digest go to the mobile number on your profile (with country code). Reply Complete on an assignment to mark that task done.
              </p>
              <div className="flex items-center justify-between py-1">
                <span className="text-sm text-foreground">WhatsApp (assignment + daily digest)</span>
                <div className="flex items-center gap-2">
                  <Switch checked={whatsappAlerts} onCheckedChange={setWhatsappAlerts} />
                  <span className="text-xs text-muted-foreground">WhatsApp</span>
                </div>
              </div>
            </div>
            <Button onClick={handleSaveNotifications} disabled={saving || !prefsReady}>
              {saving ? "Saving..." : "Save Preferences"}
            </Button>
          </div>
        )}

        {activeTab === "integrations" && (
          <div className="space-y-6 animate-fade-in">
            <div className="huly-panel p-6">
              <EmailIntegrationsHub
                emailInbox={emailInbox}
                onOpenConnectDialog={openConnectEmail}
                googleConnection={googleConnection}
                googleLoading={googleLoading}
                googleSyncing={googleSyncing}
                googleDisconnecting={googleDisconnecting}
                onConnectGoogleCalendar={handleConnectGoogle}
                onSyncGoogleCalendar={handleSyncGoogleCalendar}
                onDisconnectGoogle={handleDisconnectGoogle}
              />
            </div>

            <div className="huly-panel p-6">
              <McpTokensPanel />
            </div>
          </div>
        )}

        {activeTab === "appearance" && (
          <div className="huly-panel p-6 space-y-6 animate-fade-in">
            <div>
              <h2 className="text-base font-semibold text-foreground">Appearance & Typography</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Huly-inspired neutral studio surfaces paired with IBM Plex Sans & IBM Plex Mono.
              </p>
            </div>

            <div className="space-y-3">
              <Label>Theme</Label>
              <div className="flex gap-3 flex-wrap">
                {[
                  {
                    id: "light" as const,
                    label: "Light Studio",
                    rail: "bg-[#F5F5F8] border-r border-[#DFE2E8]",
                    sidebar: "bg-[#FBFBFC] border-r border-[#E4E7ED]",
                    canvas: "bg-[#F1F1F4]",
                    card: "bg-white border border-[#DFE2E8]",
                  },
                  {
                    id: "dark" as const,
                    label: "Dark Obsidian",
                    rail: "bg-[#0E0F10] border-r border-[#242830]",
                    sidebar: "bg-[#0E0F10] border-r border-[#242830]",
                    canvas: "bg-[#161719]",
                    card: "bg-[#1C1E22] border border-[#282C34]",
                  },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={theme === t.id}
                    onClick={() => {
                      setTheme(t.id);
                      toast.success(`Theme: ${t.label}`);
                    }}
                    className={`flex flex-col items-start gap-2.5 p-3 rounded-lg border-2 transition-colors cursor-pointer w-44 ${
                      theme === t.id
                        ? "border-primary bg-primary/5"
                        : "border-border hover:border-muted-foreground/40"
                    }`}
                  >
                    <div className={`w-full h-20 rounded-md overflow-hidden border flex ${t.canvas}`}>
                      <div className={`w-3.5 h-full shrink-0 ${t.rail}`} />
                      <div className={`w-9 h-full shrink-0 ${t.sidebar}`} />
                      <div className="flex-1 p-2 space-y-1.5">
                        <div className={`h-3 w-12 rounded-xs ${t.card}`} />
                        <div className={`h-8 w-full rounded-xs ${t.card}`} />
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-foreground">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <Label>Interface Density (Font Scale)</Label>
              <Select value={fontScale} onValueChange={(v) => setFontScale(v as FontScale)}>
                <SelectTrigger className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="compact">Compact (14px root — high density)</SelectItem>
                  <SelectItem value="normal">Default (16px root — balanced)</SelectItem>
                  <SelectItem value="large">Comfortable (17px root — larger text)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        {activeTab === "admin" && isAdminOrMD && (
          <div className="huly-panel p-6 animate-fade-in">
            <AdminSettingsPanel />
          </div>
        )}
      </div>
    </div>
  );
};

export default SettingsPage;
