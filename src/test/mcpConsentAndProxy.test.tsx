import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import McpOAuthAuthorizePage from "@/pages/McpOAuthAuthorizePage";
import { McpTokensPanel } from "@/components/McpTokensPanel";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u-1", email: "pawan@youthnic.shop" },
    loading: false,
  }),
}));

describe("Compact Animated OAuth Consent Card", () => {
  it("renders a compact consent card for Hermes Agent with grouped scopes and expandable raw scopes", () => {
    const query =
      "?client_id=tfp_cli_hermes&client_name=Hermes%20Agent&redirect_uri=http%3A%2F%2Flocalhost%3A8765%2Foauth%2Fcallback&code_challenge=abc123&code_challenge_method=S256&scope=tasks%3Aread+tasks%3Awrite+projects%3Aread+projects%3Awrite+inbox%3Aread&preview=1";

    render(
      <MemoryRouter initialEntries={[`/oauth/authorize${query}`]}>
        <Routes>
          <Route path="/oauth/authorize" element={<McpOAuthAuthorizePage />} />
        </Routes>
      </MemoryRouter>,
    );

    const card = screen.getByTestId("mcp-oauth-consent-card");
    expect(card.className).toContain("max-w-[388px]");
    expect(screen.getByText("Connect Hermes Agent")).toBeInTheDocument();
    expect(screen.getByText("task.youthnic.shop/mcp")).toBeInTheDocument();
    expect(screen.getByText("localhost:8765")).toBeInTheDocument();
    expect(screen.getByText("Tasks")).toBeInTheDocument();
    expect(screen.getByText("Projects")).toBeInTheDocument();
    expect(screen.getByText("Inbox")).toBeInTheDocument();

    // Raw scopes stay collapsed by default to keep the card compact
    expect(screen.queryByText("tasks:read")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /5 scopes/i }));
    expect(screen.getByText("tasks:read")).toBeInTheDocument();
    expect(screen.getByText("projects:write")).toBeInTheDocument();

    // Approving in preview mode issues a preview authorization code cleanly
    fireEvent.click(screen.getByTestId("oauth-approve-button"));
    expect(screen.getByText("Connected (Preview code issued)")).toBeInTheDocument();
    expect(
      screen.getByText(/http:\/\/localhost:8765\/oauth\/callback\?code=tfp_code_preview_s256_ok/),
    ).toBeInTheDocument();
  });

  it("safely ignores unsafe redirect_uri protocols in preview mode", () => {
    const query =
      "?client_id=tfp_cli_bot&client_name=Custom%20Bot&redirect_uri=javascript%3Aalert(1)&code_challenge=xyz&preview=1";

    render(
      <MemoryRouter initialEntries={[`/oauth/authorize${query}`]}>
        <Routes>
          <Route path="/oauth/authorize" element={<McpOAuthAuthorizePage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByTestId("oauth-approve-button"));
    expect(
      screen.getByText(/https:\/\/chatgpt\.com\/connector_platform_oauth_redirect\?code=tfp_code_preview_s256_ok/),
    ).toBeInTheDocument();
  });

  it("renders McpTokensPanel cleanly without ReferenceErrors and displays branded HTTPS /mcp URL", () => {
    render(
      <MemoryRouter>
        <McpTokensPanel previewMode={true} />
      </MemoryRouter>,
    );
    expect(screen.getByDisplayValue("https://task.youthnic.shop/mcp")).toBeInTheDocument();
  });
});

