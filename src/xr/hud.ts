import * as THREE from "three";

export interface HudState {
  title: string;
  features: { name: string; type: string; ok: boolean; selected: boolean; suppressed: boolean }[];
  valueLabel: string;
  value: string;
  editable: boolean;
  busy: boolean;
  message: string;
}

/** Wrist-mounted panel drawn with a 2D canvas (cheap and crisp on Quest). */
export class Hud {
  readonly mesh: THREE.Mesh;
  private canvas = document.createElement("canvas");
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private last = "";

  constructor() {
    this.canvas.width = 512;
    this.canvas.height = 640;
    this.ctx = this.canvas.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.2),
      new THREE.MeshBasicMaterial({ map: this.texture, transparent: true }),
    );
  }

  draw(s: HudState): void {
    const key = JSON.stringify(s);
    if (key === this.last) return;
    this.last = key;
    const c = this.ctx;
    const W = this.canvas.width;
    c.clearRect(0, 0, W, this.canvas.height);
    c.fillStyle = "rgba(22,26,32,0.92)";
    c.beginPath();
    c.roundRect(0, 0, W, this.canvas.height, 28);
    c.fill();

    c.fillStyle = "#e8edf3";
    c.font = "bold 34px system-ui, sans-serif";
    c.fillText(s.title + (s.busy ? "  ⟳" : ""), 28, 56);

    c.font = "26px system-ui, sans-serif";
    const rows = s.features;
    const selIdx = Math.max(0, rows.findIndex((r) => r.selected));
    const start = Math.max(0, Math.min(selIdx - 3, rows.length - 8));
    rows.slice(start, start + 8).forEach((r, i) => {
      const y = 100 + i * 42;
      if (r.selected) {
        c.fillStyle = "#2f6fd6";
        c.beginPath();
        c.roundRect(16, y - 30, W - 32, 40, 10);
        c.fill();
      }
      c.fillStyle = !r.ok ? "#ff7b72" : r.suppressed ? "#7d8590" : "#e8edf3";
      c.fillText(`${r.ok ? "" : "✕ "}${r.name}`, 32, y);
      c.fillStyle = "#9aa4b0";
      c.textAlign = "right";
      c.fillText(r.type, W - 32, y);
      c.textAlign = "left";
    });

    const by = 470;
    c.fillStyle = "#9aa4b0";
    c.font = "24px system-ui, sans-serif";
    c.fillText(s.valueLabel, 28, by);
    c.fillStyle = s.editable ? "#7ee787" : "#e8edf3";
    c.font = "bold 56px system-ui, sans-serif";
    c.fillText(s.value, 28, by + 60);

    c.fillStyle = "#9aa4b0";
    c.font = "20px system-ui, sans-serif";
    c.fillText(s.message, 28, 610);
    this.texture.needsUpdate = true;
  }
}
