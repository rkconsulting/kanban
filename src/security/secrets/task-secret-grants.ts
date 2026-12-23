// Which secrets one task's agent may redeem.
//
// A grant is a user decision, exactly like a linked-checkout grant: an agent can never widen its own
// access, because `secrets.setTaskGrant` is a browser-only procedure and nothing in the session path
// writes this file. Machine-local (`~/.cline/kanban`), never in the repo, so a grant cannot travel
// with a checkout or end up in a commit.

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import {
	type RuntimeTaskSecretGrant,
	type RuntimeTaskSecretGrants,
	runtimeTaskSecretGrantSchema,
} from "../../core/api-contract";
import { lockedFileSystem } from "../../fs/locked-file-system";
import { isValidSecretName } from "./secret-settings";

const grantsFileSchema = z.object({
	grants: z.array(runtimeTaskSecretGrantSchema),
});

/** Task ids are generated hex slices; the same sanitiser the archive uses keeps paths safe. */
export function sanitizeTaskId(taskId: string): string {
	return taskId.replace(/[^A-Za-z0-9._-]/gu, "_");
}

export function resolveTaskSecretGrantsDir(): string {
	const configuredDir = process.env.KANBAN_TASK_SECRET_GRANTS_DIR?.trim();
	if (configuredDir) {
		return resolve(configuredDir);
	}
	return join(homedir(), ".cline", "kanban", "task-secret-grants");
}

export function taskSecretGrantsPath(taskId: string): string {
	return join(resolveTaskSecretGrantsDir(), `${sanitizeTaskId(taskId)}.json`);
}

/** A missing or corrupt file means "no grants" — never a failed session start. */
export function loadTaskSecretGrants(taskId: string, path = taskSecretGrantsPath(taskId)): RuntimeTaskSecretGrant[] {
	if (!existsSync(path)) {
		return [];
	}
	let payload: unknown;
	try {
		payload = JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return [];
	}
	const parsed = grantsFileSchema.safeParse(payload);
	if (!parsed.success) {
		return [];
	}
	return parsed.data.grants.map((grant) => ({ name: grant.name, envVar: grant.envVar ?? null }));
}

export async function saveTaskSecretGrants(
	taskId: string,
	grants: readonly RuntimeTaskSecretGrant[],
	path = taskSecretGrantsPath(taskId),
): Promise<RuntimeTaskSecretGrants> {
	const seen = new Set<string>();
	const normalized: RuntimeTaskSecretGrant[] = [];
	for (const grant of grants) {
		const name = grant.name.trim();
		if (!isValidSecretName(name)) {
			throw new Error(`"${name}" is not a valid secret name.`);
		}
		if (seen.has(name)) {
			continue;
		}
		seen.add(name);
		const envVar = grant.envVar?.trim() ?? "";
		normalized.push({ name, envVar: envVar.length > 0 ? envVar : null });
	}
	await lockedFileSystem.writeJsonFileAtomic(path, { grants: normalized }, { mode: 0o600 });
	return { taskId, grants: normalized };
}
