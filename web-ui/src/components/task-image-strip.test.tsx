import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TaskImageStrip } from "@/components/task-image-strip";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TaskImage } from "@/types";

const STORED_REF = `${"a".repeat(64)}.png`;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

function renderStrip(images: TaskImage[]): ReactElement {
	act(() => {
		root.render(
			<TooltipProvider>
				<TaskImageStrip images={images} />
			</TooltipProvider>,
		);
	});
	return <TaskImageStrip images={images} />;
}

describe("TaskImageStrip", () => {
	it("renders a stored image from the runtime's store URL, not from the board", () => {
		renderStrip([{ id: "img-1", ref: STORED_REF, mimeType: "image/png", name: "shot.png", bytes: 120_000 }]);
		const image = container.querySelector("img");
		expect(image?.getAttribute("src")).toBe(`/api/card-images/${STORED_REF}`);
		expect(image?.getAttribute("alt")).toBe("shot.png");
	});

	it("still renders an inline image as a data URL (a draft, or a chat attachment)", () => {
		renderStrip([{ id: "img-2", data: "AAAA", mimeType: "image/png", name: "pasted.png" }]);
		expect(container.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,AAAA");
	});

	it("shows a neutral placeholder when a key resolves to nothing", () => {
		renderStrip([{ id: "img-3", ref: "not-a-key.png", mimeType: "image/png" }]);
		expect(container.querySelector("img")).toBeNull();
		expect(container.textContent).toContain("Image");
	});
});
