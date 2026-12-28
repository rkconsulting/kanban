import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DefaultBaseRefWarning } from "@/components/shared/default-base-ref-warning";

describe("DefaultBaseRefWarning", () => {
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

	function render(missingDefaultBaseRef: string, defaultBaseRef: string): void {
		act(() => {
			root.render(
				<DefaultBaseRefWarning missingDefaultBaseRef={missingDefaultBaseRef} defaultBaseRef={defaultBaseRef} />,
			);
		});
	}

	it("says nothing while the stored default still exists", () => {
		render("", "main");

		expect(container.textContent).toBe("");
	});

	it("names a stored default the repository no longer has, and the fallback in use", () => {
		render("feature/deleted-upstream", "rkc-custom");

		const warning = container.querySelector(".text-status-orange");
		expect(warning).toBeInstanceOf(HTMLElement);
		expect(warning?.textContent).toContain("feature/deleted-upstream");
		expect(warning?.textContent).toContain("rkc-custom");
		expect(warning?.textContent).toContain("no longer in this repository");
	});
});
