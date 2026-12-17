import { readFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";

export async function waitForPage(proc, profile, { timeout = 60000, pause = sleep,
  now = Date.now, read = readFile, request = fetch } = {}) {
  let stderr = "", port, failure, last = "waiting for debug port";
  proc.once("error", error => { failure = error; });
  proc.stderr.setEncoding("utf8").on("data", chunk => {
    stderr = (stderr + chunk).slice(-4000);
    port ??= stderr.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
  });
  const start = now();
  while (now() - start < timeout && !failure && proc.exitCode === null && proc.signalCode === null) {
    try {
      if (!port) {
        const file = await read(path.join(profile, "DevToolsActivePort"), "utf8");
        const candidate = file.split(/\r?\n/)[0];
        if (/^\d+$/.test(candidate) && file.includes("/devtools/browser/")) port = candidate;
      }
      if (port) {
        const response = await request(`http://127.0.0.1:${port}/json/list`, {
          signal: AbortSignal.timeout(3000)
        });
        if (!response.ok) throw new Error("CDP HTTP " + response.status);
        const page = (await response.json()).find(t => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) {
          console.log("Chromium page ready in " + (now() - start) + " ms");
          return page.webSocketDebuggerUrl;
        }
        last = "waiting for the first page";
      }
    } catch (error) { last = error.message; }
    await pause(200);
  }
  throw new Error(`Chromium startup failed after ${now() - start} ms (exit ${proc.exitCode}, signal ${proc.signalCode}): ${failure ?? last}\n${stderr}`);
}
