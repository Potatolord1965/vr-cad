import type { CadDocument } from "./types";

type Listener = (doc: CadDocument) => void;

/**
 * Immutable document store with undo/redo. Every edit produces a new document;
 * history holds structural clones, which is cheap for JSON feature trees.
 */
export class DocumentStore {
  private past: CadDocument[] = [];
  private future: CadDocument[] = [];
  private listeners = new Set<Listener>();
  private coalesceKey: string | null = null;

  constructor(private current: CadDocument) {}

  get doc(): CadDocument {
    return this.current;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Apply an edit. Consecutive edits with the same coalesce key (e.g. dragging a
   * value in VR) collapse into one undo step.
   */
  update(mutate: (draft: CadDocument) => void, coalesce?: string): void {
    const draft = structuredClone(this.current);
    mutate(draft);
    if (!(coalesce && coalesce === this.coalesceKey)) {
      this.past.push(this.current);
      if (this.past.length > 200) this.past.shift();
    }
    this.coalesceKey = coalesce ?? null;
    this.future = [];
    this.set(draft);
  }

  replace(doc: CadDocument): void {
    this.past = [];
    this.future = [];
    this.coalesceKey = null;
    this.set(doc);
  }

  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }

  undo(): void {
    const prev = this.past.pop();
    if (!prev) return;
    this.future.push(this.current);
    this.coalesceKey = null;
    this.set(prev);
  }

  redo(): void {
    const next = this.future.pop();
    if (!next) return;
    this.past.push(this.current);
    this.coalesceKey = null;
    this.set(next);
  }

  private set(doc: CadDocument) {
    this.current = doc;
    this.listeners.forEach((l) => l(doc));
  }
}
