import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import fs from "node:fs";
import path from "path";
import { componentTagger } from "lovable-tagger";

function oauthWellKnownDevPlugin(appUrl: string, supabaseUrl: string): Plugin {
  const renderTemplate = (fileName: string) => {
    const raw = fs.readFileSync(path.resolve(__dirname, "docker", fileName), "utf8");
    return raw
      .replaceAll("${OAUTH_APP_URL}", appUrl)
      .replaceAll("${OAUTH_SUPABASE_URL}", supabaseUrl);
  };

  return {
    name: "taskflow-oauth-well-known-dev",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || "").split("?")[0];
        let templateName: string | null = null;
        if (
          pathname === "/.well-known/oauth-protected-resource" ||
          pathname === "/.well-known/oauth-protected-resource/mcp"
        ) {
          templateName = "oauth-protected-resource.json.template";
        } else if (
          pathname === "/.well-known/oauth-authorization-server" ||
          pathname === "/.well-known/oauth-authorization-server/mcp" ||
          pathname === "/.well-known/openid-configuration" ||
          pathname === "/.well-known/openid-configuration/mcp"
        ) {
          templateName = "oauth-authorization-server.json.template";
        }
        if (!templateName) return next();

        res.setHeader("Access-Control-Allow-Origin", "*");
        res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "authorization, content-type, mcp-protocol-version");
        res.setHeader("Cache-Control", "no-store");
        if (req.method === "OPTIONS") {
          res.statusCode = 204;
          res.end();
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(renderTemplate(templateName));
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const supabaseTarget = (
    env.VITE_SUPABASE_URL || "https://nekdjoquirhecmejuoba.supabase.co"
  ).replace(/\/$/, "");
  const appUrl = (env.VITE_APP_URL || "https://task.youthnic.shop").replace(/\/$/, "");

  return {
    server: {
      host: true,
      port: 8080,
      strictPort: true,
      hmr: {
        overlay: false,
      },
      // Mirror production nginx HTTPS proxy for /mcp and /oauth/* API endpoints
      proxy: {
        "^/mcp(?:/.*)?$": {
          target: supabaseTarget,
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/mcp/, "/functions/v1/mcp-server"),
        },
        "^/oauth/(register|token|approve|revoke)$": {
          target: supabaseTarget,
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/oauth\//, "/functions/v1/mcp-oauth/"),
        },
      },
    },
    plugins: [
      react(),
      oauthWellKnownDevPlugin(appUrl, supabaseTarget),
      mode === "development" && componentTagger(),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
      dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
    },
    build: {
      target: "es2020",
      cssCodeSplit: true,
      sourcemap: false,
      chunkSizeWarningLimit: 700,
      rollupOptions: {
        output: {
          // Keep heavy libs out of the initial entry chunk so route/code-splitting works.
          manualChunks(id) {
            if (!id.includes("node_modules")) return;
            // Do NOT put recharts/d3 into a shared vendor-charts chunk.
            // That split creates a circular TDZ init
            // ("Cannot access 'X' before initialization") and whitescreens
            // the entire app because the entry incorrectly binds shared utils
            // (e.g. clsx/cva) through the charts chunk. Let Vite keep recharts
            // inside the lazy Dashboard/Reports route chunks instead.
            if (id.includes("firebase")) return "vendor-firebase";
            if (id.includes("@supabase")) return "vendor-supabase";
            if (id.includes("@dnd-kit")) return "vendor-dnd";
            if (id.includes("exceljs") || id.includes("/xlsx/") || id.includes("\\xlsx\\")) return "vendor-excel";
            if (
              id.includes("/react/") ||
              id.includes("/react-dom/") ||
              id.includes("react-router") ||
              id.includes("@tanstack/react-query")
            ) {
              return "vendor-react";
            }
            if (id.includes("@radix-ui")) return "vendor-radix";
            if (id.includes("lucide-react")) return "vendor-icons";
          },
        },
      },
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-router-dom",
        "@tanstack/react-query",
        "@supabase/supabase-js",
      ],
    },
  };
});
