import type { Shape3D } from "replicad";
import type { GeoRef } from "../model/types";
import { refOfEdge, refOfFace, surfaceKey } from "./refs";

/** One face or edge of the body. Its place in the list is its number. */
export interface Piece {
  /** First index (faces) or first point (edges) of this piece, and how many. */
  start: number;
  count: number;
  ref: GeoRef;
  /** The feature that made it, for faces. */
  owner?: string;
  /** Numbers of the edges around it, for faces. */
  borders?: number[];
}

export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  faces: Piece[];
  /** Points of all edges, one polyline after the other. */
  edgePoints: Float32Array;
  edges: Piece[];
  bounds: [[number, number, number], [number, number, number]] | null;
}

export function emptyMesh(): MeshData {
  return {
    positions: new Float32Array(), normals: new Float32Array(), indices: new Uint32Array(),
    faces: [], edgePoints: new Float32Array(), edges: [], bounds: null,
  };
}

export function meshShape(
  shape: Shape3D | null, quality: "draft" | "fine" = "fine", owners: Map<string, string> = new Map(),
): MeshData {
  if (!shape) return emptyMesh();
  const tol = quality === "fine" ? { tolerance: 0.05, angularTolerance: 0.2 } : { tolerance: 0.2, angularTolerance: 0.5 };
  const m = shape.mesh(tol);
  const e = shape.meshEdges(tol);
  const bb = shape.boundingBox.bounds;

  const shapeEdges = shape.edges;
  const edgeById = new Map(shapeEdges.map((edge) => [edge.hashCode, edge]));
  const edgeNumber = new Map<number, number>();
  const points: number[] = [];
  const edges: Piece[] = [];
  for (const group of e.edgeGroups) {
    const edge = edgeById.get(group.edgeId);
    if (!edge) continue;
    edgeNumber.set(group.edgeId, edges.length);
    const start = points.length / 3;
    // replicad lists segments (a b, b c, c d); keep a and every second point.
    points.push(...e.lines.slice(group.start * 3, group.start * 3 + 3));
    for (let i = 1; i < group.count; i += 2) {
      points.push(...e.lines.slice((group.start + i) * 3, (group.start + i) * 3 + 3));
    }
    edges.push({ start, count: points.length / 3 - start, ref: refOfEdge(edge, shape) });
  }

  const faceById = new Map(shape.faces.map((face) => [face.hashCode, face]));
  const faces: Piece[] = [];
  for (const group of m.faceGroups) {
    const face = faceById.get(group.faceId);
    if (!face) throw new Error("The mesh has a face that the body does not have");
    const borders = face.edges.map((edge) => edgeNumber.get(edge.hashCode)).filter((n) => n !== undefined);
    faces.push({
      start: group.start, count: group.count, ref: refOfFace(face, shape),
      owner: owners.get(surfaceKey(face)), borders: [...new Set(borders)],
    });
  }
  return {
    positions: Float32Array.from(m.vertices),
    normals: Float32Array.from(m.normals),
    indices: Uint32Array.from(m.triangles),
    faces,
    edgePoints: Float32Array.from(points),
    edges,
    bounds: [bb[0] as [number, number, number], bb[1] as [number, number, number]],
  };
}
