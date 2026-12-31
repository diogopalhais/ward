import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listName, resume, startFolder } from "../core/resume.ts";

const ID = "0f9f1a7e-1111-4222-8333-444455556666";
const line = (cwd: string) => JSON.stringify({ type: "user", cwd });

test("an agent resumes in the folder it started in, not the one it moved to", async () => {
  const projects = await mkdtemp(join(tmpdir(), "ward-resume-"));
  const list = listName("/Users/me/my.site");
  await mkdir(join(projects, "another"));
  await mkdir(join(projects, list));
  await writeFile(join(projects, list, `${ID}.jsonl`), ["{cut", line("/Users/me/my.site/docs"), line("/Users/me/my.site"), line("/tmp/x")].join("\n"));
  const ran: string[][] = [];
  const run = async (...a: string[]) => void ran.push(a);
  await resume(ID, { projects, run });
  assert.deepEqual(ran, [["/Users/me/my.site", `claude --resume ${ID}`]]);
});

test("only an id that Claude Code still has reaches the shell", async () => {
  const projects = await mkdtemp(join(tmpdir(), "ward-resume-"));
  const run = async () => assert.fail("nothing may run");
  await assert.rejects(resume(`${ID}; rm -rf x`, { projects, run }), /cannot be resumed/);
  await assert.rejects(resume("../../x", { projects, run }), /cannot be resumed/);
  await assert.rejects(resume(ID, { projects, run }), /no longer has/);
  assert.equal(startFolder(line("/elsewhere"), "-Users-me"), undefined);
});
