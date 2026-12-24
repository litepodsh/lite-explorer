import type { APIRoute } from "astro";
import { cliInstall, faq, featureList, highlights, keys, legal, preview, site } from "../lib/content";

export const prerender = true;

export const GET: APIRoute = () => {
  const body = `# ${site.name} — full reference

${site.description}

Tagline: ${site.tagline}
Version: ${site.version} · License: ${site.license} · Publisher: ${legal.publisher} (${legal.email})
Platforms: ${site.platforms.join(", ")} · Stack: ${site.stack}
Website: ${site.url}/ · Source: ${site.repo} · Download: ${site.download}

## Features

${featureList.map((f) => `- ${f}`).join("\n")}

## Highlights

${highlights.map((h) => `### ${h.title} (${h.tag})\n${h.body}`).join("\n\n")}

## Built-in previews

${preview.map((p) => `- ${p}`).join("\n")}

## Keyboard shortcuts (macOS notation)

${keys.map((k) => `- ${k.combo.join(" ")}: ${k.label}`).join("\n")}

## Install

Download the build for your platform from ${site.download}.

${site.platforms.map((platform) => `- ${platform} — ${cliInstall[platform]}`).join("\n")}

## CLI and MCP for agents

Run lite-explorer --help --json after restarting your shell. Use an absolute --root and relative item paths.
Read-only commands emit one JSON object on stdout. Errors go to stderr with exit 1 for operation failures or 2 for usage errors.

- lite-explorer list --root "$PWD" [folder] [--offset N] returns 200 entries per page. Use nextOffset until null.
- lite-explorer search --root "$PWD" <query> [folder] matches names ignoring case. Check truncated.
- lite-explorer info --root "$PWD" <path> returns metadata.
- lite-explorer read --root "$PWD" <file> returns up to 64 KiB of UTF-8 text. Check truncated.
- lite-explorer mcp --root "$PWD" serves the same four tools over stdio. The folder can include hidden files.

## FAQ

${faq.map((item) => `### ${item.q}\n${item.a}`).join("\n\n")}
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
