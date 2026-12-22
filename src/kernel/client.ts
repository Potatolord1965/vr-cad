import * as Comlink from "comlink";
import type { KernelApi, RebuildResult } from "./worker";
import type { CadDocument } from "../model/types";

/**
 * Main-thread handle to the geometry worker. Coalesces rebuild requests so that
 * rapid edits (typing, VR thumbstick drags) only build the latest document.
 */
export class KernelClient {
  private api = Comlink.wrap<KernelApi>(
    new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }),
  );
  private running = false;
  private pending: { doc: CadDocument; quality: "draft" | "fine" } | null = null;

  onResult: (r: RebuildResult) => void = () => {};
  onError: (e: unknown) => void = () => {};
  onBusy: (busy: boolean) => void = () => {};

  init(): Promise<number> {
    return this.api.init();
  }

  request(doc: CadDocument, quality: "draft" | "fine" = "fine"): void {
    this.pending = { doc, quality };
    if (!this.running) void this.pump();
  }

  private async pump() {
    this.running = true;
    this.onBusy(true);
    while (this.pending) {
      const { doc, quality } = this.pending;
      this.pending = null;
      try {
        this.onResult(await this.api.rebuild(doc, quality));
      } catch (e) {
        this.onError(e);
      }
    }
    this.running = false;
    this.onBusy(false);
  }

  exportFile(format: "step" | "stl"): Promise<Blob | null> {
    return this.api.exportFile(format);
  }
}
