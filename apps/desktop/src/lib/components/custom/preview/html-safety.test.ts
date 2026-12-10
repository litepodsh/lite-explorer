import { describe, expect, test } from "bun:test";
import { analyzeHtmlSafety, loadsRemoteResources } from "./html-safety.js";

describe("analyzeHtmlSafety", () => {
  test("marks static markup with inline CSS as safe", () => {
    const html = `<style>body{color:red}</style><h1>Hi</h1><p class="x">text</p>`;
    const result = analyzeHtmlSafety(html);
    expect(result.level).toBe("safe");
    expect(result.reasons).toEqual([]);
  });

  test("flags inline scripts", () => {
    const result = analyzeHtmlSafety(`<script>alert(1)</script>`);
    expect(result.level).toBe("caution");
    expect(result.reasons).toEqual(["Runs JavaScript"]);
  });

  test("flags inline event handlers", () => {
    const result = analyzeHtmlSafety(`<button onclick="x()">go</button>`);
    expect(result.reasons).toEqual(["Inline event handlers"]);
  });

  test("flags embedded frames", () => {
    const result = analyzeHtmlSafety(`<iframe src="x"></iframe>`);
    expect(result.reasons).toEqual(["Embeds another page"]);
  });

  test("flags form submissions", () => {
    const result = analyzeHtmlSafety(`<form action="/submit"><button>send</button></form>`);
    expect(result.reasons).toEqual(["Submits data"]);
  });

  test("flags javascript: URIs", () => {
    const result = analyzeHtmlSafety(`<a href="javascript:alert(1)">x</a>`);
    expect(result.reasons).toEqual(["javascript: URLs"]);
  });

  test("flags external network resources", () => {
    const result = analyzeHtmlSafety(`<img src="https://example.com/a.png">`);
    expect(result.reasons).toEqual(["Loads external resources"]);
  });

  test("collects multiple reasons", () => {
    const result = analyzeHtmlSafety(`<script>1</script><a href="https://x.com">y</a>`);
    expect(result.reasons).toEqual(["Runs JavaScript", "Loads external resources"]);
  });
});

describe("loadsRemoteResources", () => {
  test("detects remote images, stylesheets and CSS urls", () => {
    expect(loadsRemoteResources(`<img src="https://example.com/a.png">`)).toBe(true);
    expect(loadsRemoteResources(`<img srcset="//cdn.example.com/a.png 2x">`)).toBe(true);
    expect(loadsRemoteResources(`<link rel="stylesheet" href="https://cdn.example.com/a.css">`)).toBe(true);
    expect(loadsRemoteResources(`<div style="background:url('https://x.com/b.jpg')"></div>`)).toBe(true);
    expect(loadsRemoteResources(`<style>@import "https://fonts.example.com/css";</style>`)).toBe(true);
  });

  test("ignores links and local assets", () => {
    expect(loadsRemoteResources(`<a href="https://example.com">site</a>`)).toBe(false);
    expect(loadsRemoteResources(`<img src="img/logo.png"><link rel="stylesheet" href="style.css">`)).toBe(false);
  });

  test("CSS urls count as external resources for the safety badge", () => {
    expect(analyzeHtmlSafety(`<style>body{background:url(https://x.com/a.png)}</style>`).reasons).toEqual([
      "Loads external resources",
    ]);
  });
});
