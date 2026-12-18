import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";

import { describe, expect, it } from "vitest";
import {
	LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES,
	LEGACY_DEFAULT_DIVERGENCE_PROMPT_TEMPLATES,
	LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES,
} from "../../../src/config/legacy-default-prompt-templates";
import {
	loadGlobalRuntimeConfig,
	loadRuntimeConfig,
	pickBestInstalledAgentIdFromDetected,
	saveRuntimeConfig,
	updateRuntimeConfig,
} from "../../../src/config/runtime-config";
import { createTempDir } from "../../utilities/temp-dir";

function withTemporaryEnv<T>(
	input: {
		home: string;
		pathPrefix?: string;
		replacePath?: boolean;
	},
	run: () => Promise<T>,
): Promise<T> {
	const previousHome = process.env.HOME;
	const previousUserProfile = process.env.USERPROFILE;
	const previousPath = process.env.PATH;
	process.env.HOME = input.home;
	process.env.USERPROFILE = input.home;
	if (input.pathPrefix) {
		process.env.PATH = input.replacePath
			? input.pathPrefix
			: previousPath
				? `${input.pathPrefix}${delimiter}${previousPath}`
				: input.pathPrefix;
	}
	return run().finally(() => {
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
		if (input.pathPrefix) {
			if (previousPath === undefined) {
				delete process.env.PATH;
			} else {
				process.env.PATH = previousPath;
			}
		}
	});
}

function writeFakeCommand(binDir: string, command: string): void {
	mkdirSync(binDir, { recursive: true });
	if (process.platform === "win32") {
		const scriptPath = join(binDir, `${command}.cmd`);
		writeFileSync(scriptPath, "@echo off\r\nexit /b 0\r\n", "utf8");
		return;
	}
	const scriptPath = join(binDir, command);
	writeFileSync(scriptPath, "#!/bin/sh\nexit 0\n", "utf8");
	chmodSync(scriptPath, 0o755);
}

