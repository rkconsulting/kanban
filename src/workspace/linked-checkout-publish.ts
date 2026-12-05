// Publish a granted checkout: commit what is dirty, push it to the branch the linked
// repository came from, then fast-forward the user's checkout of that branch.
//
// This exists so an agent never has to run raw git in a repository it only half understands.
// The commit is a normal commit (hooks included): it lands in the user's other repository, so
// it must look exactly like one they would have made.
import type { RuntimeLinkedCheckoutPublishResult } from "../core/api-contract";
import { syncBaseBranchCheckout } from "./base-branch-sync";
import { runGit } from "./git-utils";
import type { LinkedCheckoutGrant } from "./linked-checkouts";

function failure(grant: LinkedCheckoutGrant, message: string, committed = false): RuntimeLinkedCheckoutPublishResult {
	return {
		label: grant.label,
		ok: false,
		committed,
		pushed: false,
		baseRef: grant.baseRef,
		message,
	};
}

async function resolvePublishBranch(grant: LinkedCheckoutGrant): Promise<string> {
	if (grant.baseRef) {
		const remoteRef = await runGit(grant.checkoutPath, [
			"rev-parse",
			"--verify",
			`refs/remotes/origin/${grant.baseRef}`,
		]);
		if (remoteRef.ok) {
			return grant.baseRef;
		}
	}
	const originHead = await runGit(grant.checkoutPath, [
		"symbolic-ref",
		"--quiet",
		"--short",
		"refs/remotes/origin/HEAD",
	]);
	return originHead.ok ? originHead.stdout.replace(/^origin\//u, "").trim() : "";
}

export async function publishLinkedCheckout(
	grant: LinkedCheckoutGrant,
	options: { message: string },
): Promise<RuntimeLinkedCheckoutPublishResult> {
	const probe = await runGit(grant.checkoutPath, ["rev-parse", "--verify", "HEAD"]);
	if (!probe.ok) {
		return failure(grant, `The linked checkout "${grant.label}" is not provisioned (${grant.checkoutPath}).`);
	}

	const status = await runGit(grant.checkoutPath, ["status", "--porcelain"]);
	if (!status.ok) {
		return failure(grant, status.stderr || status.output || "Could not read the linked checkout status.");
	}
	let committed = false;
	if (status.stdout.length > 0) {
		const staged = await runGit(grant.checkoutPath, ["add", "--all"]);
		if (!staged.ok) {
			return failure(grant, staged.stderr || staged.output || "Could not stage the linked checkout changes.");
		}
		const commit = await runGit(grant.checkoutPath, ["commit", "-m", options.message]);
		if (!commit.ok) {
			return failure(grant, commit.stderr || commit.output || "The commit failed.");
		}
		committed = true;
	}

	const branch = await resolvePublishBranch(grant);
	if (!branch) {
		return failure(
			grant,
			`No publish branch for "${grant.label}". Set a base branch on the linked project, or push it by hand.`,
			committed,
		);
	}
	const pushed = await runGit(grant.checkoutPath, ["push", "origin", `HEAD:refs/heads/${branch}`]);
	if (!pushed.ok) {
		return failure(
			grant,
			pushed.stderr || pushed.output || `Pushing to ${branch} failed (the branch may have moved).`,
			committed,
		);
	}

	// The linked repository's checkout belongs to the user, so fast-forward it the same way a
	// task push does. Best effort: a diverged checkout is reported, never forced.
	const synced = await syncBaseBranchCheckout({
		repoPath: grant.repoPath,
		baseRef: branch,
		excludePath: grant.checkoutPath,
	}).catch(() => null);

	return {
		label: grant.label,
		ok: true,
		committed,
		pushed: true,
		baseRef: branch,
		message: synced && !synced.ok ? `Pushed ${branch}; the checkout was not fast-forwarded: ${synced.message}` : null,
	};
}
