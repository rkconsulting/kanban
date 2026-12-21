import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectNavigationPanel } from "@/components/project-navigation-panel";
import { useProjectNavigationLayout } from "@/resize/use-project-navigation-layout";
import type { RuntimeClineProviderSettings, RuntimeProjectSummary } from "@/runtime/types";
import { LocalStorageKey } from "@/storage/local-storage-store";

vi.mock("@/resize/layout-customizations", () => ({
	useLayoutResetEffect: () => {},
}));

/** Wrapper that owns the sidebar layout state via the hook and passes it as props. */
function PanelWithLayout(
	props: Omit<
		ComponentProps<typeof ProjectNavigationPanel>,
		"sidebarWidth" | "setExpandedSidebarWidth" | "isCollapsed" | "setSidebarCollapsed"
	>,
): React.ReactElement {
	const layout = useProjectNavigationLayout();
	return <ProjectNavigationPanel {...props} {...layout} />;
}

const SIDEBAR_MIN_EXPANDED_WIDTH = 200;
const SIDEBAR_MAX_EXPANDED_WIDTH = 600;
const BOARD_SURFACE_HORIZONTAL_CHROME_PX = 40;

const PROJECTS: RuntimeProjectSummary[] = [
	{
		id: "project-1",
		name: "Kanban",
		path: "/tmp/kanban",
		taskCounts: {
			backlog: 0,
			in_progress: 0,
			review: 0,
			trash: 0,
		},
		runningTaskCount: 0,
	},
];

function makeProject(id: string, name: string, path: string): RuntimeProjectSummary {
	return {
		id,
		name,
		path,
		taskCounts: {
			backlog: 0,
			in_progress: 0,
			review: 0,
			trash: 0,
		},
		runningTaskCount: 0,
	};
}

const CLINE_OAUTH_SETTINGS: RuntimeClineProviderSettings = {
	providerId: null,
	modelId: "cline-sonnet",
	baseUrl: null,
	reasoningEffort: null,
	apiKeyConfigured: false,
	oauthProvider: "cline",
	oauthAccessTokenConfigured: true,
	oauthRefreshTokenConfigured: true,
	oauthAccountId: "acc-1",
	oauthExpiresAt: 1_800_000_000_000,
};

function getSidebar(container: HTMLElement): HTMLElement {
	const sidebar = container.querySelector("aside");
	if (!sidebar) {
		throw new Error("Sidebar was not rendered");
	}
	return sidebar;
}

function getResizeHandle(container: HTMLElement): HTMLElement {
	const handle = container.querySelector('[aria-label="Resize sidebar"]');
	if (!handle) {
		throw new Error("Resize handle was not rendered");
	}
	return handle as HTMLElement;
}

function getButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
	const button = Array.from(container.querySelectorAll("button")).find((candidate) => candidate.textContent === text);
	if (!(button instanceof HTMLButtonElement)) {
		throw new Error(`Button with text "${text}" was not rendered`);
	}
	return button;
}

function getRenderedProjectNames(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll('[role="button"][tabindex="0"]')).map(
		(row) => row.querySelector(".font-medium")?.textContent?.trim() ?? "",
	);
}

