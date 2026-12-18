// Skills for one project: the list the picker and the manager dialog render, plus the three
// mutations. Loaded only while a surface needs it (`active`), because skills are files on disk
// and the board must never pay for them on every render.
import { useCallback, useEffect, useRef, useState } from "react";

import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeSkill,
	RuntimeSkillRemoveResponse,
	RuntimeSkillSaveRequest,
	RuntimeSkillSaveResponse,
	RuntimeSkillSummary,
} from "@/runtime/types";

export interface UseSkillsResult {
	skills: RuntimeSkillSummary[];
	isLoading: boolean;
	error: string | null;
	refresh: () => Promise<void>;
	getSkill: (slug: string) => Promise<RuntimeSkill | null>;
	saveSkill: (input: RuntimeSkillSaveRequest) => Promise<RuntimeSkillSaveResponse>;
	removeSkill: (slug: string) => Promise<RuntimeSkillRemoveResponse>;
}

export function useSkills({ workspaceId, active }: { workspaceId: string | null; active: boolean }): UseSkillsResult {
	const [skills, setSkills] = useState<RuntimeSkillSummary[]>([]);
	const [isLoading, setIsLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const requestIdRef = useRef(0);

	const refresh = useCallback(async () => {
		if (!workspaceId) {
			setSkills([]);
			return;
		}
		const requestId = ++requestIdRef.current;
		setIsLoading(true);
		setError(null);
		try {
			const payload = await getRuntimeTrpcClient(workspaceId).skills.list.query();
			if (requestId === requestIdRef.current) {
				setSkills(payload.skills);
			}
		} catch (cause) {
			if (requestId === requestIdRef.current) {
				setError(cause instanceof Error ? cause.message : String(cause));
			}
		} finally {
			if (requestId === requestIdRef.current) {
				setIsLoading(false);
			}
		}
	}, [workspaceId]);

	useEffect(() => {
		if (!active) {
			return;
		}
		void refresh();
	}, [active, refresh]);

	const getSkill = useCallback(
		async (slug: string): Promise<RuntimeSkill | null> => {
			if (!workspaceId) {
				return null;
			}
			const payload = await getRuntimeTrpcClient(workspaceId).skills.get.query({ slug });
			return payload.skill;
		},
		[workspaceId],
	);

	const saveSkill = useCallback(
		async (input: RuntimeSkillSaveRequest): Promise<RuntimeSkillSaveResponse> => {
			if (!workspaceId) {
				return { ok: false, error: "No project selected.", skills: [] };
			}
			const payload = await getRuntimeTrpcClient(workspaceId).skills.save.mutate(input);
			// Every mutation answers with the refreshed list, so a rename is visible at once.
			setSkills(payload.skills);
			return payload;
		},
		[workspaceId],
	);

	const removeSkill = useCallback(
		async (slug: string): Promise<RuntimeSkillRemoveResponse> => {
			if (!workspaceId) {
				return { ok: false, removed: false, path: null, error: "No project selected.", skills: [] };
			}
			const payload = await getRuntimeTrpcClient(workspaceId).skills.remove.mutate({ slug });
			setSkills(payload.skills);
			return payload;
		},
		[workspaceId],
	);

	return { skills, isLoading, error, refresh, getSkill, saveSkill, removeSkill };
}
