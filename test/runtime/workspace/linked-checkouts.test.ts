import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeLinkedCheckoutOptIns } from "../../../src/workspace/linked-checkout-optins";
import {
	captureLinkedCheckoutStates,
	ensureLinkedCheckoutsForTask,
	materializeLinkedCheckout,
} from "../../../src/workspace/linked-checkout-provisioning";
import { readLinkedCheckoutStatus, resolveLinkedCheckoutGrants } from "../../../src/workspace/linked-checkouts";
import { getLinkedProjectLinksPath } from "../../../src/workspace/linked-project-links";
import { createGitTestEnv } from "../../utilities/git-env";
import { seedLinkedProjects } from "../../utilities/linked-projects";
import { createTempDir } from "../../utilities/temp-dir";

const TASK_ID = "task-1";
const APP_WORKSPACE_ID = "ws-app";
const LIB_WORKSPACE_ID = "ws-lib";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

function initRepo(path: string, filename: string, content: string): void {
	mkdirSync(path, { recursive: true });
	git(path, ["init", "--initial-branch=main"]);
	writeFileSync(join(path, filename), content, "utf8");
	git(path, ["add", "--all"]);
	git(path, ["commit", "-m", "initial"]);
}

describe("linked-checkouts", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let appRepo: string;
	let libRepo: string;
	let worktreePath: string;

	beforeEach(() => {
		home = createTempDir("kanban-home-linked-checkouts-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
		process.env.GIT_AUTHOR_NAME = "Test";
		process.env.GIT_AUTHOR_EMAIL = "test@test.com";
		process.env.GIT_COMMITTER_NAME = "Test";
		process.env.GIT_COMMITTER_EMAIL = "test@test.com";

		appRepo = join(home.path, "projects", "app");
		libRepo = join(home.path, "projects", "lib");
		initRepo(appRepo, "app.txt", "app\n");
		initRepo(libRepo, "lib.txt", "lib\n");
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

	async function declareLibLink(): Promise<void> {
		await seedLinkedProjects({ workspaceId: APP_WORKSPACE_ID, repoPath: appRepo }, [
			{ label: "lib", project: { workspaceId: LIB_WORKSPACE_ID, repoPath: libRepo } },
		]);
	}

	async function grantLib(): Promise<void> {
		await declareLibLink();
		await writeLinkedCheckoutOptIns(TASK_ID, ["lib"]);
	}

	async function resolveLibGrant() {
		const grants = await resolveLinkedCheckoutGrants({ repoRoot: appRepo, taskId: TASK_ID, worktreePath });
		const grant = grants[0];
		if (!grant) {
			throw new Error("expected a granted checkout");
		}
		return grant;
	}

	describe("grants", () => {
		it("resolves only the labels the task opted into", async () => {
			await seedLinkedProjects({ workspaceId: APP_WORKSPACE_ID, repoPath: appRepo }, [
				{ label: "lib", project: { workspaceId: LIB_WORKSPACE_ID, repoPath: libRepo } },
				// A link whose project Kanban no longer knows: reported, never granted.
				{ label: "other", project: { workspaceId: "ws-gone", repoPath: join(home.path, "gone") } },
			]);
			await writeLinkedCheckoutOptIns(TASK_ID, ["lib"]);

			const grant = await resolveLibGrant();
			expect(grant.label).toBe("lib");
			expect(grant.baseRef).toBe("main");
			expect(grant.checkoutPath).toBe(join(worktreePath, ".kanban", "checkouts", "lib"));

			// Declaring a project grants nothing on its own.
			await writeLinkedCheckoutOptIns(TASK_ID, []);
			await expect(
				resolveLinkedCheckoutGrants({ repoRoot: appRepo, taskId: TASK_ID, worktreePath }),
			).resolves.toEqual([]);
		});

		it("does nothing when the task has no grants", async () => {
			await expect(
				ensureLinkedCheckoutsForTask({ repoRoot: appRepo, taskId: TASK_ID, worktreePath }),
			).resolves.toEqual({});
		});
	});

	describe("materialize", () => {
		it("creates a linked worktree the task worktree does not see as changes", async () => {
			await grantLib();
			const grant = await resolveLibGrant();
			await expect(materializeLinkedCheckout(grant)).resolves.toEqual({ ok: true });

			expect(readFileSync(join(grant.checkoutPath, "lib.txt"), "utf8")).toBe("lib\n");
			expect(git(grant.checkoutPath, ["rev-parse", "HEAD"])).toBe(git(libRepo, ["rev-parse", "HEAD"]));

			// This is exactly what the ad-hoc `tmp/` clone broke: the task worktree stays clean.
			expect(git(worktreePath, ["status", "--porcelain"])).toBe("");
			expect(git(worktreePath, ["ls-files", "--others", "--exclude-standard"])).toBe("");
			expect(readFileSync(join(worktreePath, ".kanban", "checkouts", ".gitignore"), "utf8").trim()).toBe("*");

			const status = await readLinkedCheckoutStatus(grant);
			expect(status.exists).toBe(true);
			expect(status.changedFiles).toBe(0);
		});

		it("reports dirty work in the checkout, not in the task worktree", async () => {
			await grantLib();
			const grant = await resolveLibGrant();
			await materializeLinkedCheckout(grant);
			writeFileSync(join(grant.checkoutPath, "lib.txt"), "lib changed\n", "utf8");

			await expect(readLinkedCheckoutStatus(grant)).resolves.toMatchObject({ changedFiles: 1 });
			expect(git(worktreePath, ["status", "--porcelain"])).toBe("");
		});

		it("reports a failure instead of pretending the checkout exists", async () => {
			await grantLib();
			const grant = await resolveLibGrant();
			// A declared repository that no longer exists on disk.
			rmSync(libRepo, { recursive: true, force: true });

			await expect(materializeLinkedCheckout(grant)).resolves.toMatchObject({ ok: false });
			await expect(readLinkedCheckoutStatus(grant)).resolves.toMatchObject({ exists: false });
		});
	});

	describe("rebuild", () => {
		it("records a linked checkout so a rebuilt worktree gets it back", async () => {
			await grantLib();
			const grant = await resolveLibGrant();
			await materializeLinkedCheckout(grant);
			writeFileSync(join(grant.checkoutPath, "lib.txt"), "lib changed\n", "utf8");

			const captured = await captureLinkedCheckoutStates({
				taskId: TASK_ID,
				grants: await resolveLinkedCheckoutGrants({ repoRoot: appRepo, taskId: TASK_ID, worktreePath }),
			});
			expect(captured).toHaveLength(1);
			expect(captured[0]?.headCommit).toBe(git(libRepo, ["rev-parse", "HEAD"]));
			// The dirty patch is saved outside the worktree, so it survives the deletion.
			expect(readFileSync(captured[0]?.patchPath ?? "", "utf8")).toContain("lib changed");

			// Simulate the worktree — and therefore the checkout inside it — being removed.
			git(libRepo, ["worktree", "remove", "--force", grant.checkoutPath]);
			expect(existsSync(grant.checkoutPath)).toBe(false);

			const ensured = await ensureLinkedCheckoutsForTask({ repoRoot: appRepo, taskId: TASK_ID, worktreePath });
			expect(ensured.warning).toBeUndefined();
			expect(existsSync(join(grant.checkoutPath, "lib.txt"))).toBe(true);
		});

		it("keeps links in Kanban's own store, never inside the project checkout", async () => {
			await grantLib();
			const grant = await resolveLibGrant();
			await materializeLinkedCheckout(grant);

			// A link describes this Kanban install, so it must not dirty the repository and must
			// not travel with a clone. The checkout container stays inside the worktree.
			expect(getLinkedProjectLinksPath(APP_WORKSPACE_ID).startsWith(appRepo)).toBe(false);
			expect(existsSync(join(appRepo, ".kanban", "config.json"))).toBe(false);
			expect(grant.checkoutPath.startsWith(worktreePath)).toBe(true);
		});
	});
});