describe("Branded HTTPS /mcp proxy & OAuth 2.1 metadata wiring", () => {
  const repoRoot = path.resolve(__dirname, "../..");

  it("wires /mcp, /oauth/*, and /.well-known/oauth-* in nginx.conf and Dockerfile", () => {
    const nginx = fs.readFileSync(path.join(repoRoot, "nginx.conf"), "utf8");
    const dockerfile = fs.readFileSync(path.join(repoRoot, "Dockerfile"), "utf8");
    const entrypoint = fs.readFileSync(path.join(repoRoot, "docker/docker-entrypoint.sh"), "utf8");
    const protectedRes = fs.readFileSync(
      path.join(repoRoot, "docker/oauth-protected-resource.json.template"),
      "utf8",
    );
    const authServer = fs.readFileSync(
      path.join(repoRoot, "docker/oauth-authorization-server.json.template"),
      "utf8",
    );
    const deployScript = fs.readFileSync(
      path.join(repoRoot, "scripts/deploy-supabase.sh"),
      "utf8",
    );

    expect(nginx).toContain("location = /mcp");
    expect(nginx).toContain("proxy_pass ${OAUTH_SUPABASE_URL}/functions/v1/mcp-server;");
    expect(nginx).toContain("location = /oauth/register");
    expect(nginx).toContain("location = /oauth/token");
    expect(nginx).toContain("location = /oauth/approve");
    expect(nginx).toContain("location = /oauth/revoke");
    expect(nginx).toContain("location = /.well-known/oauth-protected-resource/mcp");
    expect(nginx).toContain("location = /.well-known/oauth-authorization-server");
    expect(nginx).toContain("location = /.well-known/openid-configuration");
    expect(nginx).toContain("location ^~ /.well-known/");

    expect(dockerfile).toContain("COPY nginx.conf /etc/nginx/default.conf.template");
    expect(dockerfile).toContain(
      "COPY docker/oauth-protected-resource.json.template /etc/oauth-protected-resource.json.template",
    );

    // Shell scripts & nginx template MUST use Unix LF endings so Alpine /bin/sh never fails
    expect(entrypoint.includes("\r")).toBe(false);
    expect(deployScript.includes("\r")).toBe(false);
    expect(nginx.includes("\r")).toBe(false);

    expect(entrypoint).toContain("OAUTH_SUPABASE_HOST");
    expect(entrypoint).toContain("oauth-protected-resource.json");
    expect(protectedRes).toContain('"resource": "${OAUTH_APP_URL}/mcp"');
    expect(authServer).toContain('"token_endpoint": "${OAUTH_APP_URL}/oauth/token"');
    expect(authServer).toContain('"registration_endpoint": "${OAUTH_APP_URL}/oauth/register"');
    expect(authServer).toContain('"none"');
    expect(authServer).toContain('"client_secret_post"');
    expect(deployScript).toContain("mcp-oauth");
    expect(deployScript).toContain("20270101140000_reconcile_mcp_oauth_schema.sql");
  });

  it("has zero missing relative exports across mcp-server and mcp-oauth edge functions", () => {
    const walkTs = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkTs(full));
        else if (full.endsWith(".ts")) out.push(full);
      }
      return out;
    };

    const files = [
      ...walkTs(path.join(repoRoot, "supabase/functions/mcp-server")),
      ...walkTs(path.join(repoRoot, "supabase/functions/mcp-oauth")),
    ];

    const missing: Array<{ file: string; target: string; name?: string; issue: string }> = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      const re = /import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+['"](\.[^'"]+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(src))) {
        if (/^import\s+type\s+\{/.test(match[0])) continue;
        const names = match[1]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .filter((s) => !s.startsWith("type "))
          .map((s) => s.split(/\s+as\s+/)[0].trim());
        const target = path.resolve(path.dirname(file), match[2]);
        if (!fs.existsSync(target)) {
          missing.push({ file, target, issue: "FILE_NOT_FOUND" });
          continue;
        }
        const tsrc = fs.readFileSync(target, "utf8");
        for (const name of names) {
          const expRe = new RegExp(
            `export\\s+(?:async\\s+)?(?:function|const|let|var|class|enum)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
          );
          if (!expRe.test(tsrc)) {
            missing.push({ file, target, name, issue: "MISSING_EXPORT" });
          }
        }
      }
    }

    expect(files.length).toBeGreaterThanOrEqual(16);
    expect(missing).toEqual([]);
  });
});
