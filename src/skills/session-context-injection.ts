// The one seam that builds a session's non-transcript context: memory, then the skill index.
//
// Both session paths (the native Cline session's system prompt and the PTY adapters) call this,
// so an agent can never receive one layer without the other. The skill index matters because the
// runtime's own catalog is names-only and a PTY agent has no skills tool at all: a list with the
// descriptions and the `SKILL.md` paths lets any agent load the right skill, by tool or by file.
import { listWorkspaceSkills } from "../cline-sdk/cline-skills";
import { resolveSessionMemoryInjection } from "../memory/session-memory-injection";
import type { SkillRecord } from "./skill-types";

/** Upper bounds for the index. It rides in every session's system prompt, so it is budgeted. */
const MAX_INDEX_SKILLS = 40;
const MAX_INDEX_BYTES = 6_000;

const INDEX_HEADING = "# Skills available in this workspace";
const INDEX_INTRO =
	"Reusable instruction sets. Load one before doing the work it covers — with the `skills` tool, or by reading its `SKILL.md` path.";
const SCOPE_LABELS = [
	["project", "Project"],
	["global", "Global"],
	["other", "Other"],
] as const;

function describeEntry(skill: SkillRecord): string {
	const description = skill.description.replace(/\s+/gu, " ").trim();
	const label = description ? `**${skill.name}** — ${description}` : `**${skill.name}**`;
	return `- ${label} (\`${skill.path}\`)`;
}

/**
 * The index block, or `null` when there is nothing to say. Disabled skills are omitted
 * entirely: listing a skill the runtime refuses to load only wastes a turn.
 */
export function renderSkillsIndexBlock(skills: readonly SkillRecord[]): string | null {
	const visible = skills.filter((skill) => !skill.disabled);
	if (visible.length === 0) {
		return null;
	}
	const lines: string[] = [INDEX_HEADING, "", INDEX_INTRO];
	let used = lines.join("\n").length;
	let included = 0;
	for (const [scope, label] of SCOPE_LABELS) {
		const group = visible.filter((skill) => skill.scope === scope);
		if (group.length === 0) {
			continue;
		}
		const entries: string[] = [];
		for (const skill of group) {
			if (included >= MAX_INDEX_SKILLS) {
				break;
			}
			const entry = describeEntry(skill);
			if (used + entry.length + 1 > MAX_INDEX_BYTES) {
				break;
			}
			entries.push(entry);
			used += entry.length + 1;
			included += 1;
		}
		if (entries.length > 0) {
			lines.push("", `## ${label}`, ...entries);
		}
	}
	const omitted = visible.length - included;
	if (omitted > 0) {
		lines.push("", `_${omitted} more skill${omitted === 1 ? "" : "s"} not listed._`);
	}
	return lines.join("\n");
}

/**
 * The skills a session can actually reach. The worktree is asked first — an agent may have
 * written a project skill there this turn — then the repository, so a skill the agent just
 * created is indexed for the session that created it.
 */
export async function resolveSessionSkillsInjection(input: {
	cwd?: string | null;
	repoPath?: string | null;
}): Promise<string | null> {
	// Best effort by construction: the index is context, never a prerequisite. A skills problem
	// (an unreadable directory, an unexpected SDK change) must not stop a session from starting.
	try {
		return await buildSessionSkillsIndex(input);
	} catch {
		return null;
	}
}

async function buildSessionSkillsIndex(input: {
	cwd?: string | null;
	repoPath?: string | null;
}): Promise<string | null> {
	const cwd = input.cwd?.trim();
	const repoPath = input.repoPath?.trim();
	const primary = cwd ? await listWorkspaceSkills(cwd) : repoPath ? await listWorkspaceSkills(repoPath) : [];
	let skills = primary;
	if (repoPath && cwd && repoPath !== cwd) {
		const fromRepo = await listWorkspaceSkills(repoPath);
		const known = new Set(primary.map((skill) => skill.id));
		skills = [...primary, ...fromRepo.filter((skill) => !known.has(skill.id))];
	}
	return renderSkillsIndexBlock(skills);
}

export interface ResolveSessionContextInjectionInput {
	/** Canonical main repo root (not the task worktree path). */
	repoPath?: string | null;
	/** The directory the agent runs in: the task worktree, or the repo for a home session. */
	cwd?: string | null;
	commandPrefix?: string;
}

/** Memory first (machine, then repo), then the skills index. */
export async function resolveSessionContextInjection(
	input: ResolveSessionContextInjectionInput,
): Promise<string | null> {
	const [memoryPrompt, skillsPrompt] = await Promise.all([
		resolveSessionMemoryInjection({ repoPath: input.repoPath, commandPrefix: input.commandPrefix }),
		resolveSessionSkillsInjection({ cwd: input.cwd ?? input.repoPath, repoPath: input.repoPath }),
	]);
	const parts = [memoryPrompt, skillsPrompt].flatMap((part) => {
		const trimmed = part?.trim();
		return trimmed ? [trimmed] : [];
	});
	return parts.length > 0 ? parts.join("\n\n") : null;
}
