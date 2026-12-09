import * as THREE from "three";
import { XRControllerModelFactory } from "three/addons/webxr/XRControllerModelFactory.js";
import type { Viewport } from "../app/viewport";
import { Hud, type HudState } from "./hud";

/** What the VR layer needs from the app. Keeps XR code independent of the UI. */
export interface XrBridge {
  hudState(): Omit<HudState, "message">;
  selectRelative(delta: number): void;
  /** Continuous edit of the selected feature's primary value. Returns false if not editable. */
  nudge(amount: number): boolean;
  endNudge(): void;
  undo(): void;
  redo(): void;
  toggleSuppress(): void;
}

interface Hand {
  controller: THREE.Group;
  grip: THREE.Group;
  source: XRInputSource | null;
  squeezing: boolean;
  pressed: boolean[];
}

const HELP = "Grip: move · both grips: scale · R-stick ↕ edit ↔ turn · A/B select · X undo · Y redo";

/**
 * Immersive VR mode for Meta Quest (and any WebXR headset): the model floats in
 * front of the user, can be grabbed and scaled, and the selected feature's
 * dimension is edited with the thumbstick while the geometry rebuilds live.
 */
export class XrSession {
  private hands: Hand[] = [];
  private hud = new Hud();
  private savedWorld: { pos: THREE.Vector3; quat: THREE.Quaternion; scale: number } | null = null;
  private twoHand: { d0: number; s0: number } | null = null;
  private nudging = false;
  private message = HELP;

  constructor(private vp: Viewport, private bridge: XrBridge) {
    const { renderer, scene } = vp;
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const controller = renderer.xr.getController(i);
      const grip = renderer.xr.getControllerGrip(i);
      grip.add(factory.createControllerModel(grip));
      const ray = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -0.3)]),
        new THREE.LineBasicMaterial({ color: 0x6cb6ff, transparent: true, opacity: 0.5 }),
      );
      controller.add(ray);
      scene.add(controller, grip);
      const hand: Hand = { controller, grip, source: null, squeezing: false, pressed: [] };
      controller.addEventListener("connected", (e) => {
        hand.source = (e as unknown as { data: XRInputSource }).data;
        if (hand.source.handedness === "left") {
          this.hud.mesh.position.set(0, 0.06, -0.02);
          this.hud.mesh.rotation.set(-Math.PI / 3, 0, 0);
          grip.add(this.hud.mesh);
        }
      });
      controller.addEventListener("disconnected", () => { hand.source = null; });
      controller.addEventListener("squeezestart", () => this.grab(hand, true));
      controller.addEventListener("squeezeend", () => this.grab(hand, false));
      this.hands.push(hand);
    }

    renderer.xr.addEventListener("sessionstart", () => this.onStart());
    renderer.xr.addEventListener("sessionend", () => this.onEnd());
    vp.onFrame((dt) => renderer.xr.isPresenting && this.update(dt));
  }

  static async isSupported(): Promise<boolean> {
    return !!navigator.xr && (await navigator.xr.isSessionSupported("immersive-vr").catch(() => false));
  }

  async enter(): Promise<void> {
    const session = await navigator.xr!.requestSession("immersive-vr", {
      optionalFeatures: ["local-floor", "bounded-floor", "hand-tracking"],
    });
    await this.vp.renderer.xr.setSession(session);
  }

  private onStart() {
    const w = this.vp.world;
    this.savedWorld = { pos: w.position.clone(), quat: w.quaternion.clone(), scale: w.scale.x };
    // Place the model at table height in front of the user, 3x life size.
    w.position.set(0, 1.1, -0.45);
    w.quaternion.identity();
    w.scale.setScalar(3);
    this.vp.setGridVisible(false);
  }

  private onEnd() {
    const w = this.vp.world;
    this.vp.scene.attach(w);
    if (this.savedWorld) {
      w.position.copy(this.savedWorld.pos);
      w.quaternion.copy(this.savedWorld.quat);
      w.scale.setScalar(this.savedWorld.scale);
    }
    this.vp.setGridVisible(true);
    this.hands.forEach((h) => (h.squeezing = false));
    this.twoHand = null;
  }

  private grab(hand: Hand, on: boolean) {
    hand.squeezing = on;
    const w = this.vp.world;
    const holding = this.hands.filter((h) => h.squeezing);
    if (holding.length === 2) {
      this.twoHand = { d0: this.handDistance(), s0: w.scale.x };
    } else {
      this.twoHand = null;
    }
    // World follows the first hand still squeezing.
    if (holding.length > 0) holding[0].controller.attach(w);
    else this.vp.scene.attach(w);
  }

  private handDistance() {
    const [a, b] = this.hands.map((h) => h.controller.getWorldPosition(new THREE.Vector3()));
    return a.distanceTo(b);
  }

  private edge(hand: Hand, idx: number): boolean {
    const pressed = !!hand.source?.gamepad?.buttons[idx]?.pressed;
    const was = hand.pressed[idx];
    hand.pressed[idx] = pressed;
    return pressed && !was;
  }

  private update(dt: number) {
    if (this.twoHand) {
      const s = THREE.MathUtils.clamp(this.twoHand.s0 * (this.handDistance() / this.twoHand.d0), 0.2, 50);
      this.vp.world.scale.setScalar(s);
    }

    for (const hand of this.hands) {
      const gp = hand.source?.gamepad;
      if (!gp) continue;
      const right = hand.source!.handedness === "right";
      // xr-standard mapping: 4 = A/X, 5 = B/Y, axes 2/3 = thumbstick.
      if (right) {
        if (this.edge(hand, 4)) this.bridge.selectRelative(1);
        if (this.edge(hand, 5)) this.bridge.selectRelative(-1);
        if (this.edge(hand, 3)) this.bridge.toggleSuppress(); // stick click
        const ax = gp.axes[2] ?? 0;
        const ay = gp.axes[3] ?? 0;
        if (Math.abs(ax) > 0.2 && !hand.squeezing) this.vp.world.rotateY(-ax * dt * 1.5);
        if (Math.abs(ay) > 0.25) {
          // Quadratic response: fine control near centre, fast at the edge.
          const amt = -Math.sign(ay) * ay * ay * dt * 6;
          this.nudging = this.bridge.nudge(amt) || this.nudging;
          this.message = this.nudging ? HELP : "This value is an expression — edit it on desktop";
        } else if (this.nudging) {
          this.nudging = false;
          this.bridge.endNudge();
        }
      } else {
        if (this.edge(hand, 4)) this.bridge.undo();
        if (this.edge(hand, 5)) this.bridge.redo();
      }
    }

    this.hud.draw({ ...this.bridge.hudState(), message: this.message });
  }
}
