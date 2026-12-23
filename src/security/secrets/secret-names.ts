// The closed vocabulary of Kanban's own credentials.
//
// Call sites name a secret; `secrets.json` decides where it is redeemed. That indirection is the
// whole point: moving a key from a settings file into Bitwarden Secrets Manager is one row in the
// bindings table, not a change in every module that needs the value.
//
// A name is dot-separated and lowerCamel in its last segment (`openrouter.apiKey`). MCP server
// credentials use `mcp.<server>.<variable>`, which is why the type is open while the registry is
// closed: known names get a label and a UI row, dynamic ones resolve without one.

import type { RuntimeSecretProviderId } from "../../core/api-contract";

export interface SecretDefinition {
	name: string;
	label: string;
	description: string;
	/** Consulted when no binding is set, so an existing shell setup keeps working. */
	envVar: string | null;
	/** Preselected when the user creates a binding for this secret. */
	preferredProvider: RuntimeSecretProviderId;
}

export const OPENROUTER_API_KEY_SECRET = "openrouter.apiKey";
export const TYPESAFE_API_KEY_SECRET = "typesafe.apiKey";
export const ZOHO_CLIENT_SECRET_SECRET = "zoho.clientSecret";

export const KNOWN_SECRETS: readonly SecretDefinition[] = [
	{
		name: OPENROUTER_API_KEY_SECRET,
		label: "OpenRouter API key",
		description:
			"Used by the auto-continue judge (Decisions API) when OpenRouter is the selected provider. Shared with the main provider connection when that connection is OpenRouter.",
		envVar: "OPENROUTER_API_KEY",
		preferredProvider: "bitwarden",
	},
	{
		name: TYPESAFE_API_KEY_SECRET,
		label: "TypeSafe API key",
		description: "Used by the auto-continue judge when TypeSafe is the selected provider.",
		envVar: "TYPESAFE_API_KEY",
		preferredProvider: "bitwarden",
	},
	{
		name: ZOHO_CLIENT_SECRET_SECRET,
		label: "Zoho Sprints client secret",
		description: "OAuth client secret for the Zoho Sprints time-publishing integration.",
		envVar: "KANBAN_ZOHO_CLIENT_SECRET",
		preferredProvider: "bitwarden",
	},
];

const SECRETS_BY_NAME = new Map(KNOWN_SECRETS.map((definition) => [definition.name, definition]));

export function findSecretDefinition(name: string): SecretDefinition | null {
	return SECRETS_BY_NAME.get(name) ?? null;
}

/**
 * `openrouter.apiKey` → `OPENROUTER_API_KEY`. Used for the environment fallback and as the default
 * variable name when a task is granted the secret.
 */
export function deriveEnvVarName(name: string): string {
	const withBoundaries = name
		.replace(/([a-z0-9])([A-Z])/gu, "$1_$2")
		.replace(/[^A-Za-z0-9]+/gu, "_")
		.replace(/^_+|_+$/gu, "");
	return withBoundaries.toUpperCase();
}
