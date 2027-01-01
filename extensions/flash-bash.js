/**
 * pi-flash-bash
 *
 * Replaces Pi's model-facing `bash` tool and the interactive `!` / `!!` shell
 * backend with fl-bash (flash-sh), a Windows-first Bash-compatible interpreter
 * from https://github.com/LarryE135/fl-bash.
 *
 * The bundled binary is redistributed unmodified under the MIT License. See
 * vendor/win32-x64/ for its license, NOTICE, checksum, and third-party notices.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmod, copyFile, mkdir, readFile, rename, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBashTool, getAgentDir } from "@earendil-works/pi-coding-agent";

/** Pinned SHA-256 of the vendored flash-sh.exe (upstream fl-bash v1.2.9). */
const EXPECTED_SHA256 = "caea9e9248fad499dcbba90d884fb0288324a12b4d48dcb231ec5bd81a12ad82";
const UPSTREAM_VERSION = "1.2.9";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLED_BINARY = path.join(PACKAGE_ROOT, "vendor", "win32-x64", "flash-sh.exe");

/** Maximum timeout Pi's built-in bash tool accepts, in seconds. */
const MAX_TIMEOUT_SECONDS = 2_147_483_647 / 1000;

function isBundledPlatform() {
  return process.platform === "win32" && process.arch === "x64";
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fileMatches(target, expectedHash) {
  try {
    const bytes = await readFile(target);
    return sha256(bytes) === expectedHash;
  } catch {
    return false;
  }
}

let executablePromise;

/**
 * Resolve and verify the flash-sh executable.
 *
 * - `PI_FLASH_SH_PATH` lets users point at a self-built/custom binary (for
 *   example on Linux or macOS). It bypasses the bundled checksum.
 * - Otherwise the bundled Windows x64 binary is verified against the pinned
 *   SHA-256 and copied to a read-only cache copy before execution.
 */
function ensureExecutable() {
  if (!executablePromise) {
    executablePromise = prepareExecutable().catch((error) => {
      // Allow a later call to retry after transient filesystem errors.
      executablePromise = undefined;
      throw error;
    });
  }
  return executablePromise;
}

async function prepareExecutable() {
  const override = process.env.PI_FLASH_SH_PATH;
  if (override) {
    const resolved = path.resolve(override);
    const info = await stat(resolved);
    if (!info.isFile()) throw new Error(`PI_FLASH_SH_PATH is not a file: ${resolved}`);
    return resolved;
  }

  if (!isBundledPlatform()) {
    throw new Error(
      `fl-bash bundled binary only supports Windows x64 (current: ${process.platform} ${process.arch}). ` +
        "Set PI_FLASH_SH_PATH to a flash-sh binary built for this platform.",
    );
  }

  let sourceBytes;
  try {
    sourceBytes = await readFile(BUNDLED_BINARY);
  } catch (error) {
    throw new Error(`Bundled fl-bash binary is missing: ${BUNDLED_BINARY} (${error.message})`);
  }
  const actualHash = sha256(sourceBytes);
  if (actualHash !== EXPECTED_SHA256) {
    throw new Error(
      `Bundled fl-bash SHA-256 mismatch: expected ${EXPECTED_SHA256} (fl-bash v${UPSTREAM_VERSION}), got ${actualHash}. Refusing to execute.`,
    );
  }

  // Use the verified source directly if the cache cannot be prepared.
  try {
    const cacheRoot =
      process.env.PI_FLASH_BASH_CACHE_DIR ||
      path.join(getAgentDir(), "cache", "fl-bash", actualHash);
    const target = path.join(cacheRoot, "flash-sh.exe");

    if (await fileMatches(target, actualHash)) return target;

    await mkdir(cacheRoot, { recursive: true, mode: 0o700 });
    const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
    await copyFile(BUNDLED_BINARY, tmp);
    try {
      await chmod(tmp, 0o444);
    } catch {
      // Best effort on platforms/file systems without POSIX modes.
    }
    try {
      await unlink(target);
    } catch {
      // Target may not exist yet.
    }
    await rename(tmp, target);
    try {
      await chmod(target, 0o444);
    } catch {
      // Best effort.
    }
    return target;
  } catch {
    // Source bytes were already verified above.
    return BUNDLED_BINARY;
  }
}

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === "win32") {
    if (child.pid) {
      try {
        const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          windowsHide: true,
          stdio: "ignore",
        });
        killer.on("error", () => {});
      } catch {
        // Fall back to child.kill below.
      }
    }
    try {
      child.kill();
    } catch {
      // Process may already have exited.
    }
    return;
  }
  if (child.pid) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Fall back to child.kill below.
    }
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // Process may already have exited.
  }
}

function validateTimeout(timeout) {
  if (timeout === undefined) return;
  if (!Number.isFinite(timeout) || timeout <= 0) {
    throw new Error("Invalid timeout: must be a finite number of seconds");
  }
  if (timeout > MAX_TIMEOUT_SECONDS) {
    throw new Error(`Invalid timeout: maximum is ${MAX_TIMEOUT_SECONDS} seconds`);
  }
}

