// 7T-ASM 行の分解とオペランドの分類
//
// 行形式 (lwasm 互換): [label] op [operand] [; comment]
//   - 1 桁目が空白でなければラベル (末尾の : は任意)。1 桁目が * または ; ならコメント行
//   - オペランドは最初の空白まで。文字定数 'c と文字列 "..." の中の空白は含める
//   - fcc / fcn は最初の文字を区切りとする文字列 (例 "ABC"、/ABC/)

import { AsmError, type SourceLoc } from "./types.ts";
import { type Ast, parseExpr } from "./expr.ts";

export interface LineParts {
  label: string | null;
  op: string | null; // 小文字化済み
  operand: string | null; // 生の文字列
}

const STRING_OPS = new Set(["fcc", "fcn"]);

export function splitLine(raw: string, loc: SourceLoc): LineParts {
  const text = raw.replace(/\r$/, "");
  const parts: LineParts = { label: null, op: null, operand: null };
  if (text.length === 0) return parts;
  const c0 = text[0]!;
  if (c0 === "*" || c0 === ";") return parts;
  let i = 0;
  if (!/\s/.test(c0)) {
    while (i < text.length && !/\s/.test(text[i]!) && text[i] !== ":") i++;
    const label = text.slice(0, i);
    if (!/^[A-Za-z_.@][A-Za-z0-9_.@$]*$/.test(label)) {
      throw new AsmError(loc, `ラベル名として使えません: "${label}"`);
    }
    parts.label = label;
    if (text[i] === ":") i++;
  }
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i >= text.length || text[i] === ";") return parts;
  let j = i;
  while (j < text.length && !/\s/.test(text[j]!)) j++;
  parts.op = text.slice(i, j).toLowerCase();
  i = j;
  while (i < text.length && /\s/.test(text[i]!)) i++;
  if (i >= text.length || text[i] === ";") return parts;
  if (STRING_OPS.has(parts.op)) {
    const delim = text[i]!;
    const end = text.indexOf(delim, i + 1);
    if (end < 0) throw new AsmError(loc, `文字列の終わりの区切り文字 ${delim} がありません`);
    parts.operand = text.slice(i, end + 1);
    return parts;
  }
  j = i;
  while (j < text.length && !/\s/.test(text[j]!)) {
    const c = text[j]!;
    if (c === "'") {
      // 文字定数 'c または 'c'
      j += 2;
      if (text[j] === "'") j++;
      continue;
    }
    if (c === '"') {
      const end = text.indexOf('"', j + 1);
      j = end < 0 ? text.length : end + 1;
      continue;
    }
    j++;
  }
  parts.operand = text.slice(i, Math.min(j, text.length));
  return parts;
}

// オペランドの分類結果
export type Force = "<" | ">" | null;

export type Operand =
  | { kind: "imm"; expr: Ast }
  | { kind: "mem"; expr: Ast; force: Force }
  | { kind: "idx"; idx: Indexed };

export interface Indexed {
  indirect: boolean;
  reg: "x" | "y" | "u" | "s" | "pc" | "pcr" | null; // null は [expr] (エクステンデッド間接)
  mode: "off" | "acc" | "inc1" | "inc2" | "dec1" | "dec2" | "extind";
  acc: "a" | "b" | "d" | null;
  expr: Ast | null; // オフセット (省略時 null)
  force: Force;
}

// 最上位 (括弧の外) のカンマで分ける
function splitTopComma(text: string, loc: SourceLoc): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (c === "'") {
      i++;
      if (text[i + 1] === "'") i++;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  if (depth !== 0) throw new AsmError(loc, `括弧が対応していません: "${text}"`);
  out.push(text.slice(start));
  return out;
}

export function splitList(text: string, loc: SourceLoc): string[] {
  return splitTopComma(text, loc).map((s) => s.trim());
}

function takeForce(text: string): { force: Force; rest: string } {
  if (text.startsWith("<")) return { force: "<", rest: text.slice(1) };
  if (text.startsWith(">")) return { force: ">", rest: text.slice(1) };
  return { force: null, rest: text };
}

const INDEX_REGS = new Set(["x", "y", "u", "s", "pc", "pcr"]);

export function parseOperand(text: string, loc: SourceLoc): Operand {
  if (text.startsWith("#")) {
    return { kind: "imm", expr: parseExpr(text.slice(1), loc) };
  }
  let indirect = false;
  let body = text;
  if (text.startsWith("[")) {
    if (!text.endsWith("]")) throw new AsmError(loc, `間接アドレッシングの ] がありません: "${text}"`);
    indirect = true;
    body = text.slice(1, -1);
  }
  const parts = splitTopComma(body, loc);
  if (parts.length === 1) {
    const { force, rest } = takeForce(parts[0]!);
    if (indirect) {
      if (force) throw new AsmError(loc, `[expr] に < > は付けられません: "${text}"`);
      return {
        kind: "idx",
        idx: { indirect: true, reg: null, mode: "extind", acc: null, expr: parseExpr(rest, loc), force: null },
      };
    }
    return { kind: "mem", expr: parseExpr(rest, loc), force };
  }
  if (parts.length !== 2) throw new AsmError(loc, `オペランドの形式が不正です: "${text}"`);
  const offText = parts[0]!;
  let regText = parts[1]!.toLowerCase();
  let mode: Indexed["mode"] = "off";
  if (regText.startsWith("--")) {
    mode = "dec2";
    regText = regText.slice(2);
  } else if (regText.startsWith("-")) {
    mode = "dec1";
    regText = regText.slice(1);
  } else if (regText.endsWith("++")) {
    mode = "inc2";
    regText = regText.slice(0, -2);
  } else if (regText.endsWith("+")) {
    mode = "inc1";
    regText = regText.slice(0, -1);
  }
  if (!INDEX_REGS.has(regText)) throw new AsmError(loc, `インデックスレジスタではありません: "${parts[1]}"`);
  const reg = regText as Indexed["reg"];
  if (mode !== "off") {
    if (offText !== "") throw new AsmError(loc, `自動増減にオフセットは付けられません: "${text}"`);
    if (reg === "pc" || reg === "pcr") throw new AsmError(loc, `PC に自動増減は使えません: "${text}"`);
    if (indirect && (mode === "inc1" || mode === "dec1")) {
      throw new AsmError(loc, `間接アドレッシングで 1 バイトの自動増減は使えません: "${text}"`);
    }
    return { kind: "idx", idx: { indirect, reg, mode, acc: null, expr: null, force: null } };
  }
  const accText = offText.toLowerCase();
  if (accText === "a" || accText === "b" || accText === "d") {
    if (reg === "pc" || reg === "pcr") throw new AsmError(loc, `アキュムレータオフセットは PC に使えません: "${text}"`);
    return { kind: "idx", idx: { indirect, reg, mode: "acc", acc: accText, expr: null, force: null } };
  }
  const { force, rest } = takeForce(offText);
  if (rest === "") {
    if (force) throw new AsmError(loc, `オフセットがありません: "${text}"`);
    if (reg === "pc" || reg === "pcr") throw new AsmError(loc, `PC 相対にはオフセットが要ります: "${text}"`);
    return { kind: "idx", idx: { indirect, reg, mode: "off", acc: null, expr: null, force: null } };
  }
  return { kind: "idx", idx: { indirect, reg, mode: "off", acc: null, expr: parseExpr(rest, loc), force } };
}
