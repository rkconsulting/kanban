// Run git with its output streamed line by line.
//
// `git commit` runs the repository's pre-commit hook, and that hook can take minutes (a typecheck
// plus a full test suite). Buffered `execFile` hides every one of those minutes behind one spinner,
// so the land would have nothing to show a waiting human. This runner reports each line as it
// arrives, which is what a land turns into phase text and a per-file test counter.
//
// There is deliberately no timeout: the land runs inside Kanban, where no shell budget applies,
// and the repository's checks are meant to finish however long they take.
import { spawn } from "node:child_process";

import { createGitProcessEnv } from "../core/git-process-env";
import type { GitCommandResult, RunGitOptions } from "./git-utils";

const DEFAULT_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export interface StreamingGitOptions extends RunGitOptions {
	/** Every completed output line, without its trailing newline. */
	onLine?: (line: string) => void;
	/** Every raw chunk, before line splitting. */
	onChunk?: (chunk: string) => void;
	/** Stop retaining output past this many bytes; the callbacks keep working. */
	maxBufferBytes?: number;
}

function normalizeExitCode(code: number | null): number {
	return typeof code === "number" ? code : -1;
}

function buildFailure(args: string[], stderr: string, message: string, exitCode: number): GitCommandResult {
	return {
		ok: false,
		stdout: "",
		stderr: stderr.trim(),
		output: stderr.trim(),
		error: `Failed to run Git Command: \n Command: \n git ${args.join(" ")} failed \n ${stderr.trim() || message}`,
		exitCode,
	};
}

export async function runGitStreaming(
	cwd: string,
	args: string[],
	options: StreamingGitOptions = {},
): Promise<GitCommandResult> {
	const fullArgs = ["-c", "core.quotepath=false", ...args];
	const maxBufferBytes = options.maxBufferBytes ?? DEFAULT_MAX_BUFFER_BYTES;
	return await new Promise<GitCommandResult>((resolve) => {
		let settled = false;
		const settle = (result: GitCommandResult) => {
			if (settled) {
				return;
			}
			settled = true;
			resolve(result);
		};
		const child = spawn("git", fullArgs, {
			cwd,
			env: options.env || createGitProcessEnv(),
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		const carry: Record<"stdout" | "stderr", string> = { stdout: "", stderr: "" };

		const handleChunk = (stream: "stdout" | "stderr", chunk: string) => {
			options.onChunk?.(chunk);
			if (stdout.length + stderr.length < maxBufferBytes) {
				if (stream === "stdout") {
					stdout += chunk;
				} else {
					stderr += chunk;
				}
			}
			const pending = carry[stream] + chunk;
			const lines = pending.split("\n");
			carry[stream] = lines.pop() ?? "";
			for (const line of lines) {
				options.onLine?.(line.replace(/\r$/, ""));
			}
		};

		child.stdout?.setEncoding("utf8");
		child.stderr?.setEncoding("utf8");
		child.stdout?.on("data", (chunk: string) => handleChunk("stdout", chunk));
		child.stderr?.on("data", (chunk: string) => handleChunk("stderr", chunk));
		child.on("error", (error) => {
			settle({
				ok: false,
				stdout,
				stderr,
				output: [stdout, stderr].filter(Boolean).join("\n"),
				error: `Failed to run Git Command: \n Command: \n git ${args.join(" ")} failed \n ${error.message}`,
				exitCode: -1,
			});
		});
		child.on("close", (code) => {
			for (const stream of ["stdout", "stderr"] as const) {
				const rest = carry[stream];
				if (rest) {
					options.onLine?.(rest.replace(/\r$/, ""));
				}
			}
			const exitCode = normalizeExitCode(code);
			if (exitCode !== 0) {
				settle(buildFailure(args, stderr, "the command exited with an error", exitCode));
				return;
			}
			const normalizedStdout = options.trimStdout === false ? stdout : stdout.trim();
			const normalizedStderr = stderr.trim();
			settle({
				ok: true,
				stdout: normalizedStdout,
				stderr: normalizedStderr,
				output: [normalizedStdout.trim(), normalizedStderr].filter(Boolean).join("\n"),
				error: null,
				exitCode: 0,
			});
		});
	});
}
