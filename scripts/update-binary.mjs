#!/usr/bin/env node
/**
 * Update the vendored flash-sh.exe and its notices from an upstream fl-bash
 * GitHub release, verifying checksums from SHA256SUMS.txt.
 *
 * Usage:
 *   node scripts/update-binary.mjs [tag]
 *
 * Defaults to the tag currently pinned in extensions/flash-bash.js.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensionPath = path.join(repoRoot, "extensions", "flash-bash.js");
const vendorDir = path.join(repoRoot, "vendor", "win32-x64");
const upstreamRepo = "LarryE135/fl-bash";
const binaryName = "flash-sh.exe";

const NOTICE_FILES = [
  "LICENSE",
  "NOTICE",
  "SECURITY.md",
  "THIRD_PARTY_LICENSES.md",
  "THIRD_PARTY_LICENSE_TEXTS.txt",
];

const extensionSource = await readFile(extensionPath, "utf8");
const pinnedVersion = extensionSource.match(/const UPSTREAM_VERSION = "([^"]+)"/)?.[1];
const tag = process.argv[2] ?? (pinnedVersion ? `v${pinnedVersion}` : undefined);
if (!tag) {
  throw new Error("No tag given and could not read UPSTREAM_VERSION from extensions/flash-bash.js");
}

const releaseBase = `https://github.com/${upstreamRepo}/releases/download/${encodeURIComponent(tag)}`;
const rawBase = `https://raw.githubusercontent.com/${upstreamRepo}/${encodeURIComponent(tag)}`;

async function fetchOk(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`GET ${url} failed: ${response.status} ${response.statusText}`);
  return response;
}

async function download(url) {
  return Buffer.from(await (await fetchOk(url)).arrayBuffer());
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

await mkdir(vendorDir, { recursive: true });

console.log(`Downloading ${binaryName} from ${upstreamRepo}@${tag} ...`);
const sums = (await download(`${releaseBase}/SHA256SUMS.txt`)).toString("utf8");
const binary = await download(`${releaseBase}/${binaryName}`);
const actualHash = sha256(binary);
const expectedHash = sums
  .split(/\r?\n/)
  .map((line) => line.trim().split(/\s+/))
  .find((parts) => parts[1]?.replace(/^\*/, "") === binaryName)?.[0];

if (!expectedHash) throw new Error(`SHA256SUMS.txt has no entry for ${binaryName}`);
if (actualHash !== expectedHash) {
  throw new Error(`Checksum mismatch for ${binaryName}: expected ${expectedHash}, got ${actualHash}`);
}

await writeFile(path.join(vendorDir, binaryName), binary);
await writeFile(path.join(vendorDir, "SHA256SUMS.txt"), sums);
await writeFile(path.join(vendorDir, `${binaryName}.sha256`), `${actualHash}  ${binaryName}\n`);

for (const file of NOTICE_FILES) {
  console.log(`Downloading ${file} ...`);
  const bytes = await download(`${rawBase}/${file}`);
  await writeFile(path.join(vendorDir, file), bytes);
}

const version = tag.replace(/^v/, "");
const updatedSource = extensionSource
  .replace(/const EXPECTED_SHA256 = "[0-9a-f]+";/, `const EXPECTED_SHA256 = "${actualHash}";`)
  .replace(/const UPSTREAM_VERSION = "[^"]+";/, `const UPSTREAM_VERSION = "${version}";`);
if (updatedSource === extensionSource) {
  console.log("Warning: hash/version constants were already up to date or not found.");
} else {
  await writeFile(extensionPath, updatedSource);
}

console.log(`Updated fl-bash to ${tag} (${binaryName} sha256 ${actualHash}).`);
