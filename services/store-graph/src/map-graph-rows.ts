/** How does a stored row become the record a caller reads? */
import type { GraphChange, GraphEdge, GraphNode, GraphProposal } from "./declare-graph-contracts";

// JSON columns are stored as text.
export type NodeRow = Omit<GraphNode, "props"> & { props: string };
export type EdgeRow = Omit<GraphEdge, "evidence"> & { evidence: string };
export type ChangeRow = Omit<GraphChange, "from_ids" | "to_ids" | "evidence">
  & { from_ids: string; to_ids: string; evidence: string };
export type ProposalRow = Omit<GraphProposal, "node_ids"> & { node_ids: string };

export const readNodeRow = (row: NodeRow): GraphNode => ({ ...row, props: JSON.parse(row.props) });
export const readEdgeRow = (row: EdgeRow): GraphEdge => ({ ...row, evidence: JSON.parse(row.evidence) });
export const readChangeRow = (row: ChangeRow): GraphChange => ({
  ...row, from_ids: JSON.parse(row.from_ids), to_ids: JSON.parse(row.to_ids), evidence: JSON.parse(row.evidence),
});
export const readProposalRow = (row: ProposalRow): GraphProposal => ({ ...row, node_ids: JSON.parse(row.node_ids) });
