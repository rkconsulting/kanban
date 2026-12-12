import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { countTestFiles, readVitestFilters } from "../../../src/workspace/task-land-test-count";
import { createTempDir } from "../../utilities/temp-dir";

function writeFile(root: string, relativePath: string, content: string, executable = false): void {
	const fullPath = join(root, relativePath);
	mkdirSync(join(fullPath, ".."), { recursive: true });
	writeFileSync(fullPath, content, "utf8");
	if (executable) {
		chmodSync(fullPath, 0o755);
	}
}

describe("readVitestFilters", () => {
	it("keeps path filters and drops flags", () => {
		expect(readVitestFilters("vitest run test/runtime test/utilities --silent")).toEqual([
			"test/runtime",
			"test/utilities",
		]);
	});

	it("returns no filters for an unfiltered run", () => {
		expect(readVitestFilters("vitest run")).toEqual([]);
		expect(readVitestFilters("npm run test")).toEqual([]);
	});
});

describe("countTestFiles", () => {
	let repo: { path: string; cleanup: () => void };

	beforeEach(() => {
		repo = createTempDir("kanban-land-test-count-");
	});

	afterEach(() => {
		repo.cleanup();
	});

	it("counts what the hook's own vitest invocation would run", async () => {
		writeFile(repo.path, ".husky/pre-commit", "#!/bin/sh\nnpm run typecheck && npm run test:precommit\n", true);
		writeFile(
			repo.path,
			"package.json",
			JSON.stringify({
				scripts: {
					typecheck: "tsc --noEmit",
					"test:precommit": "npm run test:fast",
					"test:fast": "vitest run test/runtime test/utilities",
				},
			}),
		);
		writeFile(
			repo.path,
			"node_modules/.bin/vitest",
			"#!/bin/sh\nprintf 'test/a.test.ts\\ntest/b.test.ts\\n'\n",
			true,
		);

		await expect(countTestFiles({ worktreePath: repo.path })).resolves.toBe(2);
	});

	it("returns null when the repository has no hook to read", async () => {
		writeFile(repo.path, "package.json", JSON.stringify({ scripts: {} }));

		await expect(countTestFiles({ worktreePath: repo.path })).resolves.toBeNull();
	});

	it("returns null when vitest is not installed in the worktree", async () => {
		writeFile(repo.path, ".husky/pre-commit", "npm run test\n", true);
		writeFile(repo.path, "package.json", JSON.stringify({ scripts: { test: "vitest run" } }));

		await expect(countTestFiles({ worktreePath: repo.path })).resolves.toBeNull();
	});
});
