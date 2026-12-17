import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { waitForPage } from "./chromium.js";
import { authorize } from "../scripts/release-gate.mjs";

const sha = "a".repeat(40);
const env = { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: sha,
  VERCEL_GIT_COMMIT_REF: "main", VERCEL_GIT_REPO_OWNER: "OhhttooeXCIV", VERCEL_GIT_REPO_SLUG: "prismview" };
function fixture() {
  const run = { id: 3, run_attempt: 1, status: "completed", conclusion: "success",
    path: ".github/workflows/ci.yml", head_repository: { full_name: "OhhttooeXCIV/prismview" },
    head_sha: sha, head_branch: "main", event: "push" };
  const jobs = ["security-and-unit", "mobile-browser", "legacy-scan"].map(name => ({ name, ...run }));
  const ref = { object: { sha } };
  const get = async path => {
    if (path.startsWith("/git/ref/")) return ref;
    if (path.includes("/jobs?")) return { jobs, total_count: jobs.length };
    return { workflow_runs: [run] };
  };
  return { get, run, jobs, ref };
}

test("only successful main push with all gates can publish", async () => {
  const { get, run } = fixture();
  await authorize(env, get);
  run.status = "in_progress";
  await authorize(env, get, async () => { run.status = "completed"; });
  await assert.rejects(authorize({}, get));
  await assert.rejects(authorize({ ...env, VERCEL_GIT_COMMIT_REF: "dev" }, get));
  await assert.rejects(authorize(env, async () => { throw Error("offline"); }));
  await assert.rejects(authorize(env, async () => ({ workflow_runs: [] }), async () => {}), /Timed out/);
});

for (const reason of ["failure", "cancelled", "skipped", "timed_out", "neutral"]) {
  test("blocks " + reason + " workflow or job", async () => {
    const { get, run, jobs } = fixture();
    run.conclusion = reason;
    await assert.rejects(authorize(env, get), /blocked/);
    run.conclusion = "success";
    for (const job of jobs) {
      job.conclusion = reason;
      await assert.rejects(authorize(env, get), /gate/);
      job.conclusion = "success";
    }
  });
}
test("blocks missing jobs, stale commits, reruns and PR results", async () => {
  const { get, run, jobs, ref } = fixture();
  ref.object.sha = "old";
  await assert.rejects(authorize(env, get), /Superseded/);
  ref.object.sha = sha;
  let reads = 0;
  await assert.rejects(authorize(env, path => {
    if (++reads === 3) return { workflow_runs: [{ ...run, run_attempt: 2 }] };
    return get(path);
  }), /Superseded/);
  jobs.pop();
  await assert.rejects(authorize(env, get), /gate/);
  run.event = "pull_request";
  await assert.rejects(authorize(env, get), /blocked/);
});

function browser() {
  return Object.assign(new EventEmitter(), { stderr: new PassThrough(), exitCode: null, signalCode: null });
}
test("cold Chromium startup can exceed the former 20s limit without retrying assertions", async () => {
  let ms = 0;
  const proc = browser();
  const url = await waitForPage(proc, ".", {
    read: async () => "", now: () => ms,
    pause: async delay => {
      ms += delay;
      if (ms === 22000) proc.stderr.write("DevTools listening on ws://127.0.0.1:8888/devtools/browser/1");
    },
    request: async () => ({ ok: true, json: async () => ms < 23000 ? [] :
      [{ type: "page", webSocketDebuggerUrl: "ws://127.0.0.1:8888/devtools/page/1" }] })
  });
  assert.match(url, /page\/1$/);
  assert.equal(ms, 23000);
});
test("a dead browser fails immediately", async () => {
  const proc = browser();
  proc.exitCode = 1;
  await assert.rejects(waitForPage(proc, "."), /exit 1/);
});
