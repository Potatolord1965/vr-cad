import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { MeshData } from "../kernel/mesh";

/**
 * Three.js scene. CAD data is Z-up in millimetres; the `world` group converts
 * it to the Y-up metre space Three.js and WebXR use. In VR the world group is
 * additionally moved/scaled by the user's hands.
 */
export class Viewport {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  /** Y-up, metre space. Desktop camera orbits this. */
  readonly world = new THREE.Group();
  /** Z-up mm CAD space. */
  readonly model = new THREE.Group();

  private body: THREE.Mesh;
  private edges: THREE.LineSegments;
  private grid: THREE.GridHelper;
  private frameHooks: ((dt: number, frame?: XRFrame) => void)[] = [];
  private timer = new THREE.Timer();
  bounds: THREE.Box3 | null = null;

  constructor(private container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType("local-floor");
    container.appendChild(this.renderer.domElement);

    this.scene.background = new THREE.Color(0x1d2127);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.001, 100);
    this.camera.position.set(0.12, 0.1, 0.14);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;

    // mm (Z-up) -> m (Y-up)
    this.model.rotation.x = -Math.PI / 2;
    this.model.scale.setScalar(0.001);
    this.world.add(this.model);
    this.scene.add(this.world);

    this.scene.add(new THREE.HemisphereLight(0xdde6ff, 0x30302a, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1.5);
    this.scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1.5, 0.5, -1);
    this.scene.add(fill);

    this.grid = new THREE.GridHelper(0.4, 40, 0x56606c, 0x343a42);
    this.world.add(this.grid);

    this.body = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0x9fb4c8, metalness: 0.15, roughness: 0.55,
        polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1, side: THREE.DoubleSide,
      }),
    );
    this.edges = new THREE.LineSegments(
      new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x14181d }),
    );
    this.model.add(this.body, this.edges);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop((_t, frame) => this.tick(frame));
  }

  onFrame(fn: (dt: number, frame?: XRFrame) => void) {
    this.frameHooks.push(fn);
  }

  get domElement() {
    return this.renderer.domElement;
  }

  setMesh(m: MeshData): void {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3));
    g.setIndex(new THREE.BufferAttribute(m.indices, 1));
    this.body.geometry.dispose();
    this.body.geometry = g;

    const e = new THREE.BufferGeometry();
    e.setAttribute("position", new THREE.BufferAttribute(m.edges, 3));
    this.edges.geometry.dispose();
    this.edges.geometry = e;

    this.bounds = m.bounds
      ? new THREE.Box3(new THREE.Vector3(...m.bounds[0]), new THREE.Vector3(...m.bounds[1]))
      : null;
  }

  /** Frame the model on desktop. */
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
  }

  setView(name: "iso" | "top" | "front" | "right"): void {
    const dirs = { iso: [1, 0.8, 1.1], top: [0, 1, 0.0001], front: [0, 0, 1], right: [1, 0, 0] } as const;
    const d = new THREE.Vector3(...dirs[name]).normalize();
    const dist = this.camera.position.distanceTo(this.controls.target);
    this.camera.position.copy(this.controls.target).addScaledVector(d, dist);
    this.fit();
  }

  setGridVisible(v: boolean) {
    this.grid.visible = v;
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h || this.renderer.xr.isPresenting) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private tick(frame?: XRFrame) {
    this.timer.update();
    const dt = this.timer.getDelta();
    if (!this.renderer.xr.isPresenting) this.controls.update();
    for (const h of this.frameHooks) h(dt, frame);
    this.renderer.render(this.scene, this.camera);
  }
}
