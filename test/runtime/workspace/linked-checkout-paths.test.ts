import { describe, expect, it } from "vitest";

import {
	getLinkedCheckoutContainerPath,
	getLinkedCheckoutPath,
	isLinkedCheckoutPath,
	normalizeLinkedCheckoutLabel,
	resolveLinkedCheckoutWorktreePath,
} from "../../../src/workspace/linked-checkout-paths";

const WORKTREE = "/Users/dev/.cline/worktrees/1234/casabot";

describe("linked-checkout-paths", () => {
	it("places a checkout inside the task worktree, ignored by the container", () => {
		expect(getLinkedCheckoutContainerPath(WORKTREE)).toContain("/.kanban/checkouts");
		expect(getLinkedCheckoutPath(WORKTREE, "shared-lib")).toBe(`${WORKTREE}/.kanban/checkouts/shared-lib`);
	});

	it("normalizes labels into one safe path segment", () => {
		expect(normalizeLinkedCheckoutLabel("  Shared Lib ")).toBe("shared-lib");
		expect(normalizeLinkedCheckoutLabel("../etc/passwd")).toBe("etc-passwd");
		expect(normalizeLinkedCheckoutLabel("a//b")).toBe("a-b");
		expect(normalizeLinkedCheckoutLabel("--x--")).toBe("x");
	});

	it("rejects labels that cannot be a directory name", () => {
		expect(normalizeLinkedCheckoutLabel("")).toBeNull();
		expect(normalizeLinkedCheckoutLabel("   ")).toBeNull();
		expect(normalizeLinkedCheckoutLabel("...")).toBeNull();
		expect(normalizeLinkedCheckoutLabel("a".repeat(80))).toBeNull();
	});

	it("recognizes a path inside a granted checkout and its worktree", () => {
		const checkoutPath = `${WORKTREE}/.kanban/checkouts/shared-lib/src/index.ts`;

		expect(isLinkedCheckoutPath(checkoutPath)).toBe(true);
		expect(resolveLinkedCheckoutWorktreePath(checkoutPath)).toBe(WORKTREE);
	});

	it("does not mistake the repo memory directory or a normal worktree for a checkout", () => {
		expect(isLinkedCheckoutPath(`${WORKTREE}/.kanban/memory.md`)).toBe(false);
		expect(isLinkedCheckoutPath(`${WORKTREE}/src/index.ts`)).toBe(false);
		expect(isLinkedCheckoutPath("/Users/dev/projects/casabot")).toBe(false);
		// The container itself is not a checkout.
		expect(isLinkedCheckoutPath(`${WORKTREE}/.kanban/checkouts`)).toBe(false);
	});
});
