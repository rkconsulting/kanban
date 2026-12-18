// System-prompt block that tells a task agent where it is and how to commit and
// push work. It is appended once at session start so the rules survive every turn,
// including turns where the user never mentions git.
//
// The perimeter is stated as *data*: this worktree, plus any checkouts Kanban granted for
// this task. A fixed "one directory only" rule collides with legitimate requests to touch a
// second, related repository, and an absolute rule can only ever say no. Widening the
// perimeter is Kanban's job (from user-owned config), never the agent's, so the rule and the
// grant arrive in the same breath.
//
// The other rule that matters: the base ref is checked out somewhere else on purpose, so
// `git checkout <base ref>` inside the worktree fails. Without that warning the agent reads
// the failure as "the branch lives elsewhere" and walks out of its sandbox.
//
// The git rules are stated by *effect*, not as a verb list, because one verb in that list was
// never dangerous: a fetch moves no HEAD and no working tree, and reading `origin/<base>` is how
// an agent finds out that the work it builds on has landed. What Kanban owns is every step that
// moves a branch or sends it to a remote - integration (the land lock, the `.kanban/` memory
// merge, a resumable paused rebase) and the push. So the fetch is granted, with its bounds, and
// the integration is refused with the reason.
//
// Landing is named as *inside* the perimeter for the same reason. `kanban task land` runs in
// this worktree and Kanban does the base-ref work, so an agent that reads the perimeter rule
// literally must not conclude that pushing is somebody else's errand and stop.

import { renderConflictResolutionPolicy } from "./conflict-resolution-policy";

export interface TaskWorktreeLinkedCheckoutGrant {
	/** Label the project declared for the linked repository. */
	label: string;
	/** Main checkout of the linked repository. */
	repoPath: string;
	/** Granted path inside the task worktree. */
	checkoutPath: string;
	/** Branch the checkout pushes to; empty when it could not be resolved. */
	baseRef: string;
}

/** A project this one is linked to, and whether this task was granted its checkout. */
export interface TaskWorktreeContractLinkedProject {
	label: string;
	/** Folder name of the linked project, so the agent can match it to the user's words. */
	projectName: string;
	granted: boolean;
}

/** This project's handoff policy, so the agent can tell the user what a link will do. */
export interface TaskWorktreeContractHandoffSettings {
	autoStart: boolean;
	maxTasksPerCall: number;
}

export interface TaskWorktreeContractInput {
	/** The task worktree this session runs in (the agent's cwd). */
	worktreePath: string;
	/** Canonical main repo root, i.e. where the base ref is normally checked out. */
	repoPath?: string | null;
	/** Branch this worktree was created from. */
	baseRef: string;
	/** Extra repositories the user granted this task. */
	linkedCheckouts?: TaskWorktreeLinkedCheckoutGrant[];
	/** Projects linked to this one in Kanban. Empty is a fact the agent needs too. */
	linkedProjects?: TaskWorktreeContractLinkedProject[];
	/** Absent means "use the defaults" (auto-start on, four tasks per call). */
	handoffSettings?: TaskWorktreeContractHandoffSettings;
}

const DEFAULT_CONTRACT_HANDOFF_SETTINGS: TaskWorktreeContractHandoffSettings = {
	autoStart: true,
	maxTasksPerCall: 4,
};

/**
 * What a handoff does in this project.
 *
 * The agent states this to the user when it hands over a link, so it has to be the project's own
 * setting rather than an assumption: "it will start automatically" is wrong on a project where
 * the user turned that off.
 */
function buildHandoffPolicyLine(settings: TaskWorktreeContractHandoffSettings): string {
	return settings.autoStart
		? `- This project starts handed-off tasks automatically (up to ${settings.maxTasksPerCall} per call, configurable in Kanban -> Linked projects). Say so when you give the user a link; start it with \`autoStart: false\` only when the user asked you not to.`
		: "- This project does not start handed-off tasks automatically; the user opens the link to start one. Start it with `autoStart: true` only when the user explicitly asks you to.";
}

function resolveBaseRefCheckoutHint(repoPath?: string | null): string {
	const trimmed = repoPath?.trim();
	if (trimmed) {
		return `${trimmed}`;
	}
	return "the user's main checkout (resolve it with `git worktree list --porcelain` when you need to read it, never to write)";
}

