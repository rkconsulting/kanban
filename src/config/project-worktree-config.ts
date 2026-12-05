// Project-scoped Kanban config helpers for task worktree provisioning.
// The project config file lives in the repository (`.cline/kanban/config.json`)
// so the provisioning command is shareable with everyone working on the repo.
import { readFile } from "node:fs/promises";

import type { RuntimeWorktreeSetupCommand } from "../core/api-contract";
import { getRuntimeProjectConfigPath } from "./project-config-paths";

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

export function normalizeWorktreeSetupCommand(value: unknown): RuntimeWorktreeSetupCommand | null {
	if (!isRecord(value)) {
		return null;
	}
	const command = typeof value.command === "string" ? value.command.trim() : "";
	if (!command) {
		return null;
	}
	const timeoutMs =
		typeof value.timeoutMs === "number" && Number.isInteger(value.timeoutMs) && value.timeoutMs > 0
			? value.timeoutMs
			: undefined;
	return timeoutMs === undefined ? { command } : { command, timeoutMs };
}

/**
 * Read the configured worktree setup command for a repository.
 *
 * Kept narrow (project config only) so worktree provisioning does not need the
 * full runtime config, which also resolves agent selection and global state.
 */
export async function loadProjectWorktreeSetupCommand(cwd: string): Promise<RuntimeWorktreeSetupCommand | null> {
	try {
		const raw = await readFile(getRuntimeProjectConfigPath(cwd), "utf8");
		const parsed: unknown = JSON.parse(raw);
		return isRecord(parsed) ? normalizeWorktreeSetupCommand(parsed.worktreeSetupCommand) : null;
	} catch {
		return null;
	}
}
