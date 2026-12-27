import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import flashBashExtension, {
  createFlashBashOperations,
  getFlashBashInfo,
} from "../extensions/flash-bash.js";

const isWindowsX64 = process.platform === "win32" && process.arch === "x64";
const skip = isWindowsX64 ? false : "bundled flash-sh is Windows x64 only";

let tempRoot;

before(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), "pi-flash-bash-test-"));
  process.env.PI_FLASH_BASH_CACHE_DIR = path.join(tempRoot, "cache");
});

after(async () => {
  delete process.env.PI_FLASH_BASH_CACHE_DIR;
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

function makeFakePi() {
  const tools = [];
  const handlers = new Map();
  const pi = {
    getSettings() {
      return {};
    },
    registerTool(tool) {
      tools.push(tool);
    },
    on(name, handler) {
      const list = handlers.get(name) ?? [];
      list.push(handler);
      handlers.set(name, list);
    },
  };
  return { pi, tools, handlers };
}

function makeContext(cwd) {
  return {
    cwd,
    model: undefined,
    thinkingLevel: "off",
    sessionManager: {
      getSessionId: () => "test-session",
      getSessionFile: () => undefined,
    },
  };
}

async function loadExtension() {
  const fake = makeFakePi();
  await flashBashExtension(fake.pi);
  const bash = fake.tools.find((tool) => tool.name === "bash");
  assert.ok(bash, "extension registers an override tool named 'bash'");
  return { ...fake, bash };
}

test("bundled binary verifies and is copied to a read-only cache", { skip }, async () => {
  const info = await getFlashBashInfo();
  assert.equal(info.source, "bundled");
  assert.equal(info.upstreamVersion, "1.2.0");
  assert.ok(path.isAbsolute(info.executable));
  const infoStat = await stat(info.executable);
  assert.equal(infoStat.isFile(), true);
  // Cached copy should live under PI_FLASH_BASH_CACHE_DIR.
  assert.ok(info.executable.startsWith(path.resolve(process.env.PI_FLASH_BASH_CACHE_DIR)));
});

test("overrides the built-in bash tool and executes commands with fl-bash", { skip }, async () => {
  const { bash } = await loadExtension();
  const result = await bash.execute(
    "call-1",
    { command: "echo hello-from-flash-sh" },
    undefined,
    undefined,
    makeContext(tempRoot),
  );
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.exit_code, 0);
  assert.match(result.content[0].text, /hello-from-flash-sh/);
  assert.ok(result.details === undefined || typeof result.details === "object");
});

test("streams stdout and stderr and reports non-zero exit codes", { skip }, async () => {
  const { bash } = await loadExtension();
  const chunks = [];
  const result = await bash.execute(
    "call-2",
    { command: "printf 'out-line\\n'; printf 'err-line\\n' >&2; exit 7" },
    undefined,
    (update) => {
      for (const item of update.content ?? []) {
        if (item.type === "text") chunks.push(item.text);
      }
    },
    makeContext(tempRoot),
  );
  assert.equal(result.isError, true);
  assert.equal(result.structuredContent.exit_code, 7);
  assert.match(result.content[0].text, /out-line/);
  assert.match(result.content[0].text, /err-line/);
  assert.match(result.content[0].text, /Command exited with code 7/);
  assert.ok(chunks.length > 0, "onUpdate receives streamed output");
});

test("enforces timeouts by terminating the process tree", { skip }, async () => {
  const { bash } = await loadExtension();
  const started = Date.now();
  await assert.rejects(
    () =>
      bash.execute(
        "call-3",
        { command: "sleep 5", timeout: 0.4 },
        undefined,
        undefined,
        makeContext(tempRoot),
      ),
    /Command timed out after 0.4 seconds/,
  );
  assert.ok(Date.now() - started < 3000, "timeout resolves promptly");
});

test("honors AbortSignal cancellation", { skip }, async () => {
  const { bash } = await loadExtension();
  const controller = new AbortController();
  const promise = bash.execute(
    "call-4",
    { command: "sleep 5" },
    controller.signal,
    undefined,
    makeContext(tempRoot),
  );
  setTimeout(() => controller.abort(), 150);
  const started = Date.now();
  await assert.rejects(() => promise, /Command aborted/);
  assert.ok(Date.now() - started < 3000, "abort resolves promptly");
});

test("provider operations stream output for user ! commands", { skip }, async () => {
  const { handlers } = await loadExtension();
  const userBashHandlers = handlers.get("user_bash");
  assert.equal(userBashHandlers?.length, 1);
  const response = userBashHandlers[0]({ command: "echo hi", cwd: tempRoot });
  assert.ok(response?.operations?.exec);

  const chunks = [];
  const result = await response.operations.exec("echo user-bash-ok", tempRoot, {
    onData: (buffer) => chunks.push(buffer.toString("utf8")),
    env: process.env,
  });
  assert.equal(result.exitCode, 0);
  assert.match(chunks.join(""), /user-bash-ok/);
});

test("rejects invalid timeouts before spawning", { skip }, async () => {
  const operations = createFlashBashOperations();
  await assert.rejects(
    () => operations.exec("echo hi", tempRoot, { onData: () => {}, timeout: -1 }),
    /Invalid timeout/,
  );
});

test("reports missing working directory like Pi's built-in shell tool", { skip }, async () => {
  const operations = createFlashBashOperations();
  await assert.rejects(
    () =>
      operations.exec("echo hi", path.join(tempRoot, "does-not-exist"), {
        onData: () => {},
      }),
    /Working directory does not exist/,
  );
});
