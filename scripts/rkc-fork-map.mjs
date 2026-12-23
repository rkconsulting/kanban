#!/usr/bin/env node

// Generates the "Fork at a glance" block in RKC_CUSTOMIZATIONS.md.
//
// The point is not the totals. It is the two inventories: what this fork owns
// outright (files upstream does not have) and which upstream-owned files it had
// to touch (the merge seams). Both come from git, so the block cannot drift from
// the branch — regenerate it instead of editing it by hand.
//
// Read-only against git: `git diff`, `git log`, `git rev-list`, `git ls-files`.
//
// Usage:
//   node scripts/rkc-fork-map.mjs             print the block
//   node scripts/rkc-fork-map.mjs --write     replace it between the markers
//   node scripts/rkc-fork-map.mjs --check     exit 1 when the document is stale
//   node scripts/rkc-fork-map.mjs --added     every added file, one per line
//   node scripts/rkc-fork-map.mjs --seams     every modified/renamed/deleted upstream file

import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const docPath = resolve(repoRoot, "RKC_CUSTOMIZATIONS.md");
const BEGIN_MARKER = "<!-- BEGIN FORK MAP -->";
const END_MARKER = "<!-- END FORK MAP -->";
const BASE_ENV = "KANBAN_FORK_BASE";

function git(args) {
	return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trimEnd();
}

function gitOrNull(args) {
	try {
		return git(args);
	} catch {
		return null;
	}
}

function resolveBaseRef() {
	const candidates = [process.env[BASE_ENV]?.trim(), "upstream/main", "origin/main"].filter(Boolean);
	for (const ref of candidates) {
		if (gitOrNull(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])) {
			return ref;
		}
	}
	throw new Error(
		`No fork base ref found (tried: ${candidates.join(", ")}). Fetch upstream first, or set ${BASE_ENV}.`,
	);
}

/** Groups a path under the module it belongs to: `src/core/api-contract.ts` -> `src/core`. */
function areaOf(path) {
	const roots = [
		{ prefix: "web-ui/src/", root: "web-ui/src" },
		{ prefix: "web-ui/", root: "web-ui" },
		{ prefix: "src/", root: "src" },
		{ prefix: "test/", root: "test" },
		{ prefix: "packages/", root: "packages" },
	];
	for (const { prefix, root } of roots) {
		if (!path.startsWith(prefix)) {
			continue;
		}
		const rest = path.slice(prefix.length).split("/");
		return rest.length > 1 ? `${root}/${rest[0]}` : `${root}/(root)`;
	}
	return path.includes("/") ? path.split("/")[0] : "(repo root)";
}

function parseNameStatusLine(line) {
	const [status, ...paths] = line.split("\t");
	if (!status || paths.length === 0) {
		return null;
	}
	if (status.startsWith("R") || status.startsWith("C")) {
		return { kind: status[0], path: paths[1] ?? paths[0] };
	}
	return { kind: status[0], path: paths[0] };
}

/**
 * Everything that differs from the base, including new files git does not track
 * yet: an uncommitted new module is still part of the fork's surface, and a map
 * that only counted commits would hide it until the next land.
 */
function readChanges(base) {
	const tracked = (gitOrNull(["diff", "--name-status", base]) ?? "")
		.split("\n")
		.filter(Boolean)
		.map(parseNameStatusLine)
		.filter(Boolean);
	const untracked = (gitOrNull(["ls-files", "--others", "--exclude-standard"]) ?? "").split("\n").filter(Boolean);
	const changes = [...tracked];
	for (const path of untracked) {
		if (!changes.some((change) => change.path === path)) {
			changes.push({ kind: "A", path });
		}
	}
	return { changes, untracked: changes.length - tracked.length };
}