function buildLinkedCheckoutLines(linkedCheckouts: TaskWorktreeLinkedCheckoutGrant[]): string[] {
	if (linkedCheckouts.length === 0) {
		return [];
	}
	return [
		"",
		"### Linked checkouts (granted)",
		"",
		"These extra repositories belong to this task. They are the only paths outside the worktree root that you may read and write, and they are already provisioned:",
		"",
		...linkedCheckouts.map(
			(checkout) =>
				`- \`${checkout.label}\` -> ${checkout.checkoutPath} (repository ${checkout.repoPath}, base ${checkout.baseRef || "current branch"})`,
		),
		"",
		"- Treat each one as a normal checkout: read, edit, build and test there.",
		"- Do not create, move or delete checkouts yourself, and do not clone anything into them.",
		"- To land linked work, run `kanban workspace checkouts publish` — it commits and pushes every granted checkout and reports what happened. Never run git push in a linked checkout by hand, and report the pushed status only once that command reports every checkout pushed.",
	];
}

/**
 * Where a cross-project request goes.
 *
 * The project's links are stated as data for the same reason the perimeter is: an agent that
 * has to guess whether "also update bts-mcp" means a granted checkout or a handoff spends a
 * turn asking. Naming the linked projects (and the exact command to widen a task) turns that
 * into one short question when a grant is missing and no question at all when it is not.
 */
/** The rules that apply to any handoff, whichever project it targets. */
function buildHandoffLines(settings: TaskWorktreeContractHandoffSettings): string[] {
	return [
		"- For work in a project this one cannot reach in place, use the `task_handoff` tool with the full brief (without the tool: `kanban task handoff --project-path <path> --brief-file -`). It creates the follow-up, links it back here and prints one link per task — give those links to the user. Never describe a project as linked when it is not.",
		"- A handoff to a project this one is not linked to needs the user's explicit go-ahead: name the project and ask once. Never file it on your own initiative.",
		"- A hand-made clone or checkout of another repository inside this worktree is not the alternative: it dies with the worktree and its work never reaches that project's branch. That is what a handoff is for.",
		buildHandoffPolicyLine(settings),
	];
}

