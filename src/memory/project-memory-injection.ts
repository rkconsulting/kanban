// Builds the `# Project Memory` block injected into agent sessions. Reads the
// repo-local memory fresh at session start so every worktree sees current notes.
import { renderProjectMemoryInjectionBlock } from "./project-memory-prompt";
import { loadProjectMemoryContent, resolveEffectiveProjectMemorySettings } from "./project-memory-store";

export interface ResolveProjectMemoryInjectionInput {
	/** Canonical main repo root (not the task worktree path). */
	repoPath: string | null | undefined;
	commandPrefix?: string;
}

export async function resolveProjectMemoryInjection(input: ResolveProjectMemoryInjectionInput): Promise<string | null> {
	const repoPath = input.repoPath?.trim();
	if (!repoPath) {
		return null;
	}
	try {
		const [settings, content] = await Promise.all([
			resolveEffectiveProjectMemorySettings(repoPath),
			loadProjectMemoryContent(repoPath),
		]);
		if (!settings.enabled || !content.trim()) {
			return null;
		}
		return renderProjectMemoryInjectionBlock({
			content,
			commandPrefix: input.commandPrefix,
			maxBytes: settings.maxBytes,
		});
	} catch {
		// Memory is best-effort; never block a session launch.
		return null;
	}
}
