// Granted checkouts: the second half of a task's writable perimeter.
//
// A project declares repositories it belongs with (`<repo>/.kanban/config.json`), a task
// opts in by label, and Kanban creates a *linked git worktree* of the other repository
// inside the task worktree. The agent is then told about that path by the injected worktree
// contract, so it never has to clone anything into `tmp/` or step outside the sandbox.
import { runGit } from "./git-utils";
import { readLinkedCheckoutOptIns } from "./linked-checkout-optins";
import { getLinkedCheckoutPath } from "./linked-checkout-paths";
import { loadLinkedProjectLinks } from "./linked-project-links";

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
	/** The linked project is no longer registered in Kanban, so there is nothing to grant. */
	linkMissing: boolean;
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

/** Links the task opted into, with the base ref each checkout starts from. */
export async function resolveLinkedCheckoutGrants(options: {
	repoRoot: string;
	taskId: string;
	worktreePath: string;
}): Promise<LinkedCheckoutGrant[]> {
	const optIns = await readLinkedCheckoutOptIns(options.taskId);
	if (optIns.length === 0) {
		return [];
	}
	const links = await loadLinkedProjectLinks(options.repoRoot);
	const grants: LinkedCheckoutGrant[] = [];
	for (const link of links) {
		// A link whose project was unregistered cannot be materialised: there is no checkout
		// to point at, and guessing a stale path is how an agent ends up outside its perimeter.
		if (link.missing || !optIns.includes(link.label)) {
			continue;
		}
		grants.push({
			label: link.label,
			repoPath: link.projectPath,
			baseRef: await resolveGrantBaseRef(link.projectPath, ""),
			checkoutPath: getLinkedCheckoutPath(options.worktreePath, link.label),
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
	const [links, optIns] = await Promise.all([
		loadLinkedProjectLinks(options.repoRoot),
		readLinkedCheckoutOptIns(options.taskId),
	]);
	const statuses: LinkedCheckoutStatus[] = [];
	for (const link of links) {
		// A link to an unregistered project is reported, never granted: the UI shows it as
		// broken so the user can unlink it, and no checkout is materialised for it.
		const enabled = !link.missing && optIns.includes(link.label);
		const grant: LinkedCheckoutGrant = {
			label: link.label,
			repoPath: link.projectPath,
			// Only a granted checkout will publish anywhere, so only it needs a resolved base ref.
			baseRef: enabled ? await resolveGrantBaseRef(link.projectPath, "") : "",
			checkoutPath: getLinkedCheckoutPath(options.worktreePath, link.label),
		};
		const status = enabled
			? await readLinkedCheckoutStatus(grant)
			: { exists: false, headCommit: null, changedFiles: null, aheadCount: null, behindCount: null, error: null };
		statuses.push({ ...grant, enabled, linkMissing: link.missing, ...status });
	}
	return statuses;
}
