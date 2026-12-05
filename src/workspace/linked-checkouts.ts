// Granted checkouts: the second half of a task's writable perimeter.
//
// A project declares repositories it belongs with (`<repo>/.kanban/config.json`), a task
// opts in by label, and Kanban creates a *linked git worktree* of the other repository
// inside the task worktree. The agent is then told about that path by the injected worktree
// contract, so it never has to clone anything into `tmp/` or step outside the sandbox.
import { runGit } from "./git-utils";
import { loadLinkedProjectDeclarations } from "./linked-checkout-declarations";
import { readLinkedCheckoutOptIns } from "./linked-checkout-optins";
import { getLinkedCheckoutPath } from "./linked-checkout-paths";

export interface LinkedCheckoutGrant {
	label: string;
	/** Main checkout of the linked repository. */
	repoPath: string;
	/** Branch the checkout publishes to; empty when it could not be resolved. */
	baseRef: string;
	/** The granted path inside the task worktree. */
	checkoutPath: string;
}

export interface LinkedCheckoutStatus extends LinkedCheckoutGrant {
	enabled: boolean;
	exists: boolean;
	headCommit: string | null;
	changedFiles: number | null;
	aheadCount: number | null;
	behindCount: number | null;
	error: string | null;
}

async function resolveGrantBaseRef(repoPath: string, declaredBaseRef: string): Promise<string> {
	if (declaredBaseRef) {
		const verified = await runGit(repoPath, ["rev-parse", "--verify", `${declaredBaseRef}^{commit}`]);
		if (verified.ok) {
			return declaredBaseRef;
		}
	}
	const currentBranch = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
	if (currentBranch.ok && currentBranch.stdout && currentBranch.stdout !== "HEAD") {
		return currentBranch.stdout;
	}
	const originHead = await runGit(repoPath, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
	return originHead.ok ? originHead.stdout.replace(/^origin\//u, "").trim() : "";
}

/** Declarations the task opted into, with the base ref each checkout starts from. */
export async function resolveLinkedCheckoutGrants(options: {
	repoRoot: string;
	taskId: string;
	worktreePath: string;
}): Promise<LinkedCheckoutGrant[]> {
	const optIns = await readLinkedCheckoutOptIns(options.taskId);
	if (optIns.length === 0) {
		return [];
	}
	const declarations = await loadLinkedProjectDeclarations(options.repoRoot);
	const grants: LinkedCheckoutGrant[] = [];
	for (const declaration of declarations) {
		if (!optIns.includes(declaration.label)) {
			continue;
		}
		grants.push({
			label: declaration.label,
			repoPath: declaration.repoPath,
			baseRef: await resolveGrantBaseRef(declaration.repoPath, declaration.baseRef),
			checkoutPath: getLinkedCheckoutPath(options.worktreePath, declaration.label),
		});
	}
	return grants;
}

export async function readLinkedCheckoutStatus(
	grant: LinkedCheckoutGrant,
): Promise<
	Pick<LinkedCheckoutStatus, "exists" | "headCommit" | "changedFiles" | "aheadCount" | "behindCount" | "error">
> {
	const head = await runGit(grant.checkoutPath, ["rev-parse", "--verify", "HEAD"]);
	if (!head.ok) {
		return { exists: false, headCommit: null, changedFiles: null, aheadCount: null, behindCount: null, error: null };
	}
	const status = await runGit(grant.checkoutPath, ["status", "--porcelain"]);
	const changedFiles = status.ok
		? status.stdout
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean).length
		: null;
	let aheadCount: number | null = null;
	let behindCount: number | null = null;
	if (grant.baseRef) {
		const counts = await runGit(grant.checkoutPath, [
			"rev-list",
			"--left-right",
			"--count",
			`origin/${grant.baseRef}...HEAD`,
		]);
		if (counts.ok) {
			const [behind, ahead] = counts.stdout.split(/\s+/u).map((value) => Number.parseInt(value, 10));
			behindCount = Number.isInteger(behind) ? behind : null;
			aheadCount = Number.isInteger(ahead) ? ahead : null;
		}
	}
	return { exists: true, headCommit: head.stdout, changedFiles, aheadCount, behindCount, error: null };
}

export async function getLinkedCheckoutStatuses(options: {
	repoRoot: string;
	taskId: string;
	worktreePath: string;
}): Promise<LinkedCheckoutStatus[]> {
	const [declarations, optIns] = await Promise.all([
		loadLinkedProjectDeclarations(options.repoRoot),
		readLinkedCheckoutOptIns(options.taskId),
	]);
	const statuses: LinkedCheckoutStatus[] = [];
	for (const declaration of declarations) {
		const enabled = optIns.includes(declaration.label);
		const grant: LinkedCheckoutGrant = {
			label: declaration.label,
			repoPath: declaration.repoPath,
			baseRef: declaration.baseRef,
			checkoutPath: getLinkedCheckoutPath(options.worktreePath, declaration.label),
		};
		const status = enabled
			? await readLinkedCheckoutStatus(grant)
			: { exists: false, headCommit: null, changedFiles: null, aheadCount: null, behindCount: null, error: null };
		statuses.push({ ...grant, enabled, ...status });
	}
	return statuses;
}
