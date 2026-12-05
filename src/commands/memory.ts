// `kanban memory ...` owns two layers: repo-local project memory
// (`<repo>/.kanban/memory.md`) and machine-wide global memory
// (`~/.cline/kanban/global-memory.md`). File operations on both work without a
// running runtime; only the LLM-backed project jobs need one.
import type { Command } from "commander";
import { registerArchiveCommands } from "./memory-archive";
import { registerGlobalMemoryCommands } from "./memory-global";
import { registerProjectMemoryCommands } from "./memory-project";

export function registerMemoryCommand(program: Command): void {
	const memory = program
		.command("memory")
		.description("Manage project memory (.kanban/memory.md) and machine-wide global memory.");
	registerProjectMemoryCommands(memory);
	registerGlobalMemoryCommands(memory);
	registerArchiveCommands(memory);
}
