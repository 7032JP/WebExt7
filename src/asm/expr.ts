// 7T-ASM 式 — 字句、構文木、評価
//
// 対応する構文 (lwasm 互換サブセット):
//   数値    $hex  0xhex  %bin  10 進  'c  'c'
//   シンボル [A-Za-z_.@][A-Za-z0-9_.@$]*  (大文字小文字を区別する)
//   *       現在位置 (オペランド位置に現れたとき。演算子位置では乗算)
//   演算子  単項 - + ~、二項 * / % + - & ^ |、括弧 ( )
// 優先順位 (高い順): 単項 > * / % > + - > & > ^ > |

import { AsmError, type SourceLoc, type Val, constVal } from "./types.ts";

export type Ast =
  | { t: "num"; v: number }
  | { t: "sym"; name: string }
  | { t: "here" }
  | { t: "un"; op: string; a: Ast }
  | { t: "bin"; op: string; a: Ast; b: Ast };

export function isSymbolStart(ch: string): boolean {
  return /[A-Za-z_.@]/.test(ch);
}
export function isSymbolChar(ch: string): boolean {
  return /[A-Za-z0-9_.@$]/.test(ch);
}

class Parser {
  private pos = 0;
  private readonly text: string;
  private readonly loc: SourceLoc;
  constructor(text: string, loc: SourceLoc) {
    this.text = text;
    this.loc = loc;
  }

  private fail(msg: string): never {
    throw new AsmError(this.loc, `${msg}: "${this.text}"`);
  }
  private peek(): string {
    return this.text[this.pos] ?? "";
  }
  private eof(): boolean {
    return this.pos >= this.text.length;
  }

  parseAll(): Ast {
    if (this.text.length === 0) this.fail("式がありません");
    const ast = this.parseOr();
    if (!this.eof()) this.fail(`式の末尾に余分な文字があります (位置 ${this.pos + 1})`);
    return ast;
  }

  private parseOr(): Ast {
    let a = this.parseXor();
    while (this.peek() === "|") {
      this.pos++;
      a = { t: "bin", op: "|", a, b: this.parseXor() };
    }
    return a;
  }
  private parseXor(): Ast {
    let a = this.parseAnd();
    while (this.peek() === "^") {
      this.pos++;
      a = { t: "bin", op: "^", a, b: this.parseAnd() };
    }
    return a;
  }
  private parseAnd(): Ast {
    let a = this.parseAdd();
    while (this.peek() === "&") {
      this.pos++;
      a = { t: "bin", op: "&", a, b: this.parseAdd() };
    }
    return a;
  }
  private parseAdd(): Ast {
    let a = this.parseMul();
    for (;;) {
      const c = this.peek();
      if (c !== "+" && c !== "-") break;
      this.pos++;
      a = { t: "bin", op: c, a, b: this.parseMul() };
    }
    return a;
  }
  private parseMul(): Ast {
    let a = this.parseUnary();
    for (;;) {
      const c = this.peek();
      if (c !== "*" && c !== "/" && c !== "%") break;
      this.pos++;
      a = { t: "bin", op: c, a, b: this.parseUnary() };
    }
    return a;
  }
  private parseUnary(): Ast {
    const c = this.peek();
    if (c === "-" || c === "+" || c === "~") {
      this.pos++;
      return { t: "un", op: c, a: this.parseUnary() };
    }
    return this.parsePrimary();
  }
  private parsePrimary(): Ast {
    const c = this.peek();
    if (c === "") this.fail("式が途中で終わっています");
    if (c === "(") {
      this.pos++;
      const a = this.parseOr();
      if (this.peek() !== ")") this.fail("閉じ括弧 ) がありません");
      this.pos++;
      return a;
    }
    if (c === "*") {
      this.pos++;
      return { t: "here" };
    }
    if (c === "$") return this.parseRadix(16, /[0-9A-Fa-f]/);
    if (c === "%") return this.parseRadix(2, /[01]/);
    if (c === "0" && (this.text[this.pos + 1] === "x" || this.text[this.pos + 1] === "X")) {
      this.pos++;
      return this.parseRadix(16, /[0-9A-Fa-f]/);
    }
    if (/[0-9]/.test(c)) {
      const start = this.pos;
      while (/[0-9]/.test(this.peek())) this.pos++;
      return { t: "num", v: parseInt(this.text.slice(start, this.pos), 10) };
    }
    if (c === "'") {
      const ch = this.text[this.pos + 1];
      if (ch === undefined) this.fail("文字定数が途中で終わっています");
      this.pos += 2;
      if (this.peek() === "'") this.pos++;
      const code = ch.codePointAt(0)!;
      if (code > 0xff) this.fail("文字定数は 1 バイトで表せる 1 文字に限ります");
      return { t: "num", v: code };
    }
    if (isSymbolStart(c)) {
      const start = this.pos;
      while (isSymbolChar(this.peek())) this.pos++;
      return { t: "sym", name: this.text.slice(start, this.pos) };
    }
    this.fail(`式に使えない文字 "${c}" があります`);
  }
  private parseRadix(radix: number, re: RegExp): Ast {
    this.pos++; // 接頭辞
    const start = this.pos;
    while (re.test(this.peek())) this.pos++;
    if (start === this.pos) this.fail("数値の桁がありません");
    return { t: "num", v: parseInt(this.text.slice(start, this.pos), radix) };
  }
}

