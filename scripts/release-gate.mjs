import { setTimeout as sleep } from "node:timers/promises";

const repo = "OhhttooeXCIV/prismview";
const required = ["security-and-unit", "mobile-browser", "legacy-scan"];

async function github(path) {
  const res = await fetch("https://api.github.com/repos/" + repo + path, {
    signal: AbortSignal.timeout(10000),
    headers: { Accept: "application/vnd.github+json", "Cache-Control": "no-cache" }
  });
  if (!res.ok) throw new Error("GitHub verification failed: HTTP " + res.status);
  return res.json();
}

export async function authorize(env, get = github, wait = sleep) {
  if (env.VERCEL_ENV === "preview" && env.VERCEL_TARGET_ENV !== "production") return;
  const sha = env.VERCEL_GIT_COMMIT_SHA;
  if (env.VERCEL_ENV !== "production" || env.VERCEL_GIT_COMMIT_REF !== "main" ||
      !/^[0-9a-f]{40}$/.test(sha) || env.VERCEL_GIT_REPO_OWNER !== "OhhttooeXCIV" ||
      env.VERCEL_GIT_REPO_SLUG !== "prismview") throw new Error("Missing or unexpected production identity");

  // The public workflow endpoint needs no repository or deployment secrets.
  const query = "/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=1&head_sha=" + sha;
  const latest = async () => (await get(query)).workflow_runs[0];
  for (let poll = 0; poll < 30; poll++) {
    const run = await latest();
    if (!run || run.status !== "completed") {
      await wait(15000);
      continue;
    }
    if (run.head_sha !== sha || run.head_branch !== "main" || run.event !== "push" ||
        run.path !== ".github/workflows/ci.yml" || run.head_repository?.full_name !== repo ||
        run.conclusion !== "success") throw new Error("Production blocked by main CI: " + run.conclusion);

    const { jobs, total_count } = await get(`/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
    if (total_count !== jobs.length || jobs.some(job => job.status !== "completed" ||
        job.head_sha !== sha || job.conclusion !== "success") ||
        !required.every(name => jobs.some(job => job.name === name))) {
      throw new Error("Missing or unsuccessful release gate");
    }
    const final = await latest();
    if (final?.id !== run.id || final.run_attempt !== run.run_attempt ||
        final.status !== "completed" || final.conclusion !== "success" ||
        (await get("/git/ref/heads/main")).object.sha !== sha) {
      throw new Error("Superseded release candidate");
    }
    console.log(`Verified main ${sha} against GitHub Actions run ${run.id}, attempt ${run.run_attempt}`);
    return;
  }
  throw new Error("Timed out waiting for main CI");
}
