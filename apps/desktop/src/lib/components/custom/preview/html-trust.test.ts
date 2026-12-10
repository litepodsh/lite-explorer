import { describe, expect, test } from "bun:test";
import { htmlTrust, parentFolder, trustHtmlFile, trustHtmlFolder, untrustHtml } from "./html-trust.js";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("html trust", () => {
  test("files start untrusted", () => {
    expect(htmlTrust("/site/index.html", memoryStorage())).toBeNull();
  });

  test("trusting a file covers only that file", () => {
    const storage = memoryStorage();
    trustHtmlFile("/site/index.html", storage);
    expect(htmlTrust("/site/index.html", storage)).toBe("file");
    expect(htmlTrust("/site/other.html", storage)).toBeNull();
  });

  test("trusting a folder covers its files and subfolders", () => {
    const storage = memoryStorage();
    trustHtmlFolder("/site/", storage);
    expect(htmlTrust("/site/index.html", storage)).toBe("folder");
    expect(htmlTrust("/site/docs/page.html", storage)).toBe("folder");
    expect(htmlTrust("/site-old/index.html", storage)).toBeNull();
  });

  test("handles Windows paths", () => {
    const storage = memoryStorage();
    trustHtmlFolder("C:\\site", storage);
    expect(htmlTrust("C:\\site\\index.html", storage)).toBe("folder");
    expect(htmlTrust("C:\\site2\\index.html", storage)).toBeNull();
    expect(parentFolder("C:\\site\\index.html")).toBe("C:\\site");
  });

  test("untrusting removes the file and covering folders", () => {
    const storage = memoryStorage();
    trustHtmlFile("/site/docs/page.html", storage);
    trustHtmlFolder("/site", storage);
    trustHtmlFolder("/other", storage);
    untrustHtml("/site/docs/page.html", storage);
    expect(htmlTrust("/site/docs/page.html", storage)).toBeNull();
    expect(htmlTrust("/other/a.html", storage)).toBe("folder");
  });

  test("ignores corrupt storage", () => {
    const storage = memoryStorage();
    storage.setItem("html-trust", "{not json");
    expect(htmlTrust("/site/index.html", storage)).toBeNull();
  });

  test("parent folder of top level and bare names", () => {
    expect(parentFolder("/index.html")).toBe("/");
    expect(parentFolder("index.html")).toBe("");
  });
});