describe("ProjectNavigationPanel width persistence", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let previousAppVersion: unknown;
	let previousInnerWidth: number;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		previousAppVersion = (globalThis as typeof globalThis & { __APP_VERSION__?: unknown }).__APP_VERSION__;
		(globalThis as typeof globalThis & { __APP_VERSION__?: string }).__APP_VERSION__ = "test";
		previousInnerWidth = window.innerWidth;
		Object.defineProperty(window, "innerWidth", {
			value: 1600,
			configurable: true,
			writable: true,
		});
		localStorage.clear();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		localStorage.clear();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
		if (typeof previousAppVersion === "undefined") {
			delete (globalThis as typeof globalThis & { __APP_VERSION__?: unknown }).__APP_VERSION__;
		} else {
			(globalThis as typeof globalThis & { __APP_VERSION__?: unknown }).__APP_VERSION__ = previousAppVersion;
		}
		Object.defineProperty(window, "innerWidth", {
			value: previousInnerWidth,
			configurable: true,
			writable: true,
		});
	});

	function renderPanel(overrides: Partial<ComponentProps<typeof PanelWithLayout>> = {}): void {
		act(() => {
			root.render(
				<PanelWithLayout
					projects={PROJECTS}
					currentProjectId="project-1"
					removingProjectId={null}
					activeSection="projects"
					onActiveSectionChange={() => {}}
					canShowAgentSection
					selectedAgentId={null}
					clineProviderSettings={null}
					featurebaseFeedbackState={undefined}
					onSelectProject={() => {}}
					onRemoveProject={async () => true}
					onAddProject={() => {}}
					{...overrides}
				/>,
			);
		});
	}

	function getExpectedDefaultWidthPx(viewportWidth: number): number {
		const proportionalWidth = Math.round((viewportWidth - BOARD_SURFACE_HORIZONTAL_CHROME_PX) / 5);
		return Math.max(SIDEBAR_MIN_EXPANDED_WIDTH, Math.min(SIDEBAR_MAX_EXPANDED_WIDTH, proportionalWidth));
	}

	function clampExpandedWidth(width: number): number {
		return Math.max(SIDEBAR_MIN_EXPANDED_WIDTH, Math.min(SIDEBAR_MAX_EXPANDED_WIDTH, width));
	}

	it("uses a proportional one-fifth default width when no value is persisted", () => {
		renderPanel();
		const sidebar = getSidebar(container);
		expect(sidebar.style.width).toBe(`${getExpectedDefaultWidthPx(window.innerWidth)}px`);
	});

	it("persists resized width and restores it on remount", () => {
		renderPanel();
		const initialWidth = getExpectedDefaultWidthPx(window.innerWidth);
		const expectedResizedWidth = clampExpandedWidth(initialWidth + 160);
		const resizeHandle = getResizeHandle(container);
		act(() => {
			resizeHandle.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientX: 300 }));
		});
		act(() => {
			window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 460 }));
		});
		act(() => {
			window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
		});

		expect(localStorage.getItem(LocalStorageKey.ProjectNavigationPanelWidth)).toBe(String(expectedResizedWidth));

		act(() => {
			root.unmount();
		});
		root = createRoot(container);

		renderPanel();
		const sidebar = getSidebar(container);
		expect(sidebar.style.width).toBe(`${expectedResizedWidth}px`);
	});

	it("renders beta hint card with report issue in the projects view", () => {
		renderPanel();
		expect(container.textContent).toContain("Kanban is in beta. Help us improve by sharing your experience.");
		expect(container.textContent).toContain("Report issue");
	});

	it("shows send feedback instead of report issue when Cline OAuth is available", () => {
		renderPanel({
			selectedAgentId: "cline",
			clineProviderSettings: CLINE_OAUTH_SETTINGS,
			featurebaseFeedbackState: {
				authState: "ready",
				widgetOpenCount: 0,
				openFeedbackWidget: vi.fn(async () => {}),
			},
		});
		expect(container.textContent).toContain("Kanban is in beta. Help us improve by sharing your experience.");
		expect(container.textContent).toContain("Send feedback");
		expect(container.textContent).not.toContain("Report issue");
	});

	it("renders the RKC build suffix next to the version", () => {
		renderPanel();
		expect(container.textContent).toContain("RKC");
	});

	it("shows how many tasks are running in the sidebar header", () => {
		renderPanel({ runningTaskCount: 2 });

		const indicator = container.querySelector('[data-testid="running-task-indicator"]');
		expect(indicator).not.toBeNull();
		expect(indicator?.textContent).toBe("2");
		expect(indicator?.getAttribute("title")).toBe("2 tasks are running");
		// It shares the Cline-logo header row, so it is visible above the project list.
		expect(indicator?.parentElement?.parentElement?.textContent).toContain("Cline");
	});

	it("hides the running readout once every task is waiting for the user", () => {
		renderPanel({ runningTaskCount: 0 });
		expect(container.querySelector('[data-testid="running-task-indicator"]')).toBeNull();
	});

	it("keeps the running readout visible in the collapsed rail", () => {
		localStorage.setItem(LocalStorageKey.ProjectNavigationPanelCollapsed, "true");
		renderPanel({ runningTaskCount: 3 });

		const aside = getSidebar(container);
		// No header in the rail, so the readout moves to its foot and stacks vertically.
		expect(aside.querySelector('[data-testid="running-task-indicator"]')?.textContent).toBe("3");
		expect(aside.textContent).not.toContain("Cline");
	});

	it("shows a running spinner immediately left of the In Progress count on the project row", () => {
		renderPanel({
			projects: [
				{
					...makeProject("project-1", "Kanban", "/tmp/kanban"),
					taskCounts: { backlog: 2, in_progress: 3, review: 1, trash: 5 },
					runningTaskCount: 2,
				},
			],
		});

		const row = container.querySelector('[role="button"][tabindex="0"]');
		const indicator = row?.querySelector('[data-testid="project-running-task-indicator"]');
		expect(indicator).not.toBeNull();
		expect(indicator?.getAttribute("title")).toBe("2 tasks are running");
		// The spinner does not repeat the count: the column pills already carry theirs.
		expect(indicator?.textContent).toBe("");
		// It is the project row's readout, not the header's.
		expect(container.querySelector('[data-testid="running-task-indicator"]')).toBeNull();

		const inProgressPill = Array.from(row?.querySelectorAll(".rounded-full") ?? []).find((pill) =>
			pill.textContent?.startsWith("IP"),
		);
		expect(inProgressPill).toBeTruthy();
		expect(indicator?.nextElementSibling).toBe(inProgressPill);
		expect(indicator?.previousElementSibling?.textContent?.startsWith("B")).toBe(true);
	});

	it("renders the count line for a running project that has no column badges yet", () => {
		renderPanel({
			projects: [{ ...makeProject("project-1", "Kanban", "/tmp/kanban"), runningTaskCount: 1 }],
		});

		const row = container.querySelector('[role="button"][tabindex="0"]');
		expect(row?.querySelector('[data-testid="project-running-task-indicator"]')).not.toBeNull();
		expect(row?.querySelectorAll(".rounded-full")).toHaveLength(0);
	});

	it("renders no project spinner for a project with no turn in flight", () => {
		renderPanel({
			projects: [
				{
					...makeProject("project-1", "Kanban", "/tmp/kanban"),
					taskCounts: { backlog: 1, in_progress: 0, review: 0, trash: 0 },
					runningTaskCount: 0,
				},
			],
		});

		const row = container.querySelector('[role="button"][tabindex="0"]');
		expect(row?.querySelector('[data-testid="project-running-task-indicator"]')).toBeNull();
	});

	it("dismisses the beta notice and persists the dismissal", () => {
		renderPanel();
		expect(container.textContent).toContain("Kanban is in beta.");

		const dismissButton = container.querySelector('[aria-label="Dismiss beta notice"]') as HTMLButtonElement;
		expect(dismissButton).not.toBeNull();
		act(() => {
			dismissButton.click();
		});

		expect(container.textContent).not.toContain("Kanban is in beta.");
		expect(localStorage.getItem(LocalStorageKey.BetaNoticeDismissed)).toBe("true");
	});

	it("dismisses the keyboard shortcuts card and persists the dismissal", () => {
		renderPanel();

		const dismissButton = container.querySelector('[aria-label="Dismiss keyboard shortcuts"]') as HTMLButtonElement;
		expect(dismissButton).not.toBeNull();
		act(() => {
			dismissButton.click();
		});

		expect(container.querySelector('[aria-label="Dismiss keyboard shortcuts"]')).toBeNull();
		expect(localStorage.getItem(LocalStorageKey.ShortcutsCardDismissed)).toBe("true");
	});

	it("renders the add project action above the project list", () => {
		renderPanel();

		const addProjectButton = getButtonByText(container, "Add Project");
		const projectRow = container.querySelector('[role="button"][tabindex="0"]');
		expect(projectRow).not.toBeNull();
		expect(
			addProjectButton.compareDocumentPosition(projectRow as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		// It lives above the scrollable list instead of being its last row.
		expect(addProjectButton.closest(".overflow-y-auto")).toBeNull();
	});

	it("orders projects alphabetically by name rather than by path", () => {
		renderPanel({
			// Path order would put `zulu` first because its parent directory sorts earlier.
			projects: [
				makeProject("zulu", "zulu", "/aa-workspace/zulu"),
				makeProject("alpha", "alpha", "/zz-workspace/alpha"),
			],
		});

		expect(getRenderedProjectNames(container)).toEqual(["alpha", "zulu"]);
	});

	it("restores the dismissed beta notice and shortcuts cards from the sidebar bottom", () => {
		renderPanel();
		expect(container.querySelector('[aria-label="Show hidden sidebar cards"]')).toBeNull();

		const betaDismissButton = container.querySelector('[aria-label="Dismiss beta notice"]') as HTMLButtonElement;
		act(() => {
			betaDismissButton.click();
		});
		const shortcutsDismissButton = container.querySelector(
			'[aria-label="Dismiss keyboard shortcuts"]',
		) as HTMLButtonElement;
		act(() => {
			shortcutsDismissButton.click();
		});

		expect(container.textContent).not.toContain("Kanban is in beta.");
		const restoreButton = container.querySelector('[aria-label="Show hidden sidebar cards"]') as HTMLButtonElement;
		expect(restoreButton).not.toBeNull();
		expect(restoreButton.textContent).toContain("Show beta notice & shortcuts");

		act(() => {
			restoreButton.click();
		});

		expect(container.textContent).toContain("Kanban is in beta.");
		expect(container.querySelector('[aria-label="Dismiss keyboard shortcuts"]')).not.toBeNull();
		expect(localStorage.getItem(LocalStorageKey.BetaNoticeDismissed)).toBeNull();
		expect(localStorage.getItem(LocalStorageKey.ShortcutsCardDismissed)).toBeNull();
		expect(container.querySelector('[aria-label="Show hidden sidebar cards"]')).toBeNull();
	});

	it("persists terminal tips dismissal", () => {
		renderPanel({
			activeSection: "agent",
			selectedAgentId: "droid",
		});
		expect(container.textContent).toContain("Tips");
		expect(localStorage.getItem(LocalStorageKey.AgentTipsDismissed)).toBeNull();

		const hideButton = container.querySelector('[aria-label="Dismiss tips"]') as HTMLButtonElement;
		act(() => {
			hideButton.click();
		});

		expect(container.textContent).toContain("Show tips");
		expect(localStorage.getItem(LocalStorageKey.AgentTipsDismissed)).toBe("true");

		const showTipsButton = getButtonByText(container, "Show tips");
		act(() => {
			showTipsButton.click();
		});

		expect(container.textContent).toContain("Tips");
		expect(localStorage.getItem(LocalStorageKey.AgentTipsDismissed)).toBeNull();
	});
});
