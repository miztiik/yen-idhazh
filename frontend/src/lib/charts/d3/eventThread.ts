/** Where do one event's story clusters sit in time, and which arcs link them? */
export type ThreadKind = 'follows' | 'related';

export interface ThreadInputCluster {
	id: string;
	at: string;
	reports: number;
}

export interface ThreadInputLink {
	kind: ThreadKind;
	source: string;
	target: string;
	weight: number | null;
	version: string | null;
}

export interface ThreadOptions {
	width: number;
	height: number;
	/** The smallest and largest circle radius; area follows the report count. */
	radius: { min: number; max: number };
	/** Only weights of this relation version set an arc's width. */
	relationVersion: string | null;
}

export interface ThreadNode { id: string; x: number; y: number; r: number }

export interface ThreadArc {
	key: string;
	kind: ThreadKind;
	source: string;
	target: string;
	path: string;
	width: number;
	/** Each cluster's strongest link is drawn at rest; the rest show when their cluster is picked. */
	strongest: boolean;
}

export interface ThreadGeometry { width: number; height: number; axis: number; nodes: ThreadNode[]; arcs: ThreadArc[] }

export function eventThread(
	clusters: readonly ThreadInputCluster[], links: readonly ThreadInputLink[], options: ThreadOptions
): ThreadGeometry {
	const { width, height, radius, relationVersion } = options;
	const axis = height / 2;
	const most = Math.max(1, ...clusters.map((cluster) => cluster.reports));
	const radiusOf = (reports: number) => radius.min + (radius.max - radius.min) * Math.sqrt(reports / most);
	const times = clusters.map((cluster) => Date.parse(cluster.at));
	const [start, end] = [Math.min(...times), Math.max(...times)];
	const span = end - start;
	const inner = width - 2 * radius.max;
	const sorted = clusters.map((cluster, index) => ({ cluster, time: times[index]! }))
		.sort((a, b) => a.time - b.time || a.cluster.id.localeCompare(b.cluster.id));
	const xs = sorted.map(({ time }, index) => radius.max + (span === 0
		? (sorted.length < 2 ? inner / 2 : (index / (sorted.length - 1)) * inner)
		: ((time - start) / span) * inner));
	// Clusters that start together are spread just enough to be told apart.
	const gap = Math.min(2 * radius.min + 2, sorted.length < 2 ? inner : inner / (sorted.length - 1));
	for (let at = 1; at < xs.length; at += 1) xs[at] = Math.max(xs[at]!, xs[at - 1]! + gap);
	for (let at = xs.length - 1; at >= 0; at -= 1) {
		xs[at] = Math.min(xs[at]!, at === xs.length - 1 ? width - radius.max : xs[at + 1]! - gap);
	}
	const nodes = sorted.map(({ cluster }, at) => ({ id: cluster.id, x: xs[at]!, y: axis, r: radiusOf(cluster.reports) }));
	const nodeOf = new Map(nodes.map((node) => [node.id, node]));

	const known = links.filter((link) => nodeOf.has(link.source) && nodeOf.has(link.target));
	const weightOf = (link: ThreadInputLink) => link.version === relationVersion ? link.weight ?? 0 : 0;
	const strongest = new Set<ThreadInputLink>();
	for (const node of nodes) {
		const best = known.filter((link) => link.source === node.id || link.target === node.id)
			.sort((a, b) => weightOf(b) - weightOf(a))[0];
		if (best !== undefined) strongest.add(best);
	}
	const reach = axis - 4;
	const arcs = known.map((link): ThreadArc => {
		const [a, b] = [nodeOf.get(link.source)!, nodeOf.get(link.target)!];
		const rise = Math.min(reach, 12 + Math.abs(b.x - a.x) / 3);
		const control = link.kind === 'follows' ? axis - 2 * rise : axis + 2 * rise;
		return {
			key: `${link.kind}:${link.source}:${link.target}`, kind: link.kind, source: link.source, target: link.target,
			path: `M${a.x},${axis}Q${(a.x + b.x) / 2},${control} ${b.x},${axis}`,
			width: 1 + 3 * Math.max(0, Math.min(1, weightOf(link))), strongest: strongest.has(link)
		};
	});
	return { width, height, axis, nodes, arcs };
}