/**
 * Create Pi BashOperations backed by flash-sh.
 *
 * The process is spawned with `flash-sh.exe -c <command>`, stdin ignored, and
 * stdout/stderr streamed to Pi via onData. Timeout and AbortSignal terminate
 * the whole process tree and use the error strings Pi's shell wrapper expects.
 */
export function createFlashBashOperations() {
  return {
    async exec(command, cwd, { onData, signal, timeout, env } = {}) {
      validateTimeout(timeout);
      if (signal?.aborted) throw new Error("aborted");

      const executable = await ensureExecutable();

      let cwdStat;
      try {
        cwdStat = await stat(cwd);
      } catch {
        cwdStat = undefined;
      }
      if (!cwdStat?.isDirectory()) {
        throw new Error(`Working directory does not exist: ${cwd}\nCannot execute bash commands.`);
      }

      const childEnv = {
        ...(env ?? process.env),
        NO_COLOR: "1",
        TERM: "dumb",
      };

      const timeoutMs = timeout === undefined ? undefined : timeout * 1000;

      return await new Promise((resolve, reject) => {
        let settled = false;
        let timer;

        const child = spawn(executable, ["-c", command], {
          cwd,
          env: childEnv,
          windowsHide: true,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"],
        });

        const cleanup = () => {
          if (timer) {
            clearTimeout(timer);
            timer = undefined;
          }
          signal?.removeEventListener("abort", onAbort);
        };

        const finish = (settle, value) => {
          if (settled) return;
          settled = true;
          cleanup();
          settle(value);
        };

        const onAbort = () => {
          killTree(child);
          finish(reject, new Error("aborted"));
        };

        child.stdout?.on("data", (chunk) => onData?.(chunk));
        child.stderr?.on("data", (chunk) => onData?.(chunk));

        child.on("error", (error) => {
          finish(reject, error);
        });

        child.on("close", (code, signalName) => {
          if (signal?.aborted) return finish(reject, new Error("aborted"));
          if (code === null) {
            // Follow the shell convention for signal terminations.
            const signalNumber =
              signalName && typeof os.constants.signals[signalName] === "number"
                ? 128 + os.constants.signals[signalName]
                : 1;
            return finish(resolve, { exitCode: signalNumber });
          }
          finish(resolve, { exitCode: code });
        });

        if (timeoutMs !== undefined) {
          timer = setTimeout(() => {
            killTree(child);
            finish(reject, new Error(`timeout:${timeout}`));
          }, timeoutMs);
        }

        if (signal) {
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener("abort", onAbort, { once: true });
        }
      });
    },
  };
}

/**
 * Resolve the effective flash-sh path/version for diagnostics.
 */
export async function getFlashBashInfo() {
  const executable = await ensureExecutable();
  const override = Boolean(process.env.PI_FLASH_SH_PATH);
  return {
    executable,
    upstreamVersion: override ? "custom" : UPSTREAM_VERSION,
    source: override ? "PI_FLASH_SH_PATH" : "bundled",
  };
}

export default async function flashBashExtension(pi) {
  const customPath = process.env.PI_FLASH_SH_PATH;
  const supported = Boolean(customPath) || isBundledPlatform();

  if (!supported) {
    const message =
      "pi-flash-bash: no bundled flash-sh binary for this platform (Windows x64 only). " +
      "Keeping Pi's built-in bash. Set PI_FLASH_SH_PATH to use a custom build.";
    console.warn(message);
    pi.on("session_start", (_event, ctx) => {
      try {
        ctx.ui.notify(message, "warning");
      } catch {
        // Notification is best effort.
      }
    });
    return;
  }

  const operations = createFlashBashOperations();

  function registerBashTool(commandPrefix) {
    const bashTool = createBashTool(process.cwd(), { operations, commandPrefix });
    // Register under the built-in name to replace Pi's bash tool.
    pi.registerTool({
      ...bashTool,
      name: "bash",
      description:
        `${bashTool.description} This build uses the bundled fl-bash (flash-sh) engine, ` +
        "a Windows-first Bash-compatible interpreter, instead of Git Bash.",
      execute: async (toolCallId, params, signal, onUpdate, ctx) => {
        return bashTool.execute(toolCallId, params, signal, onUpdate, ctx);
      },
    });
  }

  // Action methods such as pi.getSettings() are unavailable during extension
  // loading, so register now and refine the shellCommandPrefix on session_start.
  registerBashTool(undefined);

  // Also route interactive ! / !! commands through fl-bash.
  pi.on("user_bash", () => ({ operations }));

  // Re-register with the current shellCommandPrefix, verify the binary early,
  // and surface checksum/platform problems in the UI.
  pi.on("session_start", async (_event, ctx) => {
    try {
      const settings = pi.getSettings();
      registerBashTool(settings?.shellCommandPrefix);
    } catch {
      // Keep the tool registered without a prefix if settings are unavailable.
    }
    try {
      await ensureExecutable();
    } catch (error) {
      try {
        ctx.ui.notify(`pi-flash-bash: ${error instanceof Error ? error.message : String(error)}`, "error");
      } catch {
        // Notification is best effort.
      }
    }
  });
}
