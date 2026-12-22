// The sketch in the 3D view: a board on its plane with the drawing on it.
import * as THREE from "three";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import type { Frame } from "../kernel/build";
import type { SketchView } from "../sketch/editor";
import type { Vec2 } from "../sketch/geometry";
import { el } from "./dom";

export class SketchBoard {
  /** Sketch coordinates in millimetres: X and Y on the board, Z towards the viewer. */
  readonly node = new THREE.Group();
  readonly labels = el("div", { class: "sketch-labels" });
  private drawing = new THREE.Group();
  private places: { node: HTMLElement; at: THREE.Vector3 }[] = [];
  private grid: THREE.LineSegments;
  private board: THREE.Mesh;

  constructor() {
    this.node.matrixAutoUpdate = false;
    const flat = { transparent: true, depthTest: false, depthWrite: false };
    this.board = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({
      ...flat, color: 0x10151c, opacity: 0.55, side: THREE.DoubleSide,
    }));
    const lines: number[] = [];
    for (let i = -10; i <= 10; i++) lines.push(-1, i / 10, 0, 1, i / 10, 0, i / 10, -1, 0, i / 10, 1, 0);
    const grid = new THREE.BufferGeometry();
    grid.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
    this.grid = new THREE.LineSegments(grid, new THREE.LineBasicMaterial({ ...flat, color: 0x3a4450, opacity: 0.6 }));
    this.board.renderOrder = 10;
    this.grid.renderOrder = 11;
    this.node.add(this.board, this.grid, this.drawing);
  }

  place({ origin, x, y, z }: Frame, extent: number): void {
    this.node.matrix.makeBasis(new THREE.Vector3(...x), new THREE.Vector3(...y), new THREE.Vector3(...z))
      .setPosition(...origin);
    this.node.matrixWorldNeedsUpdate = true;
    this.board.scale.setScalar(extent);
    this.grid.scale.setScalar(extent);
  }

  show(view: SketchView): void {
    this.clear();
    const byWidth = new Map<number, { positions: number[]; colors: number[] }>();
    const tint = new THREE.Color();
    for (const { points, color, width } of view.curves) {
      const lines = byWidth.get(width) ?? { positions: [], colors: [] };
      byWidth.set(width, lines);
      tint.set(color);
      for (let i = 0; i + 3 < points.length; i += 2) {
        lines.positions.push(points[i], points[i + 1], 0, points[i + 2], points[i + 3], 0);
        lines.colors.push(...tint.toArray(), ...tint.toArray());
      }
    }
    for (const [width, { positions, colors }] of byWidth) {
      if (!positions.length) continue;
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(positions);
      geometry.setColors(colors);
      const lines = new LineSegments2(geometry, new LineMaterial({
        linewidth: width, vertexColors: true, transparent: true, depthTest: false,
      }));
      lines.renderOrder = 11 + width;
      this.drawing.add(lines);
    }
    const dots = new THREE.BufferGeometry();
    dots.setAttribute("position", new THREE.Float32BufferAttribute(view.dots.flatMap((d) => [d.x, d.y, 0]), 3));
    dots.setAttribute("color", new THREE.Float32BufferAttribute(view.dots.flatMap((d) => tint.set(d.color).toArray()), 3));
    const points = new THREE.Points(dots, new THREE.PointsMaterial({
      size: 7, sizeAttenuation: false, vertexColors: true, transparent: true, depthTest: false,
    }));
    points.renderOrder = 20;
    this.drawing.add(points);

    this.places = view.labels.map(({ x, y, text, color }) => {
      const node = el("span", { textContent: text });
      node.style.color = color;
      return { node, at: new THREE.Vector3(x, y, 0) };
    });
    this.labels.replaceChildren(...this.places.map((p) => p.node));
  }

  /** Moves the labels to where the camera sees their places. */
  placeLabels(camera: THREE.Camera, width: number, height: number): void {
    for (const { node, at } of this.places) {
      const spot = at.clone().applyMatrix4(this.node.matrixWorld).project(camera);
      node.style.transform = `translate(${((spot.x + 1) / 2) * width}px, ${((1 - spot.y) / 2) * height}px) translate(-50%, -50%)`;
    }
  }

  /** Where a ray in world space meets the board's plane. */
  hit(ray: THREE.Ray): { at: Vec2; world: THREE.Vector3 } | null {
    this.node.updateWorldMatrix(true, false);
    const local = ray.clone().applyMatrix4(this.node.matrixWorld.clone().invert());
    if (Math.abs(local.direction.z) < 0.02) return null; // seen from the side
    const t = -local.origin.z / local.direction.z;
    if (t <= 0) return null;
    const spot = local.at(t, new THREE.Vector3());
    return { at: [spot.x, spot.y], world: spot.clone().applyMatrix4(this.node.matrixWorld) };
  }

  clear(): void {
    for (const node of [...this.drawing.children] as THREE.Mesh[]) {
      node.geometry.dispose();
      (node.material as THREE.Material).dispose();
      node.removeFromParent();
    }
    this.places = [];
    this.labels.replaceChildren();
  }
}
