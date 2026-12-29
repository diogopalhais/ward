// Run: pnpm test. Checks that a page of another local server cannot read Ward's answers.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer, loadConfigFromFile } from "vite";

test("Ward's server lets no other page on localhost read it", async () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const loaded = await loadConfigFromFile({ command: "serve", mode: "development" }, `${root}vite.config.ts`, root);
  // Ward's own settings, without its plugins: those would start a second watcher.
  const server = await createServer({ configFile: false, root, logLevel: "silent", server: { ...loaded!.config.server, port: 0, strictPort: false, ws: false }, optimizeDeps: { noDiscovery: true } });
  try {
    await server.listen();
    const { port } = server.httpServer!.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/package.json`, { headers: { Origin: "http://localhost:5174" } });
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  } finally {
    await server.close();
  }
});