function buildLinkedProjectLines(
	linkedProjects: TaskWorktreeContractLinkedProject[],
	settings: TaskWorktreeContractHandoffSettings,
): string[] {
	const header = ["", "### Linked projects (Kanban)"];
	if (linkedProjects.length === 0) {
		return [
			...header,
			"",
			"This project is not linked to any other project in Kanban.",
			"",
			...buildHandoffLines(settings),
		];
	}
	return [
		...header,
		"",
		`This project is linked to: ${linkedProjects
			.map((project) => `\`${project.label}\` (${project.projectName})${project.granted ? " — granted here" : ""}`)
			.join(", ")}.`,
		"",
		"- A linked project already belongs with this one, so do not hand work to it:",
		"  - if it is granted here, work in its checkout (listed above);",
		"  - if it is not granted here, ask the user to grant it for this task — one short question — and only then run `kanban workspace checkouts grant <label> --user-approved`.",
		"- Handing off is for a project that is *not* on this list, when the work genuinely belongs in a separate task there.",
		...buildHandoffLines(settings),
		"- Never create a link or a grant on your own initiative: `kanban workspace links add <project> --user-approved` exists for when the user explicitly asks to connect two projects, and only the user removes a link (Kanban → Linked projects).",
	];
}

export function buildTaskWorktreeContract(input: TaskWorktreeContractInput): string | null {
	const worktreePath = input.worktreePath.trim();
	const baseRef = input.baseRef.trim();
	if (!worktreePath || !baseRef) {
		return null;
	}
	const linkedCheckouts = input.linkedCheckouts ?? [];
	const linkedProjects = input.linkedProjects ?? [];
	const handoffSettings = input.handoffSettings ?? DEFAULT_CONTRACT_HANDOFF_SETTINGS;

	return [
		"## Kanban task worktree",
		"",
		`You are running inside a Kanban task worktree: ${worktreePath}`,
		`This checkout is a git worktree on a DETACHED HEAD created from ${baseRef}.`,
		"",
		`- Work only inside this worktree${linkedCheckouts.length > 0 ? " and the granted linked checkouts listed below" : ""}. Do not read or write files outside it, and never run git commands in another checkout. The only other exceptions are paths Kanban names explicitly, such as the project memory file.`,
		`- Never run git checkout, git switch, git reset, git stash or git clean in this worktree: moving this checkout's HEAD rewinds its files and destroys in-progress work.`,
		`- ${baseRef} is checked out by the user at ${resolveBaseRefCheckoutHint(input.repoPath)}. Running \`git checkout ${baseRef}\` here therefore fails by design. Never work around that by changing directory or by moving the task elsewhere.`,
		`- You may refresh and read origin from this worktree: \`git fetch origin ${baseRef}\` (no \`--prune\`, no \`--all\`) moves no HEAD and touches no working tree, and then \`git log --oneline HEAD..origin/${baseRef}\`, \`git diff HEAD...origin/${baseRef}\` and \`git show origin/${baseRef}:<path>\` show what landed. When the user points you at work another task already landed, read it and adapt your own files: reading cannot conflict, and the land integrates ${baseRef} into this worktree anyway, so rebasing early would only move the same conflict to an earlier turn.`,
		"- Every other directory under ~/.cline/worktrees/ belongs to another task. Never read, write or run git in one of them.",
		"- Do not clone other repositories into this worktree (no `tmp/` copies): Kanban cannot see them, they are deleted with the worktree, and their work never reaches the branch.",
		"- To create a **new** project (a folder Kanban will own), run `kanban project create <name>` only when the user asks for it. It creates the folder under the configured new-projects location, initializes git with an initial commit, and registers it in Kanban; then file the work into it with the handoff above, using the path it prints. Never run mkdir or git init for a new project by hand, and never create one inside an existing repository. A submodule is created from inside the project that owns it, not as a new Kanban project.",
		"- A handoff is not a summary. `kanban task handoff` refuses a brief that does not fill in Goal, Decisions already made, Scope here, Out of scope, Contract and Acceptance, because the next agent starts without this conversation and would otherwise re-derive it and ask the user the same questions. State the interface both sides code against.",
		"- File the follow-up as soon as you know it exists, not at the end of the turn: this task cannot be finished before that one lands.",
		"- If the user says this task has to wait for another card, that is a board dependency, not a git problem: `kanban task link --task-id <the waiting card> --linked-task-id <the card it waits for>`. Never add, reorder or remove dependencies on your own initiative: it changes what the user can start.",
		`- Land with the \`task_land\` tool: pass \`message\` (the commit subject) and the four human-facing sections \`headline\`, \`subtitle\`, \`whatChanged\`, \`nextSteps\` and \`acceptance\`. It commits anything uncommitted (running the repository's own hooks), integrates ${baseRef} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the local checkout of ${baseRef}. Do not run git commit or the underlying git steps by hand, and do not run \`kanban task land\` in a shell: the shell kills commands at 30 seconds while those checks can take minutes, and the tool has no such limit.`,
		`- If \`task_land\` reports \`conflicted\`, the rebase is PAUSED in this worktree: nothing was lost and nothing was pushed. That is the normal case when another task landed first. Resolve every file it listed in \`conflictFiles\` here, \`git add\` each one, and call \`task_land\` again. It resumes the integration and pushes.`,
		`- Resolve conflicts like this:\n${renderConflictResolutionPolicy("  ")}`,
		`- Never run git rebase --abort and never rebuild the task branch. If \`task_land\` reports \`failed\`, read its \`stage\` and \`error\` fields (and its \`outputTail\`): they name the step that stopped. Fix the cause and call it again once; otherwise report the exact error and stop. Never run git rebase, git merge or git push yourself to get past it.`,
		`- When the user asks for the work to arrive on a feature branch instead of ${baseRef}, pass \`branch: "<branch-name>"\` to \`task_land\` (or \`kanban task land --branch <branch-name>\` from a shell). That pushes the commit to the new branch and leaves ${baseRef} and the local checkout untouched.`,
		`- Never run git push, git merge, git rebase, git pull, git checkout, git switch, git reset, git stash or git clean by hand, here or in any other checkout. Kanban owns every step that moves a branch or sends it to a remote: it holds the lock, merges Kanban's own .kanban/ conflicts itself, and can resume or unwind a paused rebase. ${baseRef} is the user's checkout, and only Kanban may move it. Doing it by hand causes conflicts and can lose work.`,
		`- A successful \`task_land\` ends your turn by itself: the sections you passed are the report the user reads, and the card moves to Review for a human. Do not plan to write a summary afterwards, and do not call \`task_land\` again just to report — a landing that FAILS is the case where you get the turn back.`,
		"- If you have no `task_land` tool (a CLI agent outside Cline), land with `kanban task land --message '<subject>'`. Your shell commands are cut off after 30 seconds, but `kanban task land` is only their client: the land runs inside Kanban, so a `Command timed out after 30000ms` line is not a land failure and does not mean the work was not pushed. Never mark the task blocked because of it - run `kanban task land --status` for what actually happened, and report from that.",
		...buildLinkedCheckoutLines(linkedCheckouts),
		...buildLinkedProjectLines(linkedProjects, handoffSettings),
		"- If a step seems to require touching a directory outside this perimeter, do not reach into it: work through a granted checkout, or hand the work off. Widening the perimeter is the user's decision, made once, in Kanban.",
	].join("\n");
}
