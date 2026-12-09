// Safe arithmetic expression evaluator for parametric values.
// Supports numbers, named parameters, + - * / ^, parentheses, unary minus,
// constants (pi, e) and functions (sin cos tan sqrt abs min max round floor ceil).

export type Scope = Record<string, number>;

const FUNCS: Record<string, (...a: number[]) => number> = {
  sin: (x) => Math.sin((x * Math.PI) / 180),
  cos: (x) => Math.cos((x * Math.PI) / 180),
  tan: (x) => Math.tan((x * Math.PI) / 180),
  sqrt: Math.sqrt,
  abs: Math.abs,
  min: Math.min,
  max: Math.max,
  round: Math.round,
  floor: Math.floor,
  ceil: Math.ceil,
};
const CONSTS: Record<string, number> = { pi: Math.PI, e: Math.E };

type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new Error(`Bad number at ${i}`);
      out.push({ t: "num", v: parseFloat(m[0]) });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!;
      out.push({ t: "id", v: m[0] });
      i += m[0].length;
      continue;
    }
    if ("+-*/^(),".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    throw new Error(`Unexpected '${c}'`);
  }
  return out;
}

/** Collect parameter names referenced by an expression. */
export function references(src: string): string[] {
  const toks = tokenize(src);
  const refs = new Set<string>();
  toks.forEach((tk, i) => {
    if (tk.t !== "id") return;
    const next = toks[i + 1];
    const isCall = next?.t === "op" && next.v === "(";
    if (!isCall && !(tk.v in CONSTS)) refs.add(tk.v);
  });
  return [...refs];
}

export function evaluate(src: string | number, scope: Scope = {}): number {
  if (typeof src === "number") return src;
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = (v?: string) => {
    const tk = toks[p];
    if (!tk || (v !== undefined && !(tk.t === "op" && tk.v === v))) {
      throw new Error(v ? `Expected '${v}'` : "Unexpected end");
    }
    p++;
    return tk;
  };
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;

  function expr(): number {
    let v = term();
    while (isOp("+") || isOp("-")) v = eat().v === "+" ? v + term() : v - term();
    return v;
  }
  function term(): number {
    let v = unary();
    while (isOp("*") || isOp("/")) v = eat().v === "*" ? v * unary() : v / unary();
    return v;
  }
  function unary(): number {
    if (isOp("-")) { eat(); return -unary(); }
    if (isOp("+")) { eat(); return unary(); }
    return power();
  }
  function power(): number {
    const b = atom();
    if (isOp("^")) { eat(); return Math.pow(b, unary()); }
    return b;
  }
  function atom(): number {
    const tk = eat();
    if (tk.t === "num") return tk.v;
    if (tk.t === "id") {
      if (isOp("(")) {
        const fn = FUNCS[tk.v];
        if (!fn) throw new Error(`Unknown function '${tk.v}'`);
        eat("(");
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) { eat(); args.push(expr()); }
        }
        eat(")");
        return fn(...args);
      }
      if (tk.v in scope) return scope[tk.v];
      if (tk.v in CONSTS) return CONSTS[tk.v];
      throw new Error(`Unknown parameter '${tk.v}'`);
    }
    if (tk.v === "(") { const v = expr(); eat(")"); return v; }
    throw new Error(`Unexpected '${tk.v}'`);
  }

  const v = expr();
  if (p !== toks.length) throw new Error(`Unexpected '${(toks[p] as Tok).v}'`);
  if (!Number.isFinite(v)) throw new Error("Result is not a finite number");
  return v;
}
