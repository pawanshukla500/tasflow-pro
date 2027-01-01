import { useId, useMemo } from "react";
import { cn } from "@/lib/utils";

import openaiSvg from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import claudeColorSvg from "@lobehub/icons-static-svg/icons/claude-color.svg?raw";
import claudeCodeColorSvg from "@lobehub/icons-static-svg/icons/claudecode-color.svg?raw";
import grokSvg from "@lobehub/icons-static-svg/icons/grok.svg?raw";
import xaiSvg from "@lobehub/icons-static-svg/icons/xai.svg?raw";
import cursorSvg from "@lobehub/icons-static-svg/icons/cursor.svg?raw";
import antigravityColorSvg from "@lobehub/icons-static-svg/icons/antigravity-color.svg?raw";
import codexColorSvg from "@lobehub/icons-static-svg/icons/codex-color.svg?raw";
import windsurfSvg from "@lobehub/icons-static-svg/icons/windsurf.svg?raw";
import mcpSvg from "@lobehub/icons-static-svg/icons/mcp.svg?raw";
import geminiColorSvg from "@lobehub/icons-static-svg/icons/gemini-color.svg?raw";
import googleColorSvg from "@lobehub/icons-static-svg/icons/google-color.svg?raw";
import microsoftColorSvg from "@lobehub/icons-static-svg/icons/microsoft-color.svg?raw";
import anthropicSvg from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import hermesAgentSvg from "@lobehub/icons-static-svg/icons/hermesagent.svg?raw";
import openclawColorSvg from "@lobehub/icons-static-svg/icons/openclaw-color.svg?raw";
import n8nColorSvg from "@lobehub/icons-static-svg/icons/n8n-color.svg?raw";
import lobotSvg from "@lobehub/icons-static-svg/icons/lobot.svg?raw";

export type AiBrandId =
  | "chatgpt"
  | "openai"
  | "claude"
  | "claude-code"
  | "desktop"
  | "grok"
  | "xai"
  | "cursor"
  | "antigravity"
  | "codex"
  | "windsurf"
  | "vscode"
  | "mcp"
  | "gemini"
  | "google"
  | "microsoft"
  | "anthropic"
  | "hermes"
  | "openbot"
  | "openclaw"
  | "n8n"
  | "bot";

const BRAND_SVG_MAP: Record<AiBrandId, string> = {
  chatgpt: openaiSvg,
  openai: openaiSvg,
  claude: claudeColorSvg,
  "claude-code": claudeCodeColorSvg,
  desktop: claudeColorSvg,
  grok: grokSvg,
  xai: xaiSvg,
  cursor: cursorSvg,
  antigravity: antigravityColorSvg,
  codex: codexColorSvg,
  windsurf: windsurfSvg,
  vscode: windsurfSvg,
  mcp: mcpSvg,
  gemini: geminiColorSvg,
  google: googleColorSvg,
  microsoft: microsoftColorSvg,
  anthropic: anthropicSvg,
  hermes: hermesAgentSvg,
  openbot: openclawColorSvg,
  openclaw: openclawColorSvg,
  n8n: n8nColorSvg,
  bot: lobotSvg,
};

/**
 * Scope internal SVG ids (masks, gradients, clipPaths) per component instance
 * so multiple renders of multi-color icons like Antigravity never collide.
 */
function scopeSvgIds(raw: string, uid: string): string {
  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = new Set<string>();
  raw.replace(/\bid="([^"]+)"/g, (_match, id: string) => {
    ids.add(id);
    return _match;
  });
  if (ids.size === 0) return raw;
  let scoped = raw;
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = `${id}-${safeUid}`;
    scoped = scoped
      .replace(new RegExp(`id="${escaped}"`, "g"), `id="${next}"`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, "g"), `url(#${next})`)
      .replace(new RegExp(`href="#${escaped}"`, "g"), `href="#${next}"`);
  }
  return scoped;
}

export function resolveAiBrandFromHint(hint?: string | null): AiBrandId {
  const norm = (hint || "").trim().toLowerCase();
  if (norm.includes("hermes")) return "hermes";
  if (norm.includes("openbot") || norm.includes("openclaw") || norm.includes("claw")) return "openbot";
  if (norm.includes("n8n")) return "n8n";
  if (norm.includes("codex")) return "codex";
  if (norm.includes("chatgpt") || norm.includes("openai")) return "chatgpt";
  if (norm.includes("claude-code") || norm.includes("claude code")) return "claude-code";
  if (norm.includes("claude") || norm.includes("anthropic")) return "claude";
  if (norm.includes("grok")) return "grok";
  if (norm.includes("xai")) return "xai";
  if (norm.includes("cursor")) return "cursor";
  if (norm.includes("antigravity")) return "antigravity";
  if (norm.includes("windsurf") || norm.includes("vscode") || norm.includes("vs code")) return "windsurf";
  if (norm.includes("gemini")) return "gemini";
  if (norm.includes("google") || norm.includes("gmail")) return "google";
  if (norm.includes("microsoft") || norm.includes("outlook")) return "microsoft";
  if (norm.includes("bot") || norm.includes("agent") || norm.includes("telegram") || norm.includes("discord")) {
    return "bot";
  }
  return "mcp";
}

interface AiBrandIconProps {
  brand: AiBrandId;
  size?: number;
  className?: string;
  label?: string;
}

/**
 * Renders official AI model, provider, bot, and agent brand SVG marks sourced from
 * `@lobehub/icons-static-svg` (per https://icons.lobehub.com/skills.md).
 */
export function AiBrandIcon({ brand, size = 18, className, label }: AiBrandIconProps) {
  const uid = useId();
  const raw = BRAND_SVG_MAP[brand] || mcpSvg;
  const html = useMemo(() => scopeSvgIds(raw, uid), [raw, uid]);

  return (
    <span
      className={cn(
        "inline-flex items-center justify-center shrink-0 leading-none select-none [&>svg]:w-full [&>svg]:h-full [&>svg]:block",
        className,
      )}
      style={{ width: size, height: size, fontSize: size }}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label}
      data-testid={`ai-brand-icon-${brand}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