export function parseExpr(text: string, loc: SourceLoc): Ast {
  return new Parser(text, loc).parseAll();
}

// 式に含まれるシンボル名を列挙する
export function symbolsOf(ast: Ast, out: string[] = []): string[] {
  switch (ast.t) {
    case "sym":
      out.push(ast.name);
      break;
    case "un":
      symbolsOf(ast.a, out);
      break;
    case "bin":
      symbolsOf(ast.a, out);
      symbolsOf(ast.b, out);
      break;
    default:
      break;
  }
  return out;
}

// シンボル解決。パス 1 は未定義を incomplete な Val で返し、パス 2 は AsmError を投げる
export interface SymResolver {
  lookup(name: string, loc: SourceLoc): Val;
  here(): Val;
  // true ならシンボルの値は絶対アドレスで、アドレスに対する & / ~ なども値で計算する (パス 2。アドレス同士の乗算は incomplete のまま)。
  // 省略 (パス 1) ではアドレスを含む非線形演算は incomplete にする
  absolute?: boolean;
}

function addVal(a: Val, b: Val, sign: 1 | -1): Val {
  const rel = new Map(a.rel);
  for (const [s, c] of b.rel) rel.set(s, (rel.get(s) ?? 0) + sign * c);
  for (const [s, c] of rel) if (c === 0) rel.delete(s);
  return { value: a.value + sign * b.value, rel, incomplete: a.incomplete || b.incomplete };
}

function relEmpty(v: Val): boolean {
  for (const c of v.rel.values()) if (c !== 0) return false;
  return true;
}

function scaleVal(a: Val, k: number): Val {
  const rel = new Map<string, number>();
  for (const [s, c] of a.rel) if (c * k !== 0) rel.set(s, c * k);
  return { value: a.value * k, rel, incomplete: a.incomplete };
}

export function evalExpr(ast: Ast, r: SymResolver, loc: SourceLoc): Val {
  switch (ast.t) {
    case "num":
      return constVal(ast.v);
    case "sym":
      return r.lookup(ast.name, loc);
    case "here":
      return r.here();
    case "un": {
      const a = evalExpr(ast.a, r, loc);
      if (ast.op === "-") return scaleVal(a, -1);
      if (ast.op === "+") return a;
      // ~ はパス 1 では定数にだけ使える
      if (!relEmpty(a) && !r.absolute) return { value: 0, rel: new Map(), incomplete: true };
      return { value: ~a.value, rel: new Map(), incomplete: a.incomplete };
    }
    case "bin": {
      const a = evalExpr(ast.a, r, loc);
      const b = evalExpr(ast.b, r, loc);
      if (ast.op === "+") return addVal(a, b, 1);
      if (ast.op === "-") return addVal(a, b, -1);
      if (ast.op === "*") {
        if (relEmpty(b)) return { ...scaleVal(a, b.value), incomplete: a.incomplete || b.incomplete };
        if (relEmpty(a)) return { ...scaleVal(b, a.value), incomplete: a.incomplete || b.incomplete };
        return { value: 0, rel: new Map(), incomplete: true };
      }
      // / % & ^ | は、パス 1 では両辺が定数のときだけ、パス 2 ではアドレスの値でも計算する
      const inc = a.incomplete || b.incomplete || (!r.absolute && (!relEmpty(a) || !relEmpty(b)));
      if (inc) return { value: 0, rel: new Map(), incomplete: true };
      let v: number;
      switch (ast.op) {
        case "/":
          if (b.value === 0) throw new AsmError(loc, "0 で除算しています");
          v = Math.trunc(a.value / b.value);
          break;
        case "%":
          if (b.value === 0) throw new AsmError(loc, "0 で剰余を取っています");
          v = a.value % b.value;
          break;
        case "&":
          v = a.value & b.value;
          break;
        case "^":
          v = a.value ^ b.value;
          break;
        case "|":
          v = a.value | b.value;
          break;
        default:
          throw new AsmError(loc, `内部エラー: 未知の演算子 ${ast.op}`);
      }
      return constVal(v);
    }
  }
}
