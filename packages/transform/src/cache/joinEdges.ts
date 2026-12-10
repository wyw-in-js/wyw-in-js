import type { RequestId } from './cacheKey';
import type { EdgeKind, FacetEdges } from './moduleGraph';

/**
 * The edges of several facets of one node as one set: a file that one of them
 * reads as an output edge is an output edge.
 */
export const joinEdges = (
  ...edgeSets: readonly (FacetEdges | undefined)[]
): Map<RequestId, EdgeKind> => {
  const edges = new Map<RequestId, EdgeKind>();
  edgeSets.forEach((set) => {
    set?.forEach((kind, id) => {
      if (kind === 'output' || !edges.has(id)) edges.set(id, kind);
    });
  });
  return edges;
};
