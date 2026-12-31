#!/usr/bin/env node
// The main server: Ward's API, and the built page (core/page.ts). The login
// agent and `ward` run this. For work on Ward itself, scripts/dev.sh runs
// Vite's own server, which follows every change to a file.
import { fileURLToPath } from "node:url";
import { preview } from "vite";
import { ensurePage } from "../core/page.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
process.chdir(root);
await ensurePage(root);
const server = await preview({ root });
server.printUrls();
