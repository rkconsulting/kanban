// Runtime-facing handlers for skills.
//
// A skill is a file the agent runtime discovers, so this layer stays thin: it turns a
// workspace scope into the repository path the store needs, and maps the store's records onto
// the wire contract. Every response carries the refreshed list, because the picker and the
// manager dialog render from the same projection — a save that renames a skill has to show the
// new name immediately, not after a reload.
import {
	findWorkspaceSkill,
	listWorkspaceSkills,
	removeWorkspaceSkill,
	writeWorkspaceSkill,
} from "../cline-sdk/cline-skills";
import type {
	RuntimeSkill,
	RuntimeSkillRemoveResponse,
	RuntimeSkillResponse,
	RuntimeSkillSaveRequest,
	RuntimeSkillSaveResponse,
	RuntimeSkillSummary,
	RuntimeSkillsResponse,
} from "../core/api-contract";
import type { SkillRecord } from "../skills/skill-types";
import type { RuntimeTrpcContext, RuntimeTrpcWorkspaceScope } from "./app-router";

function toSummary(skill: SkillRecord): RuntimeSkillSummary {
	return {
		id: skill.id,
		name: skill.name,
		slug: skill.slug,
		description: skill.description,
		scope: skill.scope,
		path: skill.path,
		directory: skill.directory,
		editable: skill.editable,
		disabled: skill.disabled,
		updatedAt: skill.updatedAt,
	};
}

function toSkill(skill: SkillRecord): RuntimeSkill {
	return { ...toSummary(skill), instructions: skill.instructions };
}

async function listResponse(workspacePath: string): Promise<RuntimeSkillsResponse> {
	const skills = await listWorkspaceSkills(workspacePath);
	return { skills: skills.map(toSummary) };
}

export function createSkillApi(): RuntimeTrpcContext["skillApi"] {
	return {
		listSkills: async (scope: RuntimeTrpcWorkspaceScope) => await listResponse(scope.workspacePath),
		getSkill: async (scope: RuntimeTrpcWorkspaceScope, slug: string): Promise<RuntimeSkillResponse> => {
			const skill = await findWorkspaceSkill(scope.workspacePath, { slug });
			return { skill: skill ? toSkill(skill) : null };
		},
		saveSkill: async (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeSkillSaveRequest,
		): Promise<RuntimeSkillSaveResponse> => {
			const result = await writeWorkspaceSkill({
				repoPath: scope.workspacePath,
				scope: input.scope,
				name: input.name,
				description: input.description,
				instructions: input.instructions,
				...(input.previousSlug ? { previousSlug: input.previousSlug } : {}),
				...(input.overwrite ? { overwrite: true } : {}),
			});
			const skills = (await listResponse(scope.workspacePath)).skills;
			return result.ok ? { ok: true, status: result.status, skills } : { ok: false, error: result.error, skills };
		},
		removeSkill: async (scope: RuntimeTrpcWorkspaceScope, slug: string): Promise<RuntimeSkillRemoveResponse> => {
			const result = await removeWorkspaceSkill({ repoPath: scope.workspacePath, slug });
			const skills = (await listResponse(scope.workspacePath)).skills;
			return {
				ok: result.removed,
				removed: result.removed,
				path: result.path,
				...(result.error ? { error: result.error } : {}),
				skills,
			};
		},
	};
}
