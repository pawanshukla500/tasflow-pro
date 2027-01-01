import { ReactNode } from "react";
import { Shield, Lock } from "lucide-react";
import { BrandLogo, BrandLockup } from "@/components/BrandLogo";

interface AuthShellProps {
  title: string;
  subtitle: string;
  children: ReactNode;
}

/** Obsidian auth chrome backed entirely by theme tokens. */
export function AuthShell({ title, subtitle, children }: AuthShellProps) {
  return (
    <div className="min-h-screen flex bg-background">
      <aside className="hidden lg:flex lg:w-[44%] relative overflow-hidden bg-auth-canvas text-auth-ink border-r border-auth-border p-10 xl:p-14 flex-col justify-between">
        <div className="relative z-10">
          <BrandLockup
            size="md"
            tone="onDark"
            invertedText
            subtitle="Secure account recovery"
          />
        </div>

        <div className="relative z-10 space-y-6 max-w-lg">
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-auth-border/60 text-xs font-medium text-auth-ink border border-auth-border">
            <Shield className="w-4 h-4 text-auth-accent" aria-hidden="true" />
            Protected reset flow
          </div>
          <h2 className="font-display text-3xl xl:text-4xl font-semibold leading-[1.15] tracking-tight text-balance text-auth-ink">
            Your workspace, protected.
          </h2>
          <p className="text-sm text-auth-muted leading-relaxed">
            Reset links open on TaskFlow Pro, matching the rest of your workspace.
          </p>
        </div>

        <p className="relative z-10 text-xs text-auth-subtle">
          © {new Date().getFullYear()} TaskFlow Pro
        </p>
      </aside>

      <main className="flex-1 flex items-center justify-center p-6 sm:p-10 relative">
        <div className="relative w-full max-w-[420px]">
          <div className="lg:hidden flex flex-col items-center mb-8">
            <BrandLogo size="xl" tone="auto" className="mb-3" />
            <h1 className="font-display text-xl font-semibold tracking-tight">TaskFlow Pro</h1>
          </div>
          <div className="mb-8">
            <div className="w-10 h-10 rounded-lg bg-primary/10 flex items-center justify-center mb-4 border border-primary/20">
              <Lock className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-semibold tracking-tight">{title}</h2>
            <p className="text-page-desc mt-1.5">{subtitle}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
}
