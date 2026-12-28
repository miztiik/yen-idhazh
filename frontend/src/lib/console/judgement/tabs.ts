/** Which Judgement tab holds each judge's panels, and where is it? */
import type { IconId } from '../../icons/generated';

export const JUDGEMENT_TABS = [
	{ id: 'similarity', label: 'Content similarity', icon: 'judgement', group: 'judge-observations' },
	{ id: 'guardrails', label: 'Guardrails', icon: 'shield', group: 'judge-guardrails' },
	{ id: 'topics', label: 'Topics', icon: 'topic-all', group: 'judge-topics' }
] as const satisfies readonly { id: string; label: string; icon: IconId; group: string }[];

export type JudgementTabId = (typeof JUDGEMENT_TABS)[number]['id'];
export type JudgementGroupHref = `${string}/console/judgement/${JudgementTabId}/#${string}`;

export function resolveJudgementTab(param: string | undefined): JudgementTabId {
	return JUDGEMENT_TABS.find((tab) => tab.id === param)?.id ?? JUDGEMENT_TABS[0].id;
}

export function judgementTabHref(tab: JudgementTabId, base = ''): `${string}/console/judgement/${JudgementTabId}/` {
	return `${base.replace(/\/$/, '')}/console/judgement/${tab}/`;
}

export function judgementGroupHref(group: string, base: string): JudgementGroupHref | undefined {
	const tab = JUDGEMENT_TABS.find((one) => one.group === group);
	return tab === undefined ? undefined : `${judgementTabHref(tab.id, base)}#${group}`;
}
