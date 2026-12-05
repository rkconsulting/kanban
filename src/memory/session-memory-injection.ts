// The single seam that builds a session's memory block.
//
// Both session paths (the native Cline session's system prompt and the PTY
// adapters) call this, so an agent can never receive half of the memory: global
// knowledge first (broader, machine-scoped), then the repository's own memory
// (narrower, more specific and therefore last).
import { resolveGlobalMemoryInjection } from "./global-memory-injection";
import { resolveProjectMemoryInjection } from "./project-memory-injection";

export interface ResolveSessionMemoryInjectionInput {
	/** Canonical main repo root (not the task worktree path). */
	repoPath?: string | null;
	commandPrefix?: string;
}

export async function resolveSessionMemoryInjection(input: ResolveSessionMemoryInjectionInput): Promise<string | null> {
	const [globalBlock, projectBlock] = await Promise.all([
		resolveGlobalMemoryInjection({ repoPath: input.repoPath, commandPrefix: input.commandPrefix }),
		resolveProjectMemoryInjection({ repoPath: input.repoPath, commandPrefix: input.commandPrefix }),
	]);
	const parts = [globalBlock, projectBlock].flatMap((block) => {
		const trimmed = block?.trim();
		return trimmed ? [trimmed] : [];
	});
	return parts.length > 0 ? parts.join("\n\n") : null;
}
