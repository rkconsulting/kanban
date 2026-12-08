import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BaseRefLabel } from "@/components/shared/base-ref-label";

describe("BaseRefLabel", () => {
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

	function render(props: Parameters<typeof BaseRefLabel>[0]): void {
		act(() => {
			root.render(<BaseRefLabel {...props} />);
		});
	}

	it("renders nothing when the card has no base ref", () => {
		render({ baseRef: "   " });

		expect(container.textContent).toBe("");
	});

	it("renders the ref as plain text so it can be copied", () => {
		render({ baseRef: "rkc-custom" });

		expect(container.textContent).toBe("rkc-custom");
		expect(container.querySelector("button")).toBeNull();
	});

	it("trims a stray ref", () => {
		render({ baseRef: "  main  " });

		expect(container.textContent).toBe("main");
	});

	it("puts the prefix in front of the ref", () => {
		render({ baseRef: "rkc-custom", prefix: "on" });

		expect(container.textContent).toContain("on");
		expect(container.textContent).toContain("rkc-custom");
		expect(container.textContent?.indexOf("on")).toBeLessThan(
			container.textContent?.indexOf("rkc-custom") ?? Number.POSITIVE_INFINITY,
		);
	});

	it("explains what the ref means on hover without needing a Radix tooltip", () => {
		render({ baseRef: "main" });

		expect(container.querySelector("[title]")?.getAttribute("title")).toContain("created from");
	});

	it("shows the branch glyph by default and drops it where the row already has one", () => {
		render({ baseRef: "main" });
		expect(container.querySelector("svg")).toBeInstanceOf(SVGElement);

		render({ baseRef: "main", showIcon: false });
		expect(container.querySelector("svg")).toBeNull();
	});
});
