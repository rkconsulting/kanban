import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeLinkedCheckoutOptIns } from "../../../src/workspace/linked-checkout-optins";
import { materializeLinkedCheckout } from "../../../src/workspace/linked-checkout-provisioning";
import { publishLinkedCheckout } from "../../../src/workspace/linked-checkout-publish";
import { resolveLinkedCheckoutGrants } from "../../../src/workspace/linked-checkouts";
import { createGitTestEnv } from "../../utilities/git-env";
import { seedLinkedProjects } from "../../utilities/linked-projects";
import { createTempDir } from "../../utilities/temp-dir";

const TASK_ID = "task-1";
const APP_WORKSPACE_ID = "ws-app";
const LIB_WORKSPACE_ID = "ws-lib";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

describe("publishLinkedCheckout", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let appRepo: string;
	let libRepo: string;
	let libOrigin: string;
	let worktreePath: string;

	beforeEach(() => {
		home = createTempDir("kanban-home-linked-publish-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
		process.env.GIT_AUTHOR_NAME = "Test";
		process.env.GIT_AUTHOR_EMAIL = "test@test.com";
		process.env.GIT_COMMITTER_NAME = "Test";
		process.env.GIT_COMMITTER_EMAIL = "test@test.com";

		appRepo = join(home.path, "projects", "app");
		mkdirSync(appRepo, { recursive: true });
		git(appRepo, ["init", "--initial-branch=main"]);
		writeFileSync(join(appRepo, "app.txt"), "app\n", "utf8");
		git(appRepo, ["add", "--all"]);
		git(appRepo, ["commit", "-m", "initial"]);

		// The linked repo has a real `origin`, so publishing is exercised end to end.
		libOrigin = join(home.path, "remotes", "lib.git");
		mkdirSync(libOrigin, { recursive: true });
		git(libOrigin, ["init", "--bare", "--initial-branch=main"]);
		libRepo = join(home.path, "projects", "lib");
		mkdirSync(libRepo, { recursive: true });
		git(libRepo, ["init", "--initial-branch=main"]);
		writeFileSync(join(libRepo, "lib.txt"), "lib\n", "utf8");
		git(libRepo, ["add", "--all"]);
		git(libRepo, ["commit", "-m", "initial"]);
		git(libRepo, ["remote", "add", "origin", libOrigin]);
		git(libRepo, ["push", "--set-upstream", "origin", "main"]);

		worktreePath = join(home.path, ".cline", "worktrees", TASK_ID, "app");
		git(appRepo, ["worktree", "add", "--detach", worktreePath, "main"]);
	});

	afterEach(() => {
		for (const key of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) {
			delete process.env[key];
		}
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		home.cleanup();
	});

	async function grantLib() {
		await seedLinkedProjects({ workspaceId: APP_WORKSPACE_ID, repoPath: appRepo }, [
			{ label: "lib", project: { workspaceId: LIB_WORKSPACE_ID, repoPath: libRepo } },
		]);
		await writeLinkedCheckoutOptIns(TASK_ID, ["lib"]);
		const grants = await resolveLinkedCheckoutGrants({ repoRoot: appRepo, taskId: TASK_ID, worktreePath });
		const grant = grants[0];
		if (!grant) {
			throw new Error("expected a granted checkout");
		}
		await materializeLinkedCheckout(grant);
		return grant;
	}

	it("commits and pushes the linked work to its own branch", async () => {
		const grant = await grantLib();
		writeFileSync(join(grant.checkoutPath, "lib.txt"), "lib changed\n", "utf8");

		const result = await publishLinkedCheckout(grant, { message: "update lib" });

		expect(result).toMatchObject({ ok: true, committed: true, pushed: true, label: "lib" });
		// The linked repository's own remote received it.
		expect(git(libOrigin, ["log", "-1", "--format=%s", "main"])).toBe("update lib");
		// ...and the user's checkout of that repo was fast-forwarded, not left behind.
		expect(git(libRepo, ["rev-parse", "HEAD"])).toBe(git(libOrigin, ["rev-parse", "main"]));
	});

	it("pushes a clean checkout without inventing a commit", async () => {
		const grant = await grantLib();

		const result = await publishLinkedCheckout(grant, { message: "nothing to do" });

		expect(result).toMatchObject({ ok: true, committed: false, pushed: true });
	});

	it("reports a rejected push instead of claiming success", async () => {
		const grant = await grantLib();
		writeFileSync(join(grant.checkoutPath, "lib.txt"), "lib changed\n", "utf8");
		git(libRepo, ["remote", "remove", "origin"]);

		const result = await publishLinkedCheckout(grant, { message: "update lib" });

		expect(result.ok).toBe(false);
		expect(result.pushed).toBe(false);
		expect(result.message).toBeTruthy();
	});
});
