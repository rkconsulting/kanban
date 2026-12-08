import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DefaultBaseRefSection } from "@/components/shared/default-base-ref-section";

const BRANCH_OPTIONS = [
	{ value: "rkc-custom", label: "rkc-custom (current)" },
	{ value: "main", label: "main (default)" },
	{ value: "develop", label: "develop" },
];

describe("DefaultBaseRefSection", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	function render(props: Parameters<typeof DefaultBaseRefSection>[0]): void {
		act(() => {
			root.render(<DefaultBaseRefSection {...props} />);
		});
	}

	it("renders nothing until there are branches to pick from", () => {
		render({ branchOptions: [], defaultBaseRef: "", missingDefaultBaseRef: "" });

		expect(container.textContent).toBe("");
	});

	it("shows the branch new tasks start from and says so", () => {
		render({ branchOptions: BRANCH_OPTIONS, defaultBaseRef: "develop", missingDefaultBaseRef: "" });

		const section = container.querySelector("section");
		expect(section).toBeInstanceOf(HTMLElement);
		// `shrink-0`: the band is chrome; `ColumnContextPanel` below owns the shrinking and scrolling.
		expect(section?.className).toContain("shrink-0");
		expect(container.textContent).toContain("Default base ref");
		expect(container.textContent).toContain("New tasks start from this branch.");
		expect(container.textContent).toContain("develop");
	});

	it("does not claim a missing branch when the stored default still exists", () => {
		render({ branchOptions: BRANCH_OPTIONS, defaultBaseRef: "main", missingDefaultBaseRef: "" });

		expect(container.textContent).not.toContain("no longer in this repository");
	});

	it("names a stored default the repository no longer has, and the fallback in use", () => {
		render({
			branchOptions: BRANCH_OPTIONS,
			defaultBaseRef: "rkc-custom",
			missingDefaultBaseRef: "feature/deleted-upstream",
		});

		const warning = container.querySelector(".text-status-orange");
		expect(warning).toBeInstanceOf(HTMLElement);
		expect(warning?.textContent).toContain("feature/deleted-upstream");
		expect(warning?.textContent).toContain("rkc-custom");
	});

	it("picks a branch through the dropdown", async () => {
		const onDefaultBaseRefChange = vi.fn();
		render({
			branchOptions: BRANCH_OPTIONS,
			defaultBaseRef: "rkc-custom",
			missingDefaultBaseRef: "",
			onDefaultBaseRefChange,
		});

		const trigger = container.querySelector("button");
		expect(trigger).toBeInstanceOf(HTMLButtonElement);
		await act(async () => {
			trigger?.click();
		});
		const option = Array.from(document.querySelectorAll("button")).find((candidate) =>
			candidate.textContent?.includes("develop"),
		);
		await act(async () => {
			option?.click();
		});

		expect(onDefaultBaseRefChange).toHaveBeenCalledWith("develop");
	});

	it("disables the picker when the project default cannot be saved", () => {
		render({ branchOptions: BRANCH_OPTIONS, defaultBaseRef: "main", missingDefaultBaseRef: "" });

		expect(container.querySelector("button")?.disabled).toBe(true);
	});
});
