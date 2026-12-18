import { existsSync, readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	buildLinkedProjectLinks,
	DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS,
	deleteLinkedProjectLinks,
	deriveLinkedProjectLabel,
	findWorkspaceIdForRepoPath,
	getLinkedProjectLinksPath,
	MAX_LINKED_PROJECTS,
	normalizeLinkedProjectHandoffSettings,
	normalizeLinkedProjectLinks,
	readLinkedProjectHandoffSettings,
	readLinkedProjectLinks,
	resolveLinkedProjectLinks,
	writeLinkedProjectLinks,
} from "../../../src/workspace/linked-project-links";
import { createTempDir } from "../../utilities/temp-dir";
import { writeWorkspaceIndex } from "../../utilities/workspace-index";

const APP = { workspaceId: "ws-app", repoPath: "/projects/app" };
const LIB = { workspaceId: "ws-lib", repoPath: "/projects/lib" };
const MCP = { workspaceId: "ws-mcp", repoPath: "/projects/mcp" };

describe("linked-project-links", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousProfile: string | undefined;
	let previousStoreDir: string | undefined;

	beforeEach(() => {
		home = createTempDir("kanban-home-project-links-");
		previousHome = process.env.HOME;
		previousProfile = process.env.USERPROFILE;
		previousStoreDir = process.env.KANBAN_PROJECT_LINKS_STORE_DIR;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
		delete process.env.KANBAN_PROJECT_LINKS_STORE_DIR;
	});

	afterEach(() => {
		for (const [key, value] of [
			["HOME", previousHome],
			["USERPROFILE", previousProfile],
			["KANBAN_PROJECT_LINKS_STORE_DIR", previousStoreDir],
		] as const) {
			if (value === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = value;
			}
		}
		home.cleanup();
	});

	it("lives outside every project checkout", () => {
		// The whole point of the move: a link must not dirty the repository or travel in a clone.
		expect(getLinkedProjectLinksPath(APP.workspaceId).startsWith(home.path)).toBe(true);
		expect(getLinkedProjectLinksPath(APP.workspaceId)).toContain("project-links");
	});

	it("round-trips the label and project id, not a path", async () => {
		await writeLinkedProjectLinks(APP.workspaceId, [{ label: "Shared Lib", projectId: LIB.workspaceId }]);

		await expect(readLinkedProjectLinks(APP.workspaceId)).resolves.toEqual([
			{ label: "shared-lib", projectId: LIB.workspaceId },
		]);
		// Identity stays derived: no path is persisted, so a repository that moves keeps its link.
		expect(readFileSync(getLinkedProjectLinksPath(APP.workspaceId), "utf8")).not.toContain("/projects/lib");
	});

	it("drops entries it cannot trust and caps the list", () => {
		const raw = [
			null,
			"nope",
			{ label: "", projectId: "ws-x" },
			{ label: "ok", projectId: "" },
			{ label: "dup", projectId: "ws-a" },
			{ label: "dup", projectId: "ws-b" },
			{ label: "same-project", projectId: "ws-a" },
			...Array.from({ length: MAX_LINKED_PROJECTS + 3 }, (_, index) => ({
				label: `repo-${index}`,
				projectId: `ws-${index}`,
			})),
		];

		const links = normalizeLinkedProjectLinks(raw);
		expect(links[0]).toEqual({ label: "dup", projectId: "ws-a" });
		expect(links).toHaveLength(MAX_LINKED_PROJECTS);
		// Both the repeated label and the repeated project id were dropped, not just one.
		expect(links.filter((link) => link.label === "dup")).toHaveLength(1);
		expect(links.filter((link) => link.projectId === "ws-a")).toHaveLength(1);
	});

	it("resolves a link against the live index and marks an unregistered project", async () => {
		await writeWorkspaceIndex([APP, LIB]);
		await writeLinkedProjectLinks(APP.workspaceId, [
			{ label: "lib", projectId: LIB.workspaceId },
			{ label: "gone", projectId: "ws-gone" },
		]);

		const links = await resolveLinkedProjectLinks(APP.workspaceId);
		expect(links).toEqual([
			{ label: "lib", projectId: LIB.workspaceId, projectName: "lib", projectPath: "/projects/lib", missing: false },
			{ label: "gone", projectId: "ws-gone", projectName: "gone", projectPath: "", missing: true },
		]);
	});

	it("finds a project's id from its checkout path", async () => {
		await writeWorkspaceIndex([APP, LIB]);
		await expect(findWorkspaceIdForRepoPath("/projects/app/")).resolves.toBe(APP.workspaceId);
		await expect(findWorkspaceIdForRepoPath("/projects/unknown")).resolves.toBeNull();
	});

	it("builds links from registered projects, with unique derived labels", () => {
		const links = buildLinkedProjectLinks({
			selfWorkspaceId: APP.workspaceId,
			registered: [APP, LIB, MCP],
			requested: [{ projectId: LIB.workspaceId }, { projectId: MCP.workspaceId }, { projectId: LIB.workspaceId }],
		});

		expect(links).toEqual([
			{ label: "lib", projectId: LIB.workspaceId },
			{ label: "mcp", projectId: MCP.workspaceId },
		]);
	});

	it("refuses an unknown project and a self link", () => {
		expect(() =>
			buildLinkedProjectLinks({
				selfWorkspaceId: APP.workspaceId,
				registered: [APP, LIB],
				requested: [{ projectId: "ws-gone" }],
			}),
		).toThrow(/Unknown project id/u);
		expect(() =>
			buildLinkedProjectLinks({
				selfWorkspaceId: APP.workspaceId,
				registered: [APP, LIB],
				requested: [{ projectId: APP.workspaceId }],
			}),
		).toThrow(/cannot be linked to itself/u);
	});

	it("derives a usable label from a project name", () => {
		expect(deriveLinkedProjectLabel("bts-mcp")).toBe("bts-mcp");
		expect(deriveLinkedProjectLabel("My Repo")).toBe("my-repo");
		expect(deriveLinkedProjectLabel("   ")).toBeNull();
	});

	it("removes only the removed project's own links", async () => {
		await writeLinkedProjectLinks(APP.workspaceId, [{ label: "lib", projectId: LIB.workspaceId }]);
		await writeLinkedProjectLinks(LIB.workspaceId, [{ label: "app", projectId: APP.workspaceId }]);

		await deleteLinkedProjectLinks(LIB.workspaceId);

		expect(existsSync(getLinkedProjectLinksPath(LIB.workspaceId))).toBe(false);
		await expect(readLinkedProjectLinks(APP.workspaceId)).resolves.toEqual([
			{ label: "lib", projectId: LIB.workspaceId },
		]);
	});

	it("reads the handoff defaults when the project has no settings yet", async () => {
		await expect(readLinkedProjectHandoffSettings(APP.workspaceId)).resolves.toEqual(
			DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS,
		);
		await writeLinkedProjectLinks(APP.workspaceId, []);
		// A file written before the policy existed (or by a links-only save) reads as the defaults.
		await expect(readLinkedProjectHandoffSettings(APP.workspaceId)).resolves.toEqual({
			autoStart: true,
			maxTasksPerCall: 4,
		});
	});

	it("round-trips the handoff policy with the links", async () => {
		await writeLinkedProjectLinks(APP.workspaceId, [{ label: "lib", projectId: LIB.workspaceId }], {
			autoStart: false,
			maxTasksPerCall: 6,
		});

		await expect(readLinkedProjectHandoffSettings(APP.workspaceId)).resolves.toEqual({
			autoStart: false,
			maxTasksPerCall: 6,
		});
		// Saving links alone keeps the stored policy: one Save in the dialog must not reset it.
		await writeLinkedProjectLinks(APP.workspaceId, [{ label: "lib", projectId: LIB.workspaceId }]);
		await expect(readLinkedProjectHandoffSettings(APP.workspaceId)).resolves.toEqual({
			autoStart: false,
			maxTasksPerCall: 6,
		});
	});

	it("sanitizes an untrusted handoff block", () => {
		expect(normalizeLinkedProjectHandoffSettings(undefined)).toEqual({ autoStart: true, maxTasksPerCall: 4 });
		expect(normalizeLinkedProjectHandoffSettings({ autoStart: false })).toEqual({
			autoStart: false,
			maxTasksPerCall: 4,
		});
		expect(normalizeLinkedProjectHandoffSettings({ maxTasksPerCall: 99 })).toMatchObject({ maxTasksPerCall: 8 });
		expect(normalizeLinkedProjectHandoffSettings({ maxTasksPerCall: 0 })).toMatchObject({ maxTasksPerCall: 1 });
		expect(normalizeLinkedProjectHandoffSettings({ maxTasksPerCall: "lots" })).toMatchObject({ maxTasksPerCall: 4 });
	});
});
