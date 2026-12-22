// Geometry worker: owns the OpenCascade WASM instance so heavy B-rep work
// never blocks rendering (critical for holding frame rate in VR).
import * as Comlink from "comlink";
import opencascade from "replicad-opencascadejs";
import wasmUrl from "replicad-opencascadejs/wasm?url";
import { setOC, type Shape3D } from "replicad";
import wasmGcsUrl from "@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url";
import { SketchSolver } from "../sketch/solve";
import { buildDocument, setSolver, type FeatureStatus, type Frame } from "./build";
import { meshShape, type MeshData } from "./mesh";
import type { CadDocument } from "../model/types";

export interface RebuildResult {
  mesh: MeshData;
  status: FeatureStatus[];
  paramErrors: Record<string, string>;
  scope: Record<string, number>;
  /** The feature whose sketch is being edited, and where that sketch lies. */
  sketchOf?: string;
  frame: Frame | null;
  buildMs: number;
  meshMs: number;
}

let ready: Promise<void> | null = null;
let lastShape: Shape3D | null = null;

function init(): Promise<void> {
  ready ??= (async () => {
    const oc = await (opencascade as any)({ locateFile: () => wasmUrl });
    setOC(oc);
    setSolver(await SketchSolver.load(wasmGcsUrl));
  })();
  return ready;
}

const api = {
  async init(): Promise<number> {
    const t = performance.now();
    await init();
    return performance.now() - t;
  },

  async rebuild(doc: CadDocument, sketchOf?: string): Promise<RebuildResult> {
    await init();
    lastShape?.delete();
    lastShape = null;
    const r = buildDocument(doc, sketchOf);
    lastShape = r.shape;
    const t = performance.now();
    const mesh = meshShape(r.shape, "fine", r.owners);
    const result: RebuildResult = {
      mesh, status: r.status, paramErrors: r.paramErrors, scope: r.scope, sketchOf, frame: r.frame,
      buildMs: r.ms, meshMs: performance.now() - t,
    };
    return Comlink.transfer(result, [
      mesh.positions.buffer, mesh.normals.buffer, mesh.indices.buffer, mesh.edgePoints.buffer,
    ]);
  },

  async exportFile(format: "step" | "stl"): Promise<Blob | null> {
    await init();
    if (!lastShape) return null;
    return format === "step" ? lastShape.blobSTEP() : lastShape.blobSTL({ binary: true });
  },
};

export type KernelApi = typeof api;
Comlink.expose(api);