function countBy(changes, predicate) {
	const counts = new Map();
	for (const change of changes) {
		if (!predicate(change)) {
			continue;
		}
		const area = areaOf(change.path);
		counts.set(area, (counts.get(area) ?? 0) + 1);
	}
	return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

function canonicallySorted(paths) {
	return [...paths].sort((a, b) => a.localeCompare(b));
}

function renderCountTable(title, counts) {
	if (counts.length === 0) {
		return [`### ${title}`, "", "_None._", ""];
	}
	return [
		`### ${title}`,
		"",
		"| Area | Files |",
		"| --- | --- |",
		...counts.map(([area, count]) => `| \`${area}\` | ${count} |`),
		"",
	];
}

/** One markdown line per area, so the full list stays compact but still greppable. */
function renderPathList(title, changes) {
	const byArea = new Map();
	for (const change of changes) {
		const area = areaOf(change.path);
		const list = byArea.get(area) ?? [];
		list.push(change.path);
		byArea.set(area, list);
	}
	const lines = [...byArea.entries()]
		.sort((a, b) => a[0].localeCompare(b[0]))
		.map(([area, paths]) => {
			const joined = canonicallySorted(paths)
				.map((path) => `\`${path}\``)
				.join(", ");
			return `- \`${area}\`: ${joined}`;
		});
	return ["<details>", `<summary>${title}</summary>`, "", ...lines, "", "</details>", ""];
}

/**
 * The block deliberately carries no per-commit numbers (commit count, diff sizes): those change with
 * every commit, so `--check` would fail on work that touches no file, and the only way to keep it green
 * would be regenerating a document nobody changed. What it does carry — which files exist and which
 * upstream files are touched — changes only when the inventory changes.
 */
function buildBlock(base, { changes, untracked }) {
	const baseHead = git(["rev-parse", "--short", base]);
	const seams = changes.filter((change) => change.kind !== "A");
	const added = changes.length - seams.length;
	const renamed = seams.filter((change) => change.kind === "R").length;
	const deleted = seams.filter((change) => change.kind === "D").length;
	const extras = [renamed > 0 ? `${renamed} renamed` : null, deleted > 0 ? `${deleted} deleted` : null].filter(Boolean);

	return [
		BEGIN_MARKER,
		"",
		`Base \`${base}\` (\`${baseHead}\`). Set \`${BASE_ENV}\` to map against another ref.`,
		"",
		`- **Added by the fork:** ${added} files${untracked > 0 ? `, ${untracked} of them not committed yet` : ""}.`,
		`- **Upstream files the fork touches:** ${seams.length}${extras.length > 0 ? ` (${extras.join(", ")})` : ""}.`,
		"",
		...renderCountTable("Added by the fork", countBy(changes, (change) => change.kind === "A")),
		...renderCountTable(
			"Upstream files the fork modifies (merge seams)",
			countBy(changes, (change) => change.kind !== "A"),
		),
		...renderPathList(`All ${seams.length} upstream files the fork touches`, seams),
		END_MARKER,
	].join("\n");
}

function extractBlock(document) {
	const start = document.indexOf(BEGIN_MARKER);
	const end = document.indexOf(END_MARKER);
	if (start === -1 || end === -1 || end < start) {
		throw new Error(`RKC_CUSTOMIZATIONS.md is missing the ${BEGIN_MARKER} / ${END_MARKER} markers.`);
	}
	return { start, end: end + END_MARKER.length };
}

async function main() {
	const flags = new Set(process.argv.slice(2));
	const base = resolveBaseRef();
	const read = readChanges(base);

	if (flags.has("--added")) {
		const added = read.changes.filter((change) => change.kind === "A").map((change) => change.path);
		process.stdout.write(`${canonicallySorted(added).join("\n")}\n`);
		return;
	}
	if (flags.has("--seams")) {
		const seams = read.changes.filter((change) => change.kind !== "A").map((change) => change.path);
		process.stdout.write(`${canonicallySorted(seams).join("\n")}\n`);
		return;
	}

	const block = buildBlock(base, read);
	if (flags.has("--write")) {
		const document = await readFile(docPath, "utf8");
		const { start, end } = extractBlock(document);
		await writeFile(docPath, `${document.slice(0, start)}${block}${document.slice(end)}`, "utf8");
		process.stdout.write(`Updated ${docPath}\n`);
		return;
	}
	if (flags.has("--check")) {
		const document = await readFile(docPath, "utf8");
		const { start, end } = extractBlock(document);
		if (document.slice(start, end) !== block) {
			process.stderr.write("RKC_CUSTOMIZATIONS.md is stale. Run: npm run fork:map -- --write\n");
			process.exitCode = 1;
			return;
		}
		process.stdout.write("RKC_CUSTOMIZATIONS.md is current.\n");
		return;
	}
	process.stdout.write(`${block}\n`);
}

await main();
