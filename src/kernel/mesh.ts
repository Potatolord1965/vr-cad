import type { Shape3D } from "replicad";

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  /** Triangle ranges per B-rep face, for picking/highlighting. */
  faceGroups: { start: number; count: number; faceId: number }[];
  edges: Float32Array;
  bounds: [[number, number, number], [number, number, number]] | null;
}

export function emptyMesh(): MeshData {
  return {
    positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(),
    faceGroups: [], edges: new Float32Array(), bounds: null,
  };
}

export function meshShape(shape: Shape3D | null, quality: "draft" | "fine" = "fine"): MeshData {
  if (!shape) return emptyMesh();
  const tol = quality === "fine" ? { tolerance: 0.05, angularTolerance: 0.2 } : { tolerance: 0.2, angularTolerance: 0.5 };
  const m = shape.mesh(tol);
  const e = shape.meshEdges(tol);
  const bb = shape.boundingBox.bounds;
  return {
    positions: Float32Array.from(m.vertices),
    normals: Float32Array.from(m.normals),
    indices: Uint32Array.from(m.triangles),
    faceGroups: m.faceGroups.map((g) => ({ start: g.start, count: g.count, faceId: g.faceId })),
    edges: Float32Array.from(e.lines),
    bounds: [bb[0] as [number, number, number], bb[1] as [number, number, number]],
  };
}
