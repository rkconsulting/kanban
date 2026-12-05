// Where a project's Kanban settings file lives (`<repo>/.cline/kanban/config.json`).
//
// Kept apart from the readers so `runtime-config` (shortcuts, worktree setup command) and
// `project-worktree-config` (provisioning reads without loading the full runtime config) can
// share one definition without importing each other.
import { join, resolve } from "node:path";

const PROJECT_CONFIG_PARENT_DIR = ".cline";
const PROJECT_CONFIG_DIR = "kanban";
const PROJECT_CONFIG_FILENAME = "config.json";

export function getRuntimeProjectConfigPath(cwd: string): string {
	return join(resolve(cwd), PROJECT_CONFIG_PARENT_DIR, PROJECT_CONFIG_DIR, PROJECT_CONFIG_FILENAME);
}
