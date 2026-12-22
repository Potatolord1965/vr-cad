// Finds picked faces and edges again after a rebuild, and tells which feature
// made a face.
import type { Edge, Face, Shape3D } from "replicad";
import type { GeoRef } from "../model/types";

type Vec = [number, number, number];

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = (a: Vec) => Math.sqrt(dot(a, a));
const round = (n: number) => Math.round(n * 1e6) / 1e6 + 0;

/** A pick may move by this share of the body's diagonal before it counts as gone. */
const MAX_DRIFT = 0.25;

/** A body's bounding box. It takes long to compute, so pass it around. */
export type Bounds = [Vec, Vec];
export const boundsOf = (body: Shape3D) => body.boundingBox.bounds as Bounds;

interface Look { kind: string; at: Vec; dir: Vec }

function lookOfEdge(edge: Edge): Look {
  const tangent = edge.tangentAt(0.5).normalized().toTuple() as Vec;
  return { kind: edge.geomType, at: edge.pointAt(0.5).toTuple() as Vec, dir: tangent };
}

function lookOfFace(face: Face): Look {
  return {
    kind: face.geomType,
    at: face.center.toTuple() as Vec,
    dir: face.normalAt().normalized().toTuple() as Vec,
  };
}

function toRef(look: Look, [low, high]: Bounds): GeoRef {
  const at = look.at.map((v, i) => {
    const size = high[i] - low[i];
    return size > 1e-9 ? round((v - low[i]) / size) : 0;
  }) as Vec;
  return { kind: look.kind, at, dir: look.dir.map(round) as Vec };
}

export const refOfEdge = (edge: Edge, bounds: Bounds) => toRef(lookOfEdge(edge), bounds);
export const refOfFace = (face: Face, bounds: Bounds) => toRef(lookOfFace(face), bounds);

function nearest(ref: GeoRef, looks: Look[], [low, high]: Bounds, twoWay: boolean): number {
  const at = ref.at.map((v, i) => low[i] + v * (high[i] - low[i])) as Vec;
  let best = -1;
  let gap = length(sub(high, low)) * MAX_DRIFT;
  looks.forEach((look, i) => {
    if (look.kind !== ref.kind) return;
    const along = dot(look.dir, ref.dir);
    if ((twoWay ? Math.abs(along) : along) < 0.7) return;
    const distance = length(sub(look.at, at));
    if (distance < gap) { gap = distance; best = i; }
  });
  return best;
}

export function findEdges(body: Shape3D, refs: GeoRef[]): Edge[] {
  const edges = body.edges;
  const looks = edges.map(lookOfEdge);
  const bounds = boundsOf(body);
  const found = new Set<number>();
  for (const ref of refs) {
    const i = nearest(ref, looks, bounds, true);
    if (i < 0) throw new Error("A picked edge no longer exists. Pick the edges again.");
    found.add(i);
  }
  return [...found].map((i) => edges[i]);
}

export function findFace(body: Shape3D, ref: GeoRef): Face {
  const faces = body.faces;
  const i = nearest(ref, faces.map(lookOfFace), boundsOf(body), false);
  if (i < 0) throw new Error("The picked face no longer exists. Pick a face again.");
  return faces[i];
}

const key = (...parts: (string | number)[]) =>
  parts.map((p) => (typeof p === "number" ? (Math.round(p * 1e3) / 1e3 + 0).toString() : p)).join(" ");

/**
 * Names the endless surface a face lies on. A later cut trims the face but
 * keeps the surface, so the key still leads to the feature that made it.
 */
export function surfaceKey(face: Face): string {
  if (face.geomType === "PLANE") {
    const n = face.normalAt().normalized().toTuple() as Vec;
    return key("PLANE", ...n, dot(n, face.center.toTuple() as Vec));
  }
  if (face.geomType === "CYLINDRE") {
    // Protected in replicad's types; OCCT's own adaptor knows the axis.
    const cylinder = (face as any)._geomAdaptor().Cylinder();
    const axis = cylinder.Axis();
    const [d, p] = [axis.Direction(), axis.Location()];
    let dir: Vec = [d.X(), d.Y(), d.Z()];
    if (dir[0] < -1e-6 || (Math.abs(dir[0]) < 1e-6 && (dir[1] < -1e-6 || (Math.abs(dir[1]) < 1e-6 && dir[2] < 0)))) {
      dir = [-dir[0], -dir[1], -dir[2]];
    }
    const at: Vec = [p.X(), p.Y(), p.Z()];
    const along = dot(at, dir);
    return key("CYLINDRE", cylinder.Radius(), ...dir, ...sub(at, [dir[0] * along, dir[1] * along, dir[2] * along]));
  }
  return key(face.geomType, ...(face.center.toTuple() as Vec));
}
