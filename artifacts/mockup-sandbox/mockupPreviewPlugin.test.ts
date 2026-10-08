import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { discoverMockupFiles } from "./mockupPreviewPlugin";

test("native discovery finds nested TSX previews but excludes helpers and hidden files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mockup-discovery-"));
  const files = [
    "Overview.tsx", "nested/Detail.tsx", "_Helper.tsx", "_private/Hidden.tsx",
    "nested/_helper.tsx", ".hidden/Hidden.tsx", ".Hidden.tsx", "Other.ts",
  ];
  try {
    for (const file of files) {
      const target = path.join(root, "src/components/mockups", file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, "export default function Preview() { return null; }");
    }
    assert.deepEqual(await discoverMockupFiles(root), [
      "src/components/mockups/Overview.tsx",
      "src/components/mockups/nested/Detail.tsx",
    ]);
    await rm(path.join(root, "src/components/mockups/Overview.tsx"));
    assert.deepEqual(await discoverMockupFiles(root), ["src/components/mockups/nested/Detail.tsx"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("missing preview directories produce an empty list", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "empty-mockups-"));
  try { assert.deepEqual(await discoverMockupFiles(root), []); }
  finally { await rm(root, { recursive: true, force: true }); }
});
