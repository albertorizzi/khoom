import { spawn } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const pitchDirectory = join(root, "docs", "pitch");
const pitch = join(pitchDirectory, "khoom-pitch.figcraft");
const port = process.env.FIGCRAFT_PORT || "7979";

if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
  console.error("FIGCRAFT_PORT must be a port number between 1 and 65535.");
  process.exit(1);
}

if (!existsSync(pitch)) {
  console.error(`Pitch file not found: ${pitch}`);
  process.exit(1);
}

const macBinaries = [
  "/Applications/FigCraft.app/Contents/MacOS/FigCraft",
  join(homedir(), "Applications", "FigCraft.app", "Contents", "MacOS", "FigCraft"),
];
const binary = process.env.FIGCRAFT_BIN ||
  (process.platform === "darwin" && macBinaries.find((path) => existsSync(path))) ||
  (process.platform === "win32" ? "FigCraft.exe" : "figcraft");

const child = spawn(binary, [
  "--control", port,
  "--automation-read-root", root,
  "--automation-write-root", pitchDirectory,
  "--automation-write-root", realpathSync(tmpdir()),
  pitch,
], { cwd: root, stdio: "inherit" });

child.on("error", (error) => {
  console.error(`Could not start FigCraft: ${error.message}`);
  console.error("Install FigCraft or set FIGCRAFT_BIN to its executable path.");
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  process.exitCode = code ?? (signal ? 1 : 0);
});
