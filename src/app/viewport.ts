import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { MeshData, Piece } from "../kernel/mesh";

export interface Pick { kind: "face" | "edge"; index: number }
export interface PickSet { faces: Set<number>; edges: Set<number> }

const EDGE_REACH = 7; // pixels
const CLICK_SLACK = 5; // pixels a click may move before it is a drag
const SELECTED = 0x2fbf5b;
const HOVER = 0xffd84d;

/** Which piece holds index or point `at`. Pieces lie one after the other. */
const pieceAt = (pieces: Piece[], at: number) => pieces.findIndex((p) => at >= p.start && at < p.start + p.count);

/**
 * Three.js view of the body. CAD data is Z-up in millimetres; the model group
 * turns it into Three.js's Y-up metres. Draws only when something changed, so
 * nothing is sent to the headset while the picture stands still.
 */
export class Viewport {
  private renderer = new THREE.WebGLRenderer({ antialias: true });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 0.001, 100);
  private controls: OrbitControls;
  private model = new THREE.Group();
  private body: THREE.Mesh;
  private edges: THREE.LineSegments;
  private marks = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private mesh: MeshData | null = null;
  /** The edge that each drawn line segment belongs to. */
  private segmentEdge: number[] = [];
  private bounds: THREE.Box3 | null = null;
  private selected: PickSet = { faces: new Set(), edges: new Set() };
  private hover: Pick | null = null;
  private drawing = false;

  onPick: (pick: Pick | null, add: boolean) => void = () => {};

  constructor(private container: HTMLElement) {
    const canvas = this.renderer.domElement;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(canvas);
    this.scene.background = new THREE.Color(0x1d2127);
    this.camera.position.set(0.12, 0.1, 0.14);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.addEventListener("change", () => this.draw());

    this.model.rotation.x = -Math.PI / 2;
    this.model.scale.setScalar(0.001);
    this.scene.add(this.model);
    this.scene.add(new THREE.HemisphereLight(0xdde6ff, 0x30302a, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1.5);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1.5, 0.5, -1);
    this.scene.add(key, fill, new THREE.GridHelper(0.4, 40, 0x56606c, 0x343a42));

    this.body = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
      color: 0x9fb4c8, metalness: 0.15, roughness: 0.55,
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide,
    }));
    this.edges = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x14181d }));
    this.model.add(this.body, this.edges, this.marks);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.listen(canvas);
  }

  private listen(canvas: HTMLElement): void {
    let down: { x: number; y: number } | null = null;
    canvas.addEventListener("pointerdown", (e) => { down = e.button === 0 ? { x: e.clientX, y: e.clientY } : null; });
    canvas.addEventListener("pointerup", (e) => {
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < CLICK_SLACK) {
        this.onPick(this.pickAt(e.clientX, e.clientY), e.shiftKey || e.ctrlKey || e.metaKey);
      }
      down = null;
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!e.buttons) this.setHover(this.pickAt(e.clientX, e.clientY));
    });
    canvas.addEventListener("pointerleave", () => this.setHover(null));
  }

  /** The edge close to the pointer, or else the face under it. */
  private pickAt(clientX: number, clientY: number): Pick | null {
    if (!this.mesh) return null;
    const box = this.renderer.domElement.getBoundingClientRect();
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2(
      ((clientX - box.left) / box.width) * 2 - 1, 1 - ((clientY - box.top) / box.height) * 2,
    ), this.camera);
    const [face] = this.raycaster.intersectObject(this.body, false);
    const distance = face?.distance ?? this.camera.position.distanceTo(this.controls.target);
    const pixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / box.height;
    const reach = pixel * EDGE_REACH;
    this.raycaster.params.Line.threshold = reach;
    let edge: { index: number; gap: number } | null = null;
    for (const hit of this.raycaster.intersectObject(this.edges, false)) {
      if (face && hit.distance > face.distance + reach * 2) continue; // behind the body
      const gap = this.raycaster.ray.distanceToPoint(hit.point);
      if (!edge || gap < edge.gap) edge = { index: this.segmentEdge[hit.index! / 2], gap };
    }
    if (edge) return { kind: "edge", index: edge.index };
    if (!face) return null;
    const index = pieceAt(this.mesh.faces, face.faceIndex! * 3);
    return index < 0 ? null : { kind: "face", index };
  }

  private setHover(pick: Pick | null): void {
    if (pick?.kind === this.hover?.kind && pick?.index === this.hover?.index) return;
    this.hover = pick;
    this.showMarks();
  }

  setSelection(picks: PickSet): void {
    this.selected = picks;
    this.showMarks();
  }

  private showMarks(): void {
    for (const mark of [...this.marks.children] as THREE.Mesh[]) {
      mark.geometry.dispose();
      (mark.material as THREE.Material).dispose();
      mark.removeFromParent();
    }
    const { hover, selected } = this;
    for (const i of selected.faces) this.markFace(i, SELECTED);
    for (const i of selected.edges) this.markEdge(i, SELECTED);
    if (hover?.kind === "face" && !selected.faces.has(hover.index)) this.markFace(hover.index, HOVER);
    if (hover?.kind === "edge" && !selected.edges.has(hover.index)) this.markEdge(hover.index, HOVER);
    this.draw();
  }

  private markFace(index: number, color: number): void {
    const piece = this.mesh?.faces[index];
    if (!piece) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", this.body.geometry.getAttribute("position").clone());
    geometry.setIndex(new THREE.BufferAttribute(this.mesh!.indices.slice(piece.start, piece.start + piece.count), 1));
    this.marks.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
      color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
    })));
  }

  private markEdge(index: number, color: number): void {
    const piece = this.mesh?.edges[index];
    if (!piece) return;
    const geometry = new LineSegmentsGeometry();
    geometry.setPositions(this.segmentsOf(piece));
    const material = new LineMaterial({ color, linewidth: 4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.marks.add(new LineSegments2(geometry, material));
  }

  private segmentsOf(piece: Piece): number[] {
    const points = this.mesh!.edgePoints;
    const out: number[] = [];
    for (let i = piece.start; i < piece.start + piece.count - 1; i++) out.push(...points.slice(i * 3, i * 3 + 6));
    return out;
  }

  setMesh(mesh: MeshData): void {
    this.mesh = mesh;
    this.hover = null;
    const body = new THREE.BufferGeometry();
    body.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
    body.setAttribute("normal", new THREE.BufferAttribute(mesh.normals, 3));
    body.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    this.body.geometry.dispose();
    this.body.geometry = body;

    const segments: number[] = [];
    this.segmentEdge = [];
    mesh.edges.forEach((piece, edge) => {
      for (const value of this.segmentsOf(piece)) segments.push(value);
      for (let i = 1; i < piece.count; i++) this.segmentEdge.push(edge);
    });
    const lines = new THREE.BufferGeometry();
    lines.setAttribute("position", new THREE.Float32BufferAttribute(segments, 3));
    this.edges.geometry.dispose();
    this.edges.geometry = lines;

    this.bounds = mesh.bounds
      ? new THREE.Box3(new THREE.Vector3(...mesh.bounds[0]), new THREE.Vector3(...mesh.bounds[1]))
      : null;
    this.showMarks();
  }

  /** Shows the whole model. */
  fit(): void {
    if (!this.bounds) return;
    this.model.updateMatrixWorld(true);
    const box = this.bounds.clone().applyMatrix4(this.model.matrixWorld);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3()).length() || 0.05;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, size * 1.6);
    this.camera.near = size / 100;
    this.camera.far = size * 100;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  setView(name: "iso" | "top" | "front" | "right"): void {
    const dirs = { iso: [1, 0.8, 1.1], top: [0, 1, 0.0001], front: [0, 0, 1], right: [1, 0, 0] } as const;
    this.camera.position.copy(this.controls.target).add(new THREE.Vector3(...dirs[name]));
    this.fit();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.draw();
  }

  private draw(): void {
    if (this.drawing) return;
    this.drawing = true;
    requestAnimationFrame(() => {
      this.drawing = false;
      this.controls.update(); // draws again through "change" while it glides
      this.renderer.render(this.scene, this.camera);
    });
  }
}
