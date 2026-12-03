import { describe, expect, it } from "vitest";

import {
	BRANCH_DIVERGENCE_PROMPT_VARIABLES,
	buildBranchDivergencePrompt,
} from "@/agent-actions/branch-divergence-prompt";

describe("buildBranchDivergencePrompt", () => {
	it("declares every token the default template uses", () => {
		expect(BRANCH_DIVERGENCE_PROMPT_VARIABLES.map((variable) => variable.token)).toEqual([
			"{{base_ref}}",
			"{{worktree_path}}",
			"{{conflict_files}}",
		]);
	});

	it("substitutes the scratch worktree and the conflicted files", () => {
		const prompt = buildBranchDivergencePrompt({
			baseRef: "feature/x",
			worktreePath: "/tmp/reconcile-abc",
			conflictFiles: ["src/a.ts", "src/b.ts"],
			template: "rebase {{base_ref}} in {{worktree_path}}: {{conflict_files}}",
			templateDefault: null,
		});

		expect(prompt).toBe("rebase feature/x in /tmp/reconcile-abc: src/a.ts, src/b.ts");
	});

	it("falls back to a prompt that names the worktree", () => {
		const prompt = buildBranchDivergencePrompt({
			baseRef: "main",
			worktreePath: "/tmp/reconcile-xyz",
			conflictFiles: [],
			template: null,
			templateDefault: null,
		});

		expect(prompt).toContain("/tmp/reconcile-xyz");
		expect(prompt).toContain("rebase --continue");
	});
});
