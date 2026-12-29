// Run: pnpm test. Checks that no file the window loads needs Node: in a browser that is a blank page.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("the window's files import nothing from Node", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const seen = new Set<string>();
  const visit = (file: string, from: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    // Imports of types only leave nothing in the browser.
    for (const [, spec] of readFileSync(file, "utf8").matchAll(/^(?:import|export)\s(?!type\b)[^;]*?from\s+"([^"]+)";/gms)) {
      assert.ok(!spec!.startsWith("node:"), `${file.slice(root.length)} imports ${spec}, and ${from} loads it in the window`);
      const base = spec!.startsWith("@/") ? resolve(root, "src", spec!.slice(2)) : spec!.startsWith(".") ? resolve(dirname(file), spec!) : undefined;
      const path = base && [base, `${base}.ts`, `${base}.tsx`].find((p) => /\.tsx?$/.test(p) && existsSync(p));
      if (path) visit(path, file.slice(root.length));
    }
  };
  for (const entry of ["src/main.tsx", "src/phone/main.tsx"]) visit(resolve(root, entry), entry);
  assert.ok(seen.size > 40, "it followed the imports");
});
