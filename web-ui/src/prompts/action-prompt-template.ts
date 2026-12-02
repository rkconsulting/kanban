// Shared template plumbing for the agent action prompts (commit, PR, project memory,
// .clinerules). Settings edits the overridable templates; these helpers pick the
// effective text and substitute the documented `{{token}}` variables.

export interface PromptTemplateVariable {
	key: string;
	token: string;
	description: string;
}

interface ResolveActionPromptTemplateInput {
	customTemplate?: string | null;
	defaultTemplate?: string | null;
	fallbackTemplate: string;
}

/**
 * Effective template: user override -> runtime-provided default -> built-in fallback.
 * Blank overrides are ignored so clearing the editor restores the default.
 */
export function resolveActionPromptTemplate({
	customTemplate,
	defaultTemplate,
	fallbackTemplate,
}: ResolveActionPromptTemplateInput): string {
	const custom = customTemplate?.trim();
	if (custom) {
		return custom;
	}
	const runtimeDefault = defaultTemplate?.trim();
	if (runtimeDefault) {
		return runtimeDefault;
	}
	return fallbackTemplate;
}

export function interpolateActionPromptTemplate(template: string, values: Record<string, string>): string {
	let result = template;
	for (const [key, value] of Object.entries(values)) {
		result = result.replaceAll(`{{${key}}}`, value);
	}
	return result;
}
