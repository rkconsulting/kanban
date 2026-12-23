// What an agent's process may see.
//
// The terminal runtime used to hand every PTY session the whole of `process.env`, so an agent could
// read the app's own provider keys with `env`. That is the defect this module closes: an agent gets
// the shell environment *minus* the credentials Kanban itself holds, plus only the secrets the user
// granted to that task.
//
// Scope, deliberately: this applies to agent sessions. An explicit shell terminal is the user typing
// in their own shell and keeps the environment unchanged.
//
// Escape hatch: `KANBAN_SESSION_ENV_KEEP_SECRETS=1` restores the old behaviour for an install that
// depends on an agent inheriting a key. It is documented, and it is the only way to turn this off —
// a per-task grant is the supported answer.

import type { RuntimeTaskSecretGrant } from "../../core/api-contract";
import { reportRuntimeWarning } from "../../core/runtime-logger";
import { deriveEnvVarName, findSecretDefinition } from "./secret-names";
import { resolveSecret } from "./secret-resolver";
import { loadTaskSecretGrants } from "./task-secret-grants";

/**
 * Credentials the runtime holds. Named explicitly rather than matched by pattern: a broad "anything
 * that looks like a token" rule would break agents that legitimately own their own credentials, and
 * this list is the set Kanban can actually be holding.
 */
export const SESSION_ENV_DENY_LIST: readonly string[] = [
	// Kanban's own runtime auth.
	"KANBAN_INTERNAL_AUTH_TOKEN",
	// Kanban-owned provider keys (Cline provider keys are SDK-owned but still in-process).
	"OPENROUTER_API_KEY",
	"TYPESAFE_API_KEY",
	"CLINE_API_KEY",
	"OCA_API_KEY",
	// Secret-manager bootstrap credentials: the app's means of reading the vault is not an agent's.
	"BWS_ACCESS_TOKEN",
	"BW_CLIENTID",
	"BW_CLIENTSECRET",
	"BW_SESSION",
	"OP_SERVICE_ACCOUNT_TOKEN",
];

export interface SessionEnvironmentOptions {
	/** Set by `KANBAN_SESSION_ENV_KEEP_SECRETS=1`; restores the pre-scoping behaviour. */
	keepSecrets?: boolean;
}

export function shouldKeepSecretsInSessionEnv(env: NodeJS.ProcessEnv = process.env): boolean {
	const raw = env.KANBAN_SESSION_ENV_KEEP_SECRETS?.trim().toLowerCase();
	return raw === "1" || raw === "true";
}

/**
 * Build the base environment for an agent session: `process.env`, minus the deny list, with the
 * caller's own sources applied last so an agent-specific variable still wins.
 */
export function buildAgentSessionEnvironment(
	sources: ReadonlyArray<Record<string, string | undefined> | undefined>,
	options: SessionEnvironmentOptions = {},
): Record<string, string | undefined> {
	const keepSecrets = options.keepSecrets ?? shouldKeepSecretsInSessionEnv();
	const merged: Record<string, string | undefined> = { ...process.env, ...Object.assign({}, ...sources) };
	if (keepSecrets) {
		return merged;
	}
	for (const denied of SESSION_ENV_DENY_LIST) {
		delete merged[denied];
	}
	return merged;
}

export interface GrantedSecretEnvironment {
	env: Record<string, string>;
	/** Granted names that did not resolve; reported, never fatal. */
	unresolved: string[];
}

/** Resolve one task's grants into environment variables. A failure is reported, not thrown. */
export async function resolveGrantedSecretEnvironment(
	grants: readonly RuntimeTaskSecretGrant[],
): Promise<GrantedSecretEnvironment> {
	const env: Record<string, string> = {};
	const unresolved: string[] = [];
	for (const grant of grants) {
		const definition = findSecretDefinition(grant.name);
		const envVar = grant.envVar?.trim() || definition?.envVar || deriveEnvVarName(grant.name);
		try {
			const value = await resolveSecret(grant.name);
			if (value) {
				env[envVar] = value;
			} else {
				unresolved.push(grant.name);
			}
		} catch (error) {
			unresolved.push(grant.name);
			const message = error instanceof Error ? error.message : String(error);
			reportRuntimeWarning(`granted secret "${grant.name}" could not be resolved for a task session: ${message}`);
		}
	}
	return { env, unresolved };
}

/**
 * The full environment for one task's agent session. Async because the grants are redeemed here, at
 * launch, and never held anywhere the transcript or the browser can see.
 */
export async function buildTaskSessionEnvironment(
	taskId: string,
	sources: ReadonlyArray<Record<string, string | undefined> | undefined>,
	options: SessionEnvironmentOptions = {},
): Promise<Record<string, string | undefined>> {
	const grants = loadTaskSecretGrants(taskId);
	const granted = await resolveGrantedSecretEnvironment(grants);
	if (granted.unresolved.length > 0) {
		reportRuntimeWarning(
			`task ${taskId}: ${granted.unresolved.length} granted secret(s) did not resolve (${granted.unresolved.join(", ")})`,
		);
	}
	return buildAgentSessionEnvironment([...sources, granted.env], options);
}
