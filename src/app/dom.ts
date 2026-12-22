export const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { class: cls, ...rest } = props;
  Object.assign(e, rest);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}

/**
 * Asks in the page. The browser's own confirm() and prompt() are separate
 * windows, which the headset would not show. Resolves to null when dismissed.
 */
export function ask<T>(title: string, build: (done: (answer: T) => void) => (Node | string)[]): Promise<T | null> {
  return new Promise((resolve) => {
    const dialog = el("dialog");
    let answer: T | null = null;
    const done = (value: T) => { answer = value; dialog.close(); };
    const close = el("button", { class: "x close", textContent: "✕", title: "Close" });
    close.addEventListener("click", () => dialog.close());
    dialog.append(el("h2", { textContent: title }), ...build(done), close);
    dialog.addEventListener("close", () => { dialog.remove(); resolve(answer); });
    document.body.append(dialog);
    dialog.showModal();
  });
}

export async function confirmed(title: string, text: string, action: string): Promise<boolean> {
  return (await ask<boolean>(title, (done) => {
    const yes = el("button", { class: "primary", textContent: action });
    const no = el("button", { textContent: "Cancel" });
    yes.addEventListener("click", () => done(true));
    no.addEventListener("click", () => done(false));
    return [el("p", { textContent: text }), el("div", { class: "actions" }, no, yes)];
  })) ?? false;
}

export function askText(title: string, value: string, action: string): Promise<string | null> {
  return ask<string>(title, (done) => {
    const input = el("input", { value, spellcheck: false });
    const form = el("form", { method: "dialog" }, input,
      el("div", { class: "actions" }, el("button", { class: "primary", textContent: action })));
    form.addEventListener("submit", (e) => { e.preventDefault(); if (input.value.trim()) done(input.value.trim()); });
    return [form];
  });
}
