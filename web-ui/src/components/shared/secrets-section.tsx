// Settings → Secrets: where each credential Kanban needs is redeemed.
//
// The panel can only ever show *bindings*: which store holds a value, whether that store is usable,
// and whether a test redemption succeeded. There is no field anywhere in this file that could render
// a secret, and that is deliberate — the same rule the provider settings follow with
// `apiKeyConfigured`, applied to the whole layer.
//
// Two behaviours worth knowing:
//   - Save writes the whole draft at once, because a binding is meaningless without its provider.
//   - Test is disabled while the draft is dirty: it redeems the *saved* binding, and a button that
//     silently tests yesterday's configuration is worse than one that says "save first".
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useSecrets } from "@/hooks/use-secrets";
import type {
	RuntimeSecretDefinition,
	RuntimeSecretProviderId,
	RuntimeSecretsSettings,
	RuntimeSecretTestResponse,
} from "@/runtime/types";

interface BindingDraft {
	provider: RuntimeSecretProviderId;
	ref: string;
}

type BindingDrafts = Record<string, BindingDraft>;

const INPUT_CLASS =
	"min-w-0 rounded-md border border-border bg-surface-2 px-2 py-1.5 text-[12px] text-text-primary font-mono focus:border-border-focus focus:outline-none";

function seedDrafts(settings: RuntimeSecretsSettings): BindingDrafts {
	const drafts: BindingDrafts = {};
	for (const secret of settings.secrets) {
		drafts[secret.name] = {
			provider: secret.binding?.provider ?? settings.defaultProvider,
			ref: secret.binding?.ref ?? "",
		};
	}
	return drafts;
}

function describeTestResult(result: RuntimeSecretTestResponse | undefined): {
	tone: "neutral" | "warning" | "error";
	text: string;
} {
	if (!result) {
		return { tone: "neutral", text: "Untested" };
	}
	if (result.ok) {
		return { tone: "neutral", text: `Resolved in ${result.latencyMs ?? 0} ms` };
	}
	const reason = result.reason ? result.reason.replaceAll("_", " ") : "failed";
	const tone = result.reason === "denied" || result.reason === "invalid_response" ? "error" : "warning";
	return { tone, text: reason };
}

function SecretRow({
	secret,
	draft,
	providers,
	options,
	isDirty,
	isSaving,
	result,
	onChange,
	onTest,
}: {
	secret: RuntimeSecretDefinition;
	draft: BindingDraft;
	providers: RuntimeSecretsSettings["providers"];
	/** Names the provider can enumerate, so the reference does not have to be pasted from memory. */
	options: ReadonlyArray<{ key: string; ref: string }>;
	isDirty: boolean;
	isSaving: boolean;
	result: RuntimeSecretTestResponse | undefined;
	onChange: (patch: Partial<BindingDraft>) => void;
	onTest: () => void;
}): React.ReactElement {
	const bound = draft.ref.trim().length > 0;
	const providerLabel = providers.find((provider) => provider.id === draft.provider)?.label ?? draft.provider;
	const status = bound
		? { tone: "neutral" as const, text: `Bound: ${providerLabel}` }
		: secret.source === "env"
			? { tone: "neutral" as const, text: "From environment" }
			: { tone: "warning" as const, text: "Not configured" };
	const testDisplay = describeTestResult(result);

	return (
		<div className="grid gap-2 rounded-md border border-border bg-surface-1 p-3">
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0">
					<p className="m-0 text-[13px] font-medium text-text-primary">{secret.label}</p>
					<p className="m-0 mt-1 text-[12px] text-text-secondary">{secret.description}</p>
					<p className="m-0 mt-1 text-[11px] text-text-tertiary">
						Fallback variable: <span className="font-mono">{secret.envVar ?? "—"}</span>
					</p>
				</div>
				<div className="flex shrink-0 flex-col items-end gap-1">
					<Pill tone={status.tone}>{status.text}</Pill>
					<Pill tone={testDisplay.tone}>{testDisplay.text}</Pill>
				</div>
			</div>
			<div className="flex items-center gap-2">
				<select
					className={`${INPUT_CLASS} w-40 shrink-0`}
					value={draft.provider}
					disabled={isSaving}
					onChange={(event) => onChange({ provider: event.target.value as RuntimeSecretProviderId })}
				>
					{providers.map((provider) => (
						<option key={provider.id} value={provider.id}>
							{provider.label}
							{provider.available ? "" : " (unavailable)"}
						</option>
					))}
				</select>
				<input
					className={`${INPUT_CLASS} w-full`}
					value={draft.ref}
					list={`secret-options-${secret.name}`}
					placeholder="secret UUID, env var name, service:account or op://vault/item/field"
					disabled={isSaving}
					onChange={(event) => onChange({ ref: event.target.value })}
				/>
				{/* A provider that can enumerate offers its names; picking one inserts the reference. */}
				<datalist id={`secret-options-${secret.name}`}>
					{options.map((option) => (
						<option key={option.ref} value={option.ref}>
							{option.key}
						</option>
					))}
				</datalist>
				<Button size="sm" disabled={isSaving || isDirty || !bound} onClick={onTest}>
					Test
				</Button>
			</div>
			{isDirty ? (
				<p className="m-0 text-[11px] text-text-tertiary">Save to apply, then Test redeems the saved binding.</p>
			) : null}
			{result && !result.ok && result.detail ? (
				<p className="m-0 text-[11px] text-status-red">{result.detail}</p>
			) : null}
		</div>
	);
}

