// Count the test files the repository's own check command will run.
//
// The land's progress bar needs a denominator, and the run itself cannot supply one: vitest only
// knows the total after collection, at the very end. The project can be asked instead —
// `vitest list --filesOnly` resolves the same include patterns and the same path filters without
// importing a single test file (117 files in 0.5 s on this repo). The command is derived from the
// repository's own pre-commit hook rather than guessed, and the probe is best-effort: a land must
// never fail because a progress number could not be computed.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { createGitProcessEnv } from "../core/git-process-env";

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_SCRIPT_DEPTH = 3;
const VITEST_COMMAND_PATTERN = /(?:^|[\s;&|])vitest\s+run\b/u;
const NPM_SCRIPT_PATTERN = /(?:npm|pnpm|yarn)\s+(?:run\s+)?([\w:.-]+)/gu;
const TEST_PATH_PATTERN = /\.(?:test|spec)\.[cm]?[jt]sx?$/u;

export interface CountTestFilesOptions {
	worktreePath: string;
	timeoutMs?: number;
}

async function readTextFile(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

interface PackageManifest {
	scripts?: Record<string, unknown>;
}

const COMMAND_SEPARATOR_PATTERN = /&&|\|\||;|\|/u;

type Scripts = Record<string, unknown>;

/** Follow a command through the scripts it calls until it reaches the vitest run. */
function resolveCommand(command: string, scripts: Scripts, depth: number): string | null {
	if (VITEST_COMMAND_PATTERN.test(command)) {
		return command;
	}
	if (depth >= MAX_SCRIPT_DEPTH) {
		return null;
	}
	for (const segment of command.split(COMMAND_SEPARATOR_PATTERN)) {
		const matches = segment.matchAll(NPM_SCRIPT_PATTERN);
		for (const match of matches) {
			const scriptName = match[1];
			const next = scriptName ? scripts[scriptName] : undefined;
			if (typeof next !== "string") {
				continue;
			}
			const resolved = resolveCommand(next, scripts, depth + 1);
			if (resolved) {
				return resolved;
			}
		}
	}
	return null;
}

/** Resolve a line of the pre-commit hook into the command it actually runs. */
async function resolveHookCommand(worktreePath: string): Promise<string | null> {
	const hook = await readTextFile(join(worktreePath, ".husky", "pre-commit"));
	if (!hook) {
		return null;
	}
	const manifestRaw = await readTextFile(join(worktreePath, "package.json"));
	if (!manifestRaw) {
		return null;
	}
	const manifest = JSON.parse(manifestRaw) as PackageManifest;
	const scripts = manifest.scripts ?? {};
	for (const line of hook.split("\n")) {
		const resolved = resolveCommand(line, scripts, 0);
		if (resolved) {
			return resolved;
		}
	}
	return null;
}

/** The positional filters of `vitest run …` — path arguments, never flags. */
export function readVitestFilters(command: string): string[] {
	const match = /vitest\s+run\b([^;&|]*)/u.exec(command);
	if (!match?.[1]) {
		return [];
	}
	return match[1]
		.trim()
		.split(/\s+/u)
		.filter((token) => token.length > 0 && !token.startsWith("-"));
}

function runProbe(binary: string, filters: string[], cwd: string, timeoutMs: number): Promise<string | null> {
	return new Promise((resolve) => {
		let settled = false;
		const child = spawn(binary, ["list", "--filesOnly", ...filters], { cwd, env: createGitProcessEnv() });
		let stdout = "";
		const finish = (value: string | null): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(timer);
			resolve(value);
		};
		const timer = setTimeout(() => {
			settled = true;
			child.kill("SIGKILL");
			resolve(null);
		}, timeoutMs);
		child.stdout?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => {
			stdout += chunk;
		});
		child.on("error", () => finish(null));
		child.on("close", (code) => finish(code === 0 ? stdout : null));
	});
}

/** Best-effort count of the test files the hook will run; `null` when it cannot be known. */
export async function countTestFiles(options: CountTestFilesOptions): Promise<number | null> {
	const command = await resolveHookCommand(options.worktreePath).catch(() => null);
	if (!command) {
		return null;
	}
	const binary = join(options.worktreePath, "node_modules", ".bin", "vitest");
	if (!existsSync(binary)) {
		return null;
	}
	const stdout = await runProbe(
		binary,
		readVitestFilters(command),
		options.worktreePath,
		options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
	);
	if (!stdout) {
		return null;
	}
	const count = stdout
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && TEST_PATH_PATTERN.test(line)).length;
	return count > 0 ? count : null;
}
