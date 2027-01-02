import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { sendPasswordResetEmail } from "@/lib/passwordReset";
import { ArrowLeft, Building2, Eye, EyeOff, Loader2 } from "lucide-react";
import { BrandLogo } from "@/components/BrandLogo";
import { AiBrandIcon } from "@/components/AiBrandIcon";
import { HulyGlassButton } from "@/components/HulyGlassButton";

type LoginViewMode = "signin" | "signup" | "forgot" | "google_org";

/**
 * Huly-inspired Centered Obsidian Sign-In Page.
 * Features buttery transitions between Sign In, Google Sign-In, Organization Sign Up,
 * post-Google workspace onboarding, and Password Reset.
 */
const Login = () => {
  const navigate = useNavigate();
  const [mode, setMode] = useState<LoginViewMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [orgName, setOrgName] = useState("");
  const [orgDomain, setOrgDomain] = useState("");
  const [domainType, setDomainType] = useState<"custom" | "public">("custom");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [resetEmail, setResetEmail] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const {
    user,
    signIn,
    signInWithGoogle,
    signOut,
    registerOrganization,
    registerOrganizationWithAccount,
  } = useAuth();
  const { toast } = useToast();

  // If a Google user signed in (popup or redirect) and doesn't belong to an org yet,
  // smoothly present the 1-step workspace creation screen pre-filled with their Google profile.
  useEffect(() => {
    if (user && user.needsOrganization) {
      const userEmail = user.email || "";
      setEmail(userEmail);
      setName(user.profile?.name || userEmail.split("@")[0] || "");
      const domain = userEmail.split("@")[1] || "";
      const isPublic = /^(gmail\.com|googlemail\.com|outlook\.com|yahoo\.com|hotmail\.com)$/i.test(
        domain,
      );
      setDomainType(isPublic ? "public" : "custom");
      setOrgDomain(isPublic ? "" : domain);
      setMode("google_org");
    }
  }, [user]);

  const handleSignIn = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!email.trim() || !password) {
      toast({
        title: "Missing details",
        description: "Please enter your work email and password.",
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      await signIn(email.trim(), password);
    } catch (err: unknown) {
      toast({
        title: "Sign in failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    try {
      const result = await signInWithGoogle({
        loginHint: email.trim() || undefined,
      });
      if (result.redirected) return;
      if (result.needsOrganization) {
        setEmail(result.email);
        setName(result.name);
        const domain = result.email.split("@")[1] || "";
        const isPublic = /^(gmail\.com|googlemail\.com|outlook\.com|yahoo\.com|hotmail\.com)$/i.test(
          domain,
        );
        setDomainType(isPublic ? "public" : "custom");
        setOrgDomain(isPublic ? "" : domain);
        setMode("google_org");
        toast({
          title: "Google account verified",
          description: "Complete your workspace name to finish signing in.",
        });
      }
    } catch (err: unknown) {
      toast({
        title: "Google sign-in failed",
        description: err instanceof Error ? err.message : "Could not sign in with Google",
        variant: "destructive",
      });
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleFinishGoogleOrg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orgName.trim()) {
      toast({
        title: "Workspace name required",
        description: "Enter a name for your organization workspace.",
        variant: "destructive",
      });
      return;
    }
    if (domainType === "custom" && !orgDomain.trim()) {
      toast({
        title: "Domain required",
        description: "Enter your organization domain or switch to Public email.",
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      await registerOrganization({
        orgName: orgName.trim(),
        domain: domainType === "custom" ? orgDomain.trim() : undefined,
        domainType,
        allowPublicEmail: domainType === "public",
      });
      toast({ title: "Workspace ready", description: "Welcome to TaskFlow Pro." });
    } catch (err: unknown) {
      toast({
        title: "Could not create workspace",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleOrgRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password || !name.trim() || !orgName.trim()) {
      toast({
        title: "Missing details",
        description: "Fill in organization name, full name, email, and password.",
        variant: "destructive",
      });
      return;
    }
    if (domainType === "custom" && !orgDomain.trim()) {
      toast({
        title: "Domain required",
        description: "Enter your organization domain (e.g. company.com) or choose Public email.",
        variant: "destructive",
      });
      return;
    }
    setLoading(true);
    try {
      await registerOrganizationWithAccount({
        email: email.trim(),
        password,
        name: name.trim(),
        orgName: orgName.trim(),
        domain: domainType === "custom" ? orgDomain.trim() : undefined,
        domainType,
        allowPublicEmail: domainType === "public",
      });
      toast({ title: "Organization created", description: "Welcome to TaskFlow Pro." });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Unknown error";
      if (message.includes("auth/wrong-password") || message.includes("INVALID_PASSWORD")) {
        toast({
          title: "Email already registered",
          description:
            "This email is already in use with a different password. Use Forgot password or sign in with Google.",
          variant: "destructive",
        });
      } else {
        toast({ title: "Registration failed", description: message, variant: "destructive" });
      }
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetEmail.trim()) return;
    setResetLoading(true);
    try {
      await sendPasswordResetEmail(resetEmail.trim());
      toast({
        title: "Check your inbox",
        description: `Password reset instructions were dispatched to ${resetEmail.trim()}.`,
      });
      setMode("signin");
      setResetEmail("");
    } catch (err: unknown) {
      toast({
        title: "Could not send reset email",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setResetLoading(false);
    }
  };

  return (
    <div
      className="huly-login-shell min-h-screen w-full flex flex-col justify-between px-4 py-6 sm:px-8"
      data-testid="huly-login-page"
    >
      {/* Top-left subtle back/home control (exact Huly LoginApp rhythm) */}
      <header className="w-full max-w-6xl mx-auto flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            if (mode !== "signin") {
              setMode("signin");
            } else if (import.meta.env.DEV) {
              navigate("/__dev__/workspace?surface=board");
            }
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-auth-muted hover:text-auth-ink transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{mode !== "signin" ? "Back to sign in" : "Home"}</span>
        </button>
      </header>

      {/* Center Floating Obsidian Huly Auth Card */}
      <main className="flex-1 flex flex-col items-center justify-center py-6">
        <div className="huly-login-card w-full max-w-[432px] rounded-2xl p-7 sm:p-9">
          <div className="relative z-10">
            {/* Brand Emblem */}
            <div className="mb-5">
              <BrandLogo size="sm" tone="onDark" alt="TaskFlow Pro" />
            </div>

            {mode === "signin" && (
              <div key="signin" className="huly-step-enter space-y-5">
                <div>
                  <h1 className="font-display text-[26px] font-semibold tracking-tight text-auth-ink leading-tight">
                    Sign in to TaskFlow Pro
                  </h1>
                </div>

                <form onSubmit={(e) => void handleSignIn(e)} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="signin-email" className="text-xs font-medium text-auth-muted">
                      Email
                    </Label>
                    <Input
                      id="signin-email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@work-email.com"
                      className="huly-login-input h-10 rounded-lg px-3.5 text-sm"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label
                        htmlFor="signin-password"
                        className="text-xs font-medium text-auth-muted"
                      >
                        Password
                      </Label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(email);
                          setMode("forgot");
                        }}
                        className="text-[11px] font-medium text-auth-subtle hover:text-auth-ink transition-colors cursor-pointer"
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <Input
                        id="signin-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        placeholder="Enter your password"
                        className="huly-login-input h-10 rounded-lg px-3.5 pr-10 text-sm"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-auth-subtle hover:text-auth-ink transition-colors cursor-pointer"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <HulyGlassButton
                    type="submit"
                    variant="primary"
                    data-testid="login-submit-btn"
                    disabled={loading || googleLoading}
                    className="mt-1 w-full h-11 rounded-full text-[13px] font-semibold flex items-center justify-center cursor-pointer"
                  >
                    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{loading ? "Signing in…" : "Log In"}</span>
                  </HulyGlassButton>
                </form>

                {/* OR Divider */}
                <div className="flex items-center gap-3">
                  <span className="h-px flex-1 bg-auth-border" />
                  <span className="text-[11px] font-medium text-auth-subtle">OR</span>
                  <span className="h-px flex-1 bg-auth-border" />
                </div>

                {/* OAuth + Workspace Creation Row */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <HulyGlassButton
                    type="button"
                    variant="secondary"
                    data-testid="login-google-btn"
                    disabled={loading || googleLoading}
                    onClick={() => void handleGoogleSignIn()}
                    className="h-10 rounded-lg px-3 text-xs font-medium flex items-center justify-center cursor-pointer"
                  >
                    {googleLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <AiBrandIcon brand="google" size={15} />
                    )}
                    <span>Sign in with Google</span>
                  </HulyGlassButton>

                  <HulyGlassButton
                    type="button"
                    variant="secondary"
                    data-testid="login-create-org-btn"
                    disabled={loading || googleLoading}
                    onClick={() => setMode("signup")}
                    className="h-10 rounded-lg px-3 text-xs font-medium flex items-center justify-center cursor-pointer"
                  >
                    <Building2 className="h-3.5 w-3.5 text-auth-muted" />
                    <span>Create Workspace</span>
                  </HulyGlassButton>
                </div>
              </div>
            )}

            {mode === "signup" && (
              <div key="signup" className="huly-step-enter space-y-4">
                <div>
                  <h1 className="font-display text-[24px] font-semibold tracking-tight text-auth-ink leading-tight">
                    Create your workspace
                  </h1>
                  <p className="text-xs text-auth-muted mt-1">
                    Register an organization or continue instantly with Google.
                  </p>
                </div>

                <HulyGlassButton
                  type="button"
                  variant="secondary"
                  disabled={loading || googleLoading}
                  onClick={() => void handleGoogleSignIn()}
                  className="w-full h-10 rounded-lg px-3 text-xs font-medium flex items-center justify-center cursor-pointer"
                >
                  {googleLoading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <AiBrandIcon brand="google" size={15} />
                  )}
                  <span>Continue with Google</span>
                </HulyGlassButton>

                <div className="flex items-center gap-3">
                  <span className="h-px flex-1 bg-auth-border" />
                  <span className="text-[11px] font-medium text-auth-subtle">OR</span>
                  <span className="h-px flex-1 bg-auth-border" />
                </div>

                <form onSubmit={(e) => void handleOrgRegister(e)} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Label htmlFor="reg-org" className="text-xs text-auth-muted">
                        Organization
                      </Label>
                      <Input
                        id="reg-org"
                        placeholder="Acme Corp"
                        className="huly-login-input h-9 rounded-lg text-xs"
                        value={orgName}
                        onChange={(e) => setOrgName(e.target.value)}
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="reg-name" className="text-xs text-auth-muted">
                        Full name
                      </Label>
                      <Input
                        id="reg-name"
                        placeholder="Your name"
                        className="huly-login-input h-9 rounded-lg text-xs"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <Label className="text-xs text-auth-muted">Domain type</Label>
                      <Select
                        value={domainType}
                        onValueChange={(v) => setDomainType(v as "custom" | "public")}
                      >
                        <SelectTrigger className="huly-login-input h-9 rounded-lg text-xs cursor-pointer">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="custom">Custom domain</SelectItem>
                          <SelectItem value="public">Public email (Gmail)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {domainType === "custom" && (
                      <div className="space-y-1">
                        <Label htmlFor="reg-domain" className="text-xs text-auth-muted">
                          Domain
                        </Label>
                        <Input
                          id="reg-domain"
                          placeholder="company.com"
                          className="huly-login-input h-9 rounded-lg text-xs"
                          value={orgDomain}
                          onChange={(e) => setOrgDomain(e.target.value.replace(/^@/, ""))}
                        />
                      </div>
                    )}
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="reg-email" className="text-xs text-auth-muted">
                      Admin email
                    </Label>
                    <Input
                      id="reg-email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@work-email.com"
                      className="huly-login-input h-9 rounded-lg text-xs"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="reg-password" className="text-xs text-auth-muted">
                      Password
                    </Label>
                    <div className="relative">
                      <Input
                        id="reg-password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="new-password"
                        placeholder="Minimum 6 characters"
                        className="huly-login-input h-9 rounded-lg pr-9 text-xs"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-auth-subtle hover:text-auth-ink cursor-pointer"
                        aria-label={showPassword ? "Hide password" : "Show password"}
                      >
                        {showPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <HulyGlassButton
                    type="submit"
                    variant="primary"
                    disabled={loading}
                    className="mt-1 w-full h-10 rounded-full text-xs font-semibold flex items-center justify-center cursor-pointer"
                  >
                    {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{loading ? "Creating…" : "Create Organization"}</span>
                  </HulyGlassButton>
                </form>
              </div>
            )}

            {mode === "google_org" && (
              <div key="google_org" className="huly-step-enter space-y-4">
                <div>
                  <h1 className="font-display text-[24px] font-semibold tracking-tight text-auth-ink leading-tight">
                    Name your workspace
                  </h1>
                  <p className="text-xs text-auth-muted mt-1">
                    Signed in with Google as{" "}
                    <span className="text-auth-ink font-medium">{email}</span>.
                  </p>
                </div>

                <form onSubmit={(e) => void handleFinishGoogleOrg(e)} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="google-org-name" className="text-xs text-auth-muted">
                      Organization name
                    </Label>
                    <Input
                      id="google-org-name"
                      placeholder="Your company or team"
                      className="huly-login-input h-10 rounded-lg text-sm"
                      value={orgName}
                      onChange={(e) => setOrgName(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1.5">
                      <Label className="text-xs text-auth-muted">Domain type</Label>
                      <Select
                        value={domainType}
                        onValueChange={(v) => setDomainType(v as "custom" | "public")}
                      >
                        <SelectTrigger className="huly-login-input h-10 rounded-lg text-xs cursor-pointer">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="public">Public Gmail</SelectItem>
                          <SelectItem value="custom">Custom domain</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    {domainType === "custom" && (
                      <div className="space-y-1.5">
                        <Label htmlFor="google-org-domain" className="text-xs text-auth-muted">
                          Domain
                        </Label>
                        <Input
                          id="google-org-domain"
                          placeholder="company.com"
                          className="huly-login-input h-10 rounded-lg text-xs"
                          value={orgDomain}
                          onChange={(e) => setOrgDomain(e.target.value.replace(/^@/, ""))}
                        />
                      </div>
                    )}
                  </div>

                  <HulyGlassButton
                    type="submit"
                    variant="primary"
                    disabled={loading}
                    className="w-full h-11 rounded-full text-xs font-semibold flex items-center justify-center cursor-pointer"
                  >
                    {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{loading ? "Launching…" : "Launch Workspace"}</span>
                  </HulyGlassButton>
                  <button
                    type="button"
                    onClick={async () => {
                      await signOut();
                      setMode("signin");
                    }}
                    className="w-full text-center text-[11px] text-auth-subtle hover:text-auth-ink transition-colors cursor-pointer pt-1"
                  >
                    Use a different account
                  </button>
                </form>
              </div>
            )}

            {mode === "forgot" && (
              <div key="forgot" className="huly-step-enter space-y-4">
                <div>
                  <h1 className="font-display text-[24px] font-semibold tracking-tight text-auth-ink leading-tight">
                    Reset password
                  </h1>
                  <p className="text-xs text-auth-muted mt-1">
                    We will email a secure reset link to your workspace address.
                  </p>
                </div>

                <form onSubmit={(e) => void handleForgotPassword(e)} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <Label htmlFor="reset-email" className="text-xs text-auth-muted">
                      Email
                    </Label>
                    <Input
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      placeholder="name@work-email.com"
                      className="huly-login-input h-10 rounded-lg px-3.5 text-sm"
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <HulyGlassButton
                    type="submit"
                    variant="primary"
                    disabled={resetLoading}
                    className="w-full h-11 rounded-full text-xs font-semibold flex items-center justify-center cursor-pointer"
                  >
                    {resetLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                    <span>{resetLoading ? "Sending…" : "Send Reset Link"}</span>
                  </HulyGlassButton>
                </form>
              </div>
            )}
          </div>
        </div>

        {/* Below-card switcher (exact Image #2 rhythm) */}
        <p className="mt-5 text-xs text-auth-muted">
          {mode === "signup" ? (
            <>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() => setMode("signin")}
                className="font-medium text-auth-ink hover:underline cursor-pointer"
              >
                Sign in
              </button>
            </>
          ) : (
            <>
              Don’t have an account?{" "}
              <button
                type="button"
                onClick={() => setMode("signup")}
                className="font-medium text-auth-ink hover:underline cursor-pointer"
              >
                Sign up
              </button>
            </>
          )}
        </p>
      </main>

      {/* Bottom muted legal footer — live public links for Google OAuth verification */}
      <footer className="w-full text-center text-[11px] text-auth-subtle flex items-center justify-center gap-3 flex-wrap">
        <Link to="/about" className="hover:text-auth-ink transition-colors">
          About &amp; Gmail Security
        </Link>
        <span className="h-3 w-px bg-auth-border" aria-hidden="true" />
        <Link to="/terms" className="hover:text-auth-ink transition-colors">
          Terms of Use
        </Link>
        <span className="h-3 w-px bg-auth-border" aria-hidden="true" />
        <Link to="/privacy" className="hover:text-auth-ink transition-colors">
          Privacy policy
        </Link>
      </footer>
    </div>
  );
};

export default Login;