export function SecretsSection(): React.ReactElement {
	const { settings, isLoading, isSaving, error, save, test, loadOptions } = useSecrets();
	const [drafts, setDrafts] = useState<BindingDrafts>({});
	const [results, setResults] = useState<Record<string, RuntimeSecretTestResponse>>({});
	const [optionsByProvider, setOptionsByProvider] = useState<
		Record<string, ReadonlyArray<{ key: string; ref: string }>>
	>({});

	useEffect(() => {
		if (!settings) {
			setDrafts({});
			return;
		}
		setDrafts(seedDrafts(settings));
	}, [settings]);

	// One enumeration per provider, not per row: `bws secret list` is a process and an API call.
	useEffect(() => {
		if (!settings) {
			return;
		}
		const providers = new Set(
			settings.secrets.map((secret) => drafts[secret.name]?.provider ?? settings.defaultProvider),
		);
		let cancelled = false;
		void (async () => {
			for (const provider of providers) {
				if (optionsByProvider[provider]) {
					continue;
				}
				const response = await loadOptions(provider);
				if (!cancelled && response.options.length > 0) {
					setOptionsByProvider((current) => ({ ...current, [provider]: response.options }));
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [drafts, settings, loadOptions, optionsByProvider]);

	const isDirty = useMemo(() => {
		if (!settings) {
			return false;
		}
		return settings.secrets.some((secret) => {
			const draft = drafts[secret.name];
			if (!draft) {
				return false;
			}
			const savedRef = secret.binding?.ref ?? "";
			const savedProvider = secret.binding?.provider ?? settings.defaultProvider;
			return draft.ref.trim() !== savedRef || draft.provider !== savedProvider;
		});
	}, [drafts, settings]);

	if (isLoading) {
		return <p className="text-text-secondary text-[13px] m-0">Loading secret sources…</p>;
	}
	if (!settings) {
		return <p className="text-status-red text-[13px] m-0">{error ?? "Could not load secret sources."}</p>;
	}

	const handleSave = async () => {
		const bindings: Record<string, { provider: RuntimeSecretProviderId; ref: string } | null> = {};
		for (const secret of settings.secrets) {
			const draft = drafts[secret.name];
			const ref = draft?.ref.trim() ?? "";
			bindings[secret.name] = ref.length > 0 && draft ? { provider: draft.provider, ref } : null;
		}
		await save({ defaultProvider: settings.defaultProvider, bindings });
		setResults({});
	};

	const handleTest = async (name: string) => {
		setResults((current) => {
			const next = { ...current };
			delete next[name];
			return next;
		});
		const result = await test(name);
		setResults((current) => ({ ...current, [name]: result }));
	};

	return (
		<div className="grid gap-3">
			<p className="m-0 text-[12px] text-text-secondary">
				Kanban never stores a credential value. A binding records <em>where</em> a secret lives; the runtime redeems
				it when it needs it, and the browser only ever learns whether that worked.
			</p>
			<div className="grid gap-1 rounded-md border border-border bg-surface-1 p-3">
				{settings.providers.map((provider) => (
					<div key={provider.id} className="flex items-center justify-between gap-3 text-[12px]">
						<span className="text-text-primary">{provider.label}</span>
						<Pill tone={provider.available ? "neutral" : "warning"}>
							{provider.available ? "Available" : "Unavailable"}
						</Pill>
					</div>
				))}
				{settings.providers
					.filter((provider) => !provider.available && provider.detail)
					.map((provider) => (
						<p key={`${provider.id}-detail`} className="m-0 text-[11px] text-text-tertiary">
							{provider.detail}
						</p>
					))}
			</div>
			{settings.secrets.map((secret) => (
				<SecretRow
					key={secret.name}
					secret={secret}
					draft={drafts[secret.name] ?? { provider: settings.defaultProvider, ref: "" }}
					providers={settings.providers}
					options={optionsByProvider[drafts[secret.name]?.provider ?? settings.defaultProvider] ?? []}
					isDirty={isDirty}
					isSaving={isSaving}
					result={results[secret.name]}
					onChange={(patch) =>
						setDrafts((current) => ({
							...current,
							[secret.name]: {
								...(current[secret.name] ?? { provider: settings.defaultProvider, ref: "" }),
								...patch,
							},
						}))
					}
					onTest={() => void handleTest(secret.name)}
				/>
			))}
			<div className="flex items-center gap-3">
				<Button size="sm" variant="primary" disabled={!isDirty || isSaving} onClick={() => void handleSave()}>
					Save bindings
				</Button>
				{error ? <span className="text-[12px] text-status-red">{error}</span> : null}
			</div>
			<p className="m-0 text-[11px] text-text-tertiary">
				Bitwarden access is a machine account token in <span className="font-mono">BWS_ACCESS_TOKEN</span>. Agent
				sessions receive a secret only when it is granted to the task, so a key configured here is not automatically
				readable from a task shell.
			</p>
		</div>
	);
}