describe.sequential("runtime-config auto agent selection", () => {
	it("selects agents using the configured priority order", () => {
		expect(pickBestInstalledAgentIdFromDetected(["codex", "opencode", "gemini"])).toBe("codex");
		expect(pickBestInstalledAgentIdFromDetected(["opencode", "droid", "gemini"])).toBe("droid");
		expect(pickBestInstalledAgentIdFromDetected(["kiro-cli", "gemini"])).toBe("kiro");
		expect(pickBestInstalledAgentIdFromDetected(["droid", "gemini", "cline"])).toBe("droid");
		expect(pickBestInstalledAgentIdFromDetected(["gemini", "cline"])).toBeNull();
		expect(pickBestInstalledAgentIdFromDetected(["claude", "codex", "cline"])).toBe("claude");
		expect(pickBestInstalledAgentIdFromDetected(["claude", "droid"])).toBe("claude");
		expect(pickBestInstalledAgentIdFromDetected(["cline"])).toBeNull();
		expect(pickBestInstalledAgentIdFromDetected([])).toBeNull();
	});

	it("auto-selects and persists when unset", async () => {
		if (process.platform === "win32") {
			return;
		}
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-");
		const { path: tempBin, cleanup: cleanupBin } = createTempDir("kanban-bin-runtime-config-");

		try {
			writeFakeCommand(tempBin, "opencode");
			writeFakeCommand(tempBin, "codex");
			writeFakeCommand(tempBin, "gemini");

			const previousShell = process.env.SHELL;
			try {
				process.env.SHELL = "/definitely-not-a-shell";
				const isolatedPath = `${tempBin}${delimiter}/usr/bin${delimiter}/bin`;
				await withTemporaryEnv({ home: tempHome, pathPrefix: isolatedPath, replacePath: true }, async () => {
					const state = await loadRuntimeConfig(tempProject);
					expect(state.selectedAgentId).toBe("codex");
					const persisted = JSON.parse(
						readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8"),
					) as {
						selectedAgentId?: string;
						agentAutonomousModeEnabled?: boolean;
						readyForReviewNotificationsEnabled?: boolean;
						commitPromptTemplate?: string;
						openPrPromptTemplate?: string;
					};
					expect(persisted.selectedAgentId).toBe("codex");
					expect(persisted.agentAutonomousModeEnabled).toBeUndefined();
					expect(persisted.readyForReviewNotificationsEnabled).toBeUndefined();
					expect(persisted.commitPromptTemplate).toBeUndefined();
					expect(persisted.openPrPromptTemplate).toBeUndefined();

					const reloadedState = await loadRuntimeConfig(tempProject);
					expect(reloadedState.selectedAgentId).toBe("codex");
				});
			} finally {
				if (previousShell === undefined) {
					delete process.env.SHELL;
				} else {
					process.env.SHELL = previousShell;
				}
			}
		} finally {
			cleanupBin();
			cleanupProject();
			cleanupHome();
		}
	});

	it("does not write config when no supported CLI is detected", async () => {
		if (process.platform === "win32") {
			return;
		}
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-default-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-default-");
		const { path: tempBin, cleanup: cleanupBin } = createTempDir("kanban-bin-runtime-config-default-");

		try {
			const previousShell = process.env.SHELL;
			try {
				process.env.SHELL = "/definitely-not-a-shell";
				await withTemporaryEnv({ home: tempHome, pathPrefix: tempBin, replacePath: true }, async () => {
					const state = await loadRuntimeConfig(tempProject);
					expect(state.selectedAgentId).toBe("cline");
					expect(existsSync(join(tempHome, ".cline", "kanban", "config.json"))).toBe(false);
				});
			} finally {
				if (previousShell === undefined) {
					delete process.env.SHELL;
				} else {
					process.env.SHELL = previousShell;
				}
			}
		} finally {
			cleanupBin();
			cleanupProject();
			cleanupHome();
		}
	});

	it("treats the home directory as global-only config scope", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-home-scope-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const state = await loadRuntimeConfig(tempHome);
				expect(state.globalConfigPath).toBe(join(tempHome, ".cline", "kanban", "config.json"));
				expect(state.projectConfigPath).toBeNull();
				expect(state.shortcuts).toEqual([]);

				const updated = await updateRuntimeConfig(tempHome, {
					selectedAgentId: "codex",
				});
				expect(updated.selectedAgentId).toBe("codex");
				expect(updated.projectConfigPath).toBeNull();

				const globalPayload = JSON.parse(
					readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8"),
				) as {
					selectedAgentId?: string;
					shortcuts?: unknown;
				};
				expect(globalPayload.selectedAgentId).toBe("codex");
				expect(globalPayload.shortcuts).toBeUndefined();
			});
		} finally {
			cleanupHome();
		}
	});

	it("loads global runtime config without a project scope", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-global-only-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const state = await loadGlobalRuntimeConfig();
				expect(state.globalConfigPath).toBe(join(tempHome, ".cline", "kanban", "config.json"));
				expect(state.projectConfigPath).toBeNull();
				expect(state.shortcuts).toEqual([]);
			});
		} finally {
			cleanupHome();
		}
	});

	it("migrates an untouched legacy commit prompt and keeps customized prompts", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-legacy-prompt-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-legacy-prompt-",
		);

		try {
			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			const legacyCommitPrompt = LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES[0] as string;
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify({ commitPromptTemplate: legacyCommitPrompt }, null, 2),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome }, async () => {
				const migrated = await loadRuntimeConfig(tempProject);
				expect(migrated.commitPromptTemplate).toBe(migrated.commitPromptTemplateDefault);
				expect(migrated.commitPromptTemplate).not.toBe(legacyCommitPrompt);
				expect(migrated.commitPromptTemplate).not.toContain("checking out {{base_ref}} there");
			});

			// Every registered legacy default has to migrate; this is what keeps
			// "change the default, add the previous text to the list" honest.
			for (const legacyPrompt of LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES) {
				writeFileSync(
					join(runtimeConfigDir, "config.json"),
					JSON.stringify({ commitPromptTemplate: legacyPrompt }, null, 2),
					"utf8",
				);
				await withTemporaryEnv({ home: tempHome }, async () => {
					const migrated = await loadRuntimeConfig(tempProject);
					expect(migrated.commitPromptTemplate).toBe(migrated.commitPromptTemplateDefault);
				});
			}

			const customPrompt = "Commit my way onto {{base_ref}}.";
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify({ commitPromptTemplate: customPrompt }, null, 2),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome }, async () => {
				const custom = await loadRuntimeConfig(tempProject);
				expect(custom.commitPromptTemplate).toBe(customPrompt);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("tells the agent to retry when Kanban's own git polling holds the index lock", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-index-lock-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-index-lock-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				// The agent has to know the lock is usually ours, and must not delete it
				// or reach for --no-verify.
				expect(current.commitPromptTemplateDefault).toContain("index.lock");
				expect(current.commitPromptTemplateDefault).toContain("Wait a few seconds and retry");
				expect(current.commitPromptTemplateDefault).toContain("Never delete the lock file");
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("has the agent write the commit message and treats a conflict as a paused rebase", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-land-message-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-land-message-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				const commitPrompt = current.commitPromptTemplateDefault;

				// Kanban never invents the message on the normal path.
				expect(commitPrompt).toContain("Write the commit message yourself");
				expect(commitPrompt).toContain("kanban task land --message");
				// A conflict is framed as paused, with the shared resolution policy.
				expect(commitPrompt).toContain("the rebase is PAUSED in this worktree");
				expect(commitPrompt).toContain("Never run 'git rebase --abort'");
				expect(commitPrompt).toContain("Keep both the incoming change and the local intent");
				// A terminal failure names its step instead of inviting a blind retry.
				expect(commitPrompt).toContain("read its 'stage' and 'error' fields");
				expect(commitPrompt).toContain("Do not loop on the same command");
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("tells the agent a shell timeout is not a land failure", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-land-timeout-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-land-timeout-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);

				for (const prompt of [current.commitPromptTemplateDefault, current.featurePromptTemplateDefault]) {
					// The land runs inside Kanban; a killed caller says nothing about the work.
					expect(prompt).toContain("Command timed out after 30000ms");
					expect(prompt).toContain("keeps running inside Kanban");
					expect(prompt).toContain("kanban task land --status");
				}
				// A cut-off land still has to be reported from, not guessed at.
				expect(current.commitPromptTemplateDefault).toContain("Do not mark the task blocked because of it");
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("migrates a stored feature prompt that predates the timeout warning", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-feature-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-feature-");

		try {
			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify({ featurePromptTemplate: LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES[0] }),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome }, async () => {
				const migrated = await loadRuntimeConfig(tempProject);
				expect(migrated.featurePromptTemplate).toBe(migrated.featurePromptTemplateDefault);
				expect(migrated.featurePromptTemplate).toContain("keeps running inside Kanban");
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("migrates the previous divergence prompt to the shared conflict policy", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-divergence-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-divergence-");

		try {
			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify({ resolveDivergencePromptTemplate: LEGACY_DEFAULT_DIVERGENCE_PROMPT_TEMPLATES[0] }),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome }, async () => {
				const migrated = await loadRuntimeConfig(tempProject);
				expect(migrated.resolveDivergencePromptTemplate).toBe(migrated.resolveDivergencePromptTemplateDefault);
				// The shared policy is what both conflict paths now teach.
				expect(migrated.resolveDivergencePromptTemplateDefault).toContain(
					"Keep both the incoming change and the local intent",
				);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("reports the commit id plainly and says push, not publish", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-commit-report-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-commit-report-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				const commitPrompt = current.commitPromptTemplateDefault;

				// A bare `C` placeholder made agents answer with an assignment (`C = <hash>`) instead
				// of a commit id, and "publish" made a bare local commit sound pushed.
				expect(commitPrompt).not.toContain("commit hash C");
				expect(commitPrompt).not.toContain("C:refs/heads");
				expect(commitPrompt).not.toContain("Publish C");
				expect(commitPrompt).toContain("- Commit: the commit id the land created, as a bare hash");
				expect(commitPrompt).toContain("- Pushed: the final commit id on {{base_ref}}");
				expect(commitPrompt.toLowerCase()).not.toContain("publish");
				// A successful landing ends the turn, so the agent must not plan a summary afterwards.
				expect(commitPrompt).toContain("A successful landing ends your turn");

				const openPrPrompt = current.openPrPromptTemplateDefault;
				expect(openPrPrompt).not.toContain("commit hash C");
				expect(openPrPrompt).not.toContain("git branch <branch-name> C");
				expect(openPrPrompt.toLowerCase()).not.toContain("publish");

				// The retired `C` generation has to stay registered, or a config still holding it
				// never migrates to the current default.
				expect(LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES.some((prompt) => prompt.includes("commit hash C"))).toBe(
					true,
				);
				expect(LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES).not.toContain(commitPrompt);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("lets the commit prompt read origin while keeping the branch moves with Kanban", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-origin-read-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-origin-read-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				const commitPrompt = current.commitPromptTemplateDefault;

				// A fetch moves no HEAD and no working tree, so it is no longer in the banned list;
				// it is how the agent checks whether a sibling task's work affects this one.
				expect(commitPrompt).toContain("git fetch origin {{base_ref}}");
				expect(commitPrompt).not.toContain("git merge, git fetch or git push by hand");
				expect(commitPrompt).toContain("git pull");
				// The generation that banned the fetch stays registered, so a config still holding
				// it migrates instead of pinning an agent that cannot look at origin.
				expect(
					LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES.some((prompt) =>
						prompt.includes("git merge, git fetch or git push by hand"),
					),
				).toBe(true);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("normalizes unsupported configured agents to the default launch agent", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-set-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-set-");
		const { path: tempBin, cleanup: cleanupBin } = createTempDir("kanban-bin-runtime-config-set-");

		try {
			writeFakeCommand(tempBin, "claude");
			writeFakeCommand(tempBin, "codex");

			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify(
					{
						selectedAgentId: "gemini",
					},
					null,
					2,
				),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome, pathPrefix: tempBin }, async () => {
				const state = await loadRuntimeConfig(tempProject);
				expect(state.selectedAgentId).toBe("cline");
			});
		} finally {
			cleanupBin();
			cleanupProject();
			cleanupHome();
		}
	});

	it("does not auto-select when global config file already exists without selected agent", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-existing-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-existing-");
		const { path: tempBin, cleanup: cleanupBin } = createTempDir("kanban-bin-runtime-config-existing-");

		try {
			writeFakeCommand(tempBin, "codex");

			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			writeFileSync(
				join(runtimeConfigDir, "config.json"),
				JSON.stringify(
					{
						readyForReviewNotificationsEnabled: true,
					},
					null,
					2,
				),
				"utf8",
			);

			await withTemporaryEnv({ home: tempHome, pathPrefix: tempBin }, async () => {
				const state = await loadRuntimeConfig(tempProject);
				expect(state.selectedAgentId).toBe("cline");
			});
		} finally {
			cleanupBin();
			cleanupProject();
			cleanupHome();
		}
	});

	it("save omits default keys when they were not previously set", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-omit-defaults-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-omit-defaults-",
		);

		try {
			const runtimeConfigDir = join(tempHome, ".cline", "kanban");
			mkdirSync(runtimeConfigDir, { recursive: true });
			writeFileSync(join(runtimeConfigDir, "config.json"), "{}", "utf8");

			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				await saveRuntimeConfig(tempProject, {
					selectedAgentId: "cline",
					selectedShortcutLabel: null,
					agentAutonomousModeEnabled: true,
					readyForReviewNotificationsEnabled: true,
					autoCompactEnabled: true,
					compactAggressiveness: "balanced",
					contextWindowOverride: null,
					compactionStrategy: null,
					shortcuts: [],
					worktreeSetupCommand: null,
					defaultBaseRef: null,
					commitPromptTemplate: current.commitPromptTemplateDefault,
					openPrPromptTemplate: current.openPrPromptTemplateDefault,
					featurePromptTemplate: current.featurePromptTemplateDefault,
					projectMemoryPromptTemplate: current.projectMemoryPromptTemplateDefault,
					clineRulesPromptTemplate: current.clineRulesPromptTemplateDefault,
					resolveDivergencePromptTemplate: current.resolveDivergencePromptTemplateDefault,
					autoRebaseDivergedBranch: false,
					agentAssistedBranchReconcile: false,
					landAutoRebase: true,
					autoRebaseMemoryOnlyDivergence: true,
					memorySquashOnOrigin: true,
				});

				const globalPayload = JSON.parse(
					readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8"),
				) as {
					selectedAgentId?: string;
					agentAutonomousModeEnabled?: boolean;
					readyForReviewNotificationsEnabled?: boolean;
					autoCompactEnabled?: boolean;
					compactAggressiveness?: string;
					contextWindowOverride?: number | null;
					compactionStrategy?: string | null;
					commitPromptTemplate?: string;
					openPrPromptTemplate?: string;
				};
				expect(globalPayload.selectedAgentId).toBeUndefined();
				expect(globalPayload.agentAutonomousModeEnabled).toBeUndefined();
				expect(globalPayload.readyForReviewNotificationsEnabled).toBeUndefined();
				expect(globalPayload.autoCompactEnabled).toBeUndefined();
				expect(globalPayload.compactAggressiveness).toBeUndefined();
				expect(globalPayload.contextWindowOverride).toBeUndefined();
				expect(globalPayload.compactionStrategy).toBeUndefined();
				expect(globalPayload.commitPromptTemplate).toBeUndefined();
				expect(globalPayload.openPrPromptTemplate).toBeUndefined();
				expect(existsSync(join(tempProject, ".cline", "kanban", "config.json"))).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("persists a project's default base ref and drops it again when cleared", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-default-ref-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-default-ref-",
		);
		const projectConfigPath = join(tempProject, ".cline", "kanban", "config.json");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const initial = await loadRuntimeConfig(tempProject);
				expect(initial.defaultBaseRef).toBeNull();

				// `refs/heads/` is stripped so the stored value matches the picker's option values.
				const saved = await updateRuntimeConfig(tempProject, { defaultBaseRef: "refs/heads/develop" });
				expect(saved.defaultBaseRef).toBe("develop");
				const written = JSON.parse(readFileSync(projectConfigPath, "utf8")) as { defaultBaseRef?: string };
				expect(written.defaultBaseRef).toBe("develop");
				expect((await loadRuntimeConfig(tempProject)).defaultBaseRef).toBe("develop");

				const cleared = await updateRuntimeConfig(tempProject, { defaultBaseRef: null });
				expect(cleared.defaultBaseRef).toBeNull();
				// Nothing else lives in the project config, so clearing the default removes the file.
				expect(existsSync(projectConfigPath)).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("refuses a stored default base ref that git could not resolve", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-bad-default-ref-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-bad-default-ref-",
		);
		const projectConfigPath = join(tempProject, ".cline", "kanban", "config.json");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				// A ref git rejects is dropped rather than carried into a worktree; the pickers fall back
				// to the checkout's current branch.
				const saved = await updateRuntimeConfig(tempProject, { defaultBaseRef: "feature branch" });
				expect(saved.defaultBaseRef).toBeNull();
				expect(existsSync(projectConfigPath)).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("persists context management settings and clears overrides back to defaults", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-compaction-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-compaction-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				const baseConfig = {
					selectedAgentId: "cline" as const,
					selectedShortcutLabel: null,
					agentAutonomousModeEnabled: true,
					readyForReviewNotificationsEnabled: true,
					shortcuts: [],
					worktreeSetupCommand: null,
					defaultBaseRef: null,
					commitPromptTemplate: current.commitPromptTemplateDefault,
					openPrPromptTemplate: current.openPrPromptTemplateDefault,
					featurePromptTemplate: current.featurePromptTemplateDefault,
					projectMemoryPromptTemplate: current.projectMemoryPromptTemplateDefault,
					clineRulesPromptTemplate: current.clineRulesPromptTemplateDefault,
					resolveDivergencePromptTemplate: current.resolveDivergencePromptTemplateDefault,
					autoRebaseDivergedBranch: false,
					agentAssistedBranchReconcile: false,
					landAutoRebase: true,
					autoRebaseMemoryOnlyDivergence: true,
					memorySquashOnOrigin: true,
				};
				const readGlobalPayload = () =>
					JSON.parse(readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8")) as {
						autoCompactEnabled?: boolean;
						compactAggressiveness?: string;
						contextWindowOverride?: number;
						compactionStrategy?: string;
					};

				await saveRuntimeConfig(tempProject, {
					...baseConfig,
					autoCompactEnabled: false,
					compactAggressiveness: "aggressive",
					contextWindowOverride: 100_000,
					compactionStrategy: "basic",
				});

				const written = readGlobalPayload();
				expect(written.autoCompactEnabled).toBe(false);
				expect(written.compactAggressiveness).toBe("aggressive");
				expect(written.contextWindowOverride).toBe(100_000);
				expect(written.compactionStrategy).toBe("basic");

				const reloaded = await loadRuntimeConfig(tempProject);
				expect(reloaded.autoCompactEnabled).toBe(false);
				expect(reloaded.compactAggressiveness).toBe("aggressive");
				expect(reloaded.contextWindowOverride).toBe(100_000);
				expect(reloaded.compactionStrategy).toBe("basic");

				await saveRuntimeConfig(tempProject, {
					...baseConfig,
					autoCompactEnabled: true,
					compactAggressiveness: "balanced",
					contextWindowOverride: null,
					compactionStrategy: null,
				});

				// Null overrides are dropped from the file entirely rather than written as null.
				const clearedPayload = readGlobalPayload();
				expect(clearedPayload.contextWindowOverride).toBeUndefined();
				expect(clearedPayload.compactionStrategy).toBeUndefined();

				const cleared = await loadRuntimeConfig(tempProject);
				expect(cleared.autoCompactEnabled).toBe(true);
				expect(cleared.compactAggressiveness).toBe("balanced");
				expect(cleared.contextWindowOverride).toBeNull();
				expect(cleared.compactionStrategy).toBeNull();
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("removes an existing empty project config file when no shortcuts are saved", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-cleanup-empty-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-cleanup-empty-",
		);

		try {
			const runtimeProjectConfigDir = join(tempProject, ".cline", "kanban");
			mkdirSync(runtimeProjectConfigDir, { recursive: true });
			writeFileSync(join(runtimeProjectConfigDir, "config.json"), "{}", "utf8");

			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				await saveRuntimeConfig(tempProject, {
					selectedAgentId: "cline",
					selectedShortcutLabel: null,
					agentAutonomousModeEnabled: true,
					readyForReviewNotificationsEnabled: true,
					autoCompactEnabled: true,
					compactAggressiveness: "balanced",
					contextWindowOverride: null,
					compactionStrategy: null,
					shortcuts: [],
					worktreeSetupCommand: null,
					defaultBaseRef: null,
					commitPromptTemplate: current.commitPromptTemplateDefault,
					openPrPromptTemplate: current.openPrPromptTemplateDefault,
					featurePromptTemplate: current.featurePromptTemplateDefault,
					projectMemoryPromptTemplate: current.projectMemoryPromptTemplateDefault,
					clineRulesPromptTemplate: current.clineRulesPromptTemplateDefault,
					resolveDivergencePromptTemplate: current.resolveDivergencePromptTemplateDefault,
					autoRebaseDivergedBranch: false,
					agentAssistedBranchReconcile: false,
					landAutoRebase: true,
					autoRebaseMemoryOnlyDivergence: true,
					memorySquashOnOrigin: true,
				});

				expect(existsSync(join(tempProject, ".cline", "kanban", "config.json"))).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("removes the project config file when the last shortcut is deleted", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-remove-last-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-remove-last-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				await saveRuntimeConfig(tempProject, {
					selectedAgentId: "cline",
					selectedShortcutLabel: null,
					agentAutonomousModeEnabled: true,
					readyForReviewNotificationsEnabled: true,
					autoCompactEnabled: true,
					compactAggressiveness: "balanced",
					contextWindowOverride: null,
					compactionStrategy: null,
					shortcuts: [{ label: "Ship", command: "npm run ship", icon: "rocket" }],
					worktreeSetupCommand: null,
					defaultBaseRef: null,
					commitPromptTemplate: current.commitPromptTemplateDefault,
					openPrPromptTemplate: current.openPrPromptTemplateDefault,
					featurePromptTemplate: current.featurePromptTemplateDefault,
					projectMemoryPromptTemplate: current.projectMemoryPromptTemplateDefault,
					clineRulesPromptTemplate: current.clineRulesPromptTemplateDefault,
					resolveDivergencePromptTemplate: current.resolveDivergencePromptTemplateDefault,
					autoRebaseDivergedBranch: false,
					agentAssistedBranchReconcile: false,
					landAutoRebase: true,
					autoRebaseMemoryOnlyDivergence: true,
					memorySquashOnOrigin: true,
				});
				expect(existsSync(join(tempProject, ".cline", "kanban", "config.json"))).toBe(true);

				await updateRuntimeConfig(tempProject, {
					shortcuts: [],
				});

				expect(existsSync(join(tempProject, ".cline", "kanban", "config.json"))).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("updateRuntimeConfig supports partial updates", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-partial-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-partial-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				await loadRuntimeConfig(tempProject);

				const updated = await updateRuntimeConfig(tempProject, {
					selectedAgentId: "codex",
				});
				expect(updated.selectedAgentId).toBe("codex");

				const globalPayload = JSON.parse(
					readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8"),
				) as {
					selectedAgentId?: string;
					selectedShortcutLabel?: string;
					agentAutonomousModeEnabled?: boolean;
					readyForReviewNotificationsEnabled?: boolean;
				};
				expect(globalPayload.selectedAgentId).toBe("codex");
				expect(globalPayload.selectedShortcutLabel).toBeUndefined();
				expect(globalPayload.agentAutonomousModeEnabled).toBeUndefined();
				expect(globalPayload.readyForReviewNotificationsEnabled).toBeUndefined();
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("persists autonomous mode when disabled", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-autonomous-disabled-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-autonomous-disabled-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const updated = await updateRuntimeConfig(tempProject, {
					agentAutonomousModeEnabled: false,
				});
				expect(updated.agentAutonomousModeEnabled).toBe(false);

				const globalPayload = JSON.parse(
					readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8"),
				) as {
					agentAutonomousModeEnabled?: boolean;
				};
				expect(globalPayload.agentAutonomousModeEnabled).toBe(false);

				const reloaded = await loadRuntimeConfig(tempProject);
				expect(reloaded.agentAutonomousModeEnabled).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("preserves concurrent config updates across processes", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-concurrent-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir("kanban-project-runtime-config-concurrent-");

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				await loadRuntimeConfig(tempProject);

				const [selectedAgentState, autonomousModeState] = await Promise.all([
					updateRuntimeConfig(tempProject, {
						selectedAgentId: "codex",
					}),
					updateRuntimeConfig(tempProject, {
						agentAutonomousModeEnabled: false,
					}),
				]);

				expect(selectedAgentState.selectedAgentId).toBe("codex");
				expect(autonomousModeState.agentAutonomousModeEnabled).toBe(false);

				const reloaded = await loadRuntimeConfig(tempProject);
				expect(reloaded.selectedAgentId).toBe("codex");
				expect(reloaded.agentAutonomousModeEnabled).toBe(false);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});

	it("persists and resets the action prompt templates", async () => {
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-runtime-config-action-prompts-");
		const { path: tempProject, cleanup: cleanupProject } = createTempDir(
			"kanban-project-runtime-config-action-prompts-",
		);

		try {
			await withTemporaryEnv({ home: tempHome }, async () => {
				const current = await loadRuntimeConfig(tempProject);
				const customMemoryPrompt = "Remember {{memory_path}} for {{repo_path}}";
				const customRulesPrompt = "Teach .clinerules one lesson";

				const updated = await updateRuntimeConfig(tempProject, {
					projectMemoryPromptTemplate: customMemoryPrompt,
					clineRulesPromptTemplate: customRulesPrompt,
				});
				expect(updated.projectMemoryPromptTemplate).toBe(customMemoryPrompt);
				expect(updated.clineRulesPromptTemplate).toBe(customRulesPrompt);
				expect(updated.commitPromptTemplate).toBe(current.commitPromptTemplate);

				const reloaded = await loadRuntimeConfig(tempProject);
				expect(reloaded.projectMemoryPromptTemplate).toBe(customMemoryPrompt);
				expect(reloaded.clineRulesPromptTemplate).toBe(customRulesPrompt);
				expect(reloaded.projectMemoryPromptTemplateDefault).toBe(current.projectMemoryPromptTemplateDefault);
				expect(reloaded.clineRulesPromptTemplateDefault).toBe(current.clineRulesPromptTemplateDefault);

				const reset = await updateRuntimeConfig(tempProject, {
					projectMemoryPromptTemplate: reloaded.projectMemoryPromptTemplateDefault,
					clineRulesPromptTemplate: reloaded.clineRulesPromptTemplateDefault,
				});
				expect(reset.projectMemoryPromptTemplate).toBe(reloaded.projectMemoryPromptTemplateDefault);
				expect(reset.clineRulesPromptTemplate).toBe(reloaded.clineRulesPromptTemplateDefault);

				const persistedRaw = readFileSync(join(tempHome, ".cline", "kanban", "config.json"), "utf8");
				expect(persistedRaw).not.toContain(customMemoryPrompt);
				expect(persistedRaw).not.toContain(customRulesPrompt);
			});
		} finally {
			cleanupProject();
			cleanupHome();
		}
	});
});
