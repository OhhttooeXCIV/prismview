import { mkdir, copyFile, readdir } from "node:fs/promises";
import { authorize } from "./release-gate.mjs";

await authorize(process.env);
await mkdir("dist", { recursive: true });
await copyFile("index.html", "dist/index.html");
for (const [dir, suffix] of [["styles", ".css"], ["src", ".js"]]) {
  await mkdir("dist/" + dir, { recursive: true });
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(suffix)) {
      await copyFile(dir + "/" + entry.name, "dist/" + dir + "/" + entry.name);
    }
  }
}
