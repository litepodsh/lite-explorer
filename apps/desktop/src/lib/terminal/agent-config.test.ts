import { expect, test } from "bun:test";
import { agentConfiguration } from "./agent-config.js";

test("CLI commands quote the program and folder for the target shell", () => {
  expect(agentConfiguration("CLI", "/Lite Explorer/app", "/Jo's files", false))
    .toBe("'/Lite Explorer/app' list --root '/Jo'\\''s files'");
  expect(agentConfiguration("CLI", "C:\\Lite Explorer.exe", "C:\\Jo's files", true))
    .toBe("& 'C:\\Lite Explorer.exe' list --root 'C:\\Jo''s files' | Out-String");
  expect(agentConfiguration("CLI", "/app", null, false)).toBe("");
});

test("the agent prompt and MCP settings use the selected folder verbatim", () => {
  const folder = '/a "quoted" path';
  const config = JSON.parse(agentConfiguration("MCP JSON", "/app", folder, false));
  expect(config.mcpServers["lite-explorer"]).toEqual({ command: "/app", args: ["mcp", "--root", folder] });
  expect(agentConfiguration("Agent prompt", "/app", folder, false))
    .toContain(JSON.stringify(["list", "--root", folder]));
});
