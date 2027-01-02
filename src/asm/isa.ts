// 7T-ASM 6809 命令表
//
// オペコードは 16 進。2 バイトのものは $10xx / $11xx で表す (先頭バイトがページ切替)。
// JSR ダイレクトは $9D を使う (命令表全体の規則では同列は 9D)。

export interface MemOp {
  imm?: number; // 即値
  dir?: number; // ダイレクト
  idx?: number; // インデックス
  ext?: number; // エクステンデッド
  immSize?: 1 | 2; // 即値のバイト数
}

// インヘレント (オペランドなし)
export const INHERENT: Readonly<Record<string, number>> = {
  abx: 0x3a,
  asla: 0x48, aslb: 0x58, lsla: 0x48, lslb: 0x58,
  asra: 0x47, asrb: 0x57,
  clra: 0x4f, clrb: 0x5f,
  coma: 0x43, comb: 0x53,
  daa: 0x19,
  deca: 0x4a, decb: 0x5a,
  inca: 0x4c, incb: 0x5c,
  lsra: 0x44, lsrb: 0x54,
  mul: 0x3d,
  nega: 0x40, negb: 0x50,
  nop: 0x12,
  rola: 0x49, rolb: 0x59,
  rora: 0x46, rorb: 0x56,
  rti: 0x3b,
  rts: 0x39,
  sex: 0x1d,
  swi: 0x3f, swi2: 0x103f, swi3: 0x113f,
  sync: 0x13,
  tsta: 0x4d, tstb: 0x5d,
};

// メモリ操作 (ダイレクト / インデックス / エクステンデッド。即値あり/なしは imm の有無)
export const MEMORY: Readonly<Record<string, MemOp>> = {
  // 読み書き修飾 (即値なし)
  neg: { dir: 0x00, idx: 0x60, ext: 0x70 },
  com: { dir: 0x03, idx: 0x63, ext: 0x73 },
  lsr: { dir: 0x04, idx: 0x64, ext: 0x74 },
  ror: { dir: 0x06, idx: 0x66, ext: 0x76 },
  asr: { dir: 0x07, idx: 0x67, ext: 0x77 },
  asl: { dir: 0x08, idx: 0x68, ext: 0x78 },
  lsl: { dir: 0x08, idx: 0x68, ext: 0x78 },
  rol: { dir: 0x09, idx: 0x69, ext: 0x79 },
  dec: { dir: 0x0a, idx: 0x6a, ext: 0x7a },
  inc: { dir: 0x0c, idx: 0x6c, ext: 0x7c },
  tst: { dir: 0x0d, idx: 0x6d, ext: 0x7d },
  jmp: { dir: 0x0e, idx: 0x6e, ext: 0x7e },
  clr: { dir: 0x0f, idx: 0x6f, ext: 0x7f },
  jsr: { dir: 0x9d, idx: 0xad, ext: 0xbd },
  // A アキュムレータ (8 ビット即値)
  suba: { imm: 0x80, dir: 0x90, idx: 0xa0, ext: 0xb0, immSize: 1 },
  cmpa: { imm: 0x81, dir: 0x91, idx: 0xa1, ext: 0xb1, immSize: 1 },
  sbca: { imm: 0x82, dir: 0x92, idx: 0xa2, ext: 0xb2, immSize: 1 },
  anda: { imm: 0x84, dir: 0x94, idx: 0xa4, ext: 0xb4, immSize: 1 },
  bita: { imm: 0x85, dir: 0x95, idx: 0xa5, ext: 0xb5, immSize: 1 },
  lda:  { imm: 0x86, dir: 0x96, idx: 0xa6, ext: 0xb6, immSize: 1 },
  sta:  { dir: 0x97, idx: 0xa7, ext: 0xb7 },
  eora: { imm: 0x88, dir: 0x98, idx: 0xa8, ext: 0xb8, immSize: 1 },
  adca: { imm: 0x89, dir: 0x99, idx: 0xa9, ext: 0xb9, immSize: 1 },
  ora:  { imm: 0x8a, dir: 0x9a, idx: 0xaa, ext: 0xba, immSize: 1 },
  adda: { imm: 0x8b, dir: 0x9b, idx: 0xab, ext: 0xbb, immSize: 1 },
  // B アキュムレータ (8 ビット即値)
  subb: { imm: 0xc0, dir: 0xd0, idx: 0xe0, ext: 0xf0, immSize: 1 },
  cmpb: { imm: 0xc1, dir: 0xd1, idx: 0xe1, ext: 0xf1, immSize: 1 },
  sbcb: { imm: 0xc2, dir: 0xd2, idx: 0xe2, ext: 0xf2, immSize: 1 },
  andb: { imm: 0xc4, dir: 0xd4, idx: 0xe4, ext: 0xf4, immSize: 1 },
  bitb: { imm: 0xc5, dir: 0xd5, idx: 0xe5, ext: 0xf5, immSize: 1 },
  ldb:  { imm: 0xc6, dir: 0xd6, idx: 0xe6, ext: 0xf6, immSize: 1 },
  stb:  { dir: 0xd7, idx: 0xe7, ext: 0xf7 },
  eorb: { imm: 0xc8, dir: 0xd8, idx: 0xe8, ext: 0xf8, immSize: 1 },
  adcb: { imm: 0xc9, dir: 0xd9, idx: 0xe9, ext: 0xf9, immSize: 1 },
  orb:  { imm: 0xca, dir: 0xda, idx: 0xea, ext: 0xfa, immSize: 1 },
  addb: { imm: 0xcb, dir: 0xdb, idx: 0xeb, ext: 0xfb, immSize: 1 },
  // 16 ビット
  subd: { imm: 0x83, dir: 0x93, idx: 0xa3, ext: 0xb3, immSize: 2 },
  addd: { imm: 0xc3, dir: 0xd3, idx: 0xe3, ext: 0xf3, immSize: 2 },
  cmpx: { imm: 0x8c, dir: 0x9c, idx: 0xac, ext: 0xbc, immSize: 2 },
  ldx:  { imm: 0x8e, dir: 0x9e, idx: 0xae, ext: 0xbe, immSize: 2 },
  stx:  { dir: 0x9f, idx: 0xaf, ext: 0xbf },
  ldd:  { imm: 0xcc, dir: 0xdc, idx: 0xec, ext: 0xfc, immSize: 2 },
  std:  { dir: 0xdd, idx: 0xed, ext: 0xfd },
  ldu:  { imm: 0xce, dir: 0xde, idx: 0xee, ext: 0xfe, immSize: 2 },
  stu:  { dir: 0xdf, idx: 0xef, ext: 0xff },
  cmpd: { imm: 0x1083, dir: 0x1093, idx: 0x10a3, ext: 0x10b3, immSize: 2 },
  cmpy: { imm: 0x108c, dir: 0x109c, idx: 0x10ac, ext: 0x10bc, immSize: 2 },
  ldy:  { imm: 0x108e, dir: 0x109e, idx: 0x10ae, ext: 0x10be, immSize: 2 },
  sty:  { dir: 0x109f, idx: 0x10af, ext: 0x10bf },
  lds:  { imm: 0x10ce, dir: 0x10de, idx: 0x10ee, ext: 0x10fe, immSize: 2 },
  sts:  { dir: 0x10df, idx: 0x10ef, ext: 0x10ff },
  cmpu: { imm: 0x1183, dir: 0x1193, idx: 0x11a3, ext: 0x11b3, immSize: 2 },
  cmps: { imm: 0x118c, dir: 0x119c, idx: 0x11ac, ext: 0x11bc, immSize: 2 },
  // LEA (インデックスのみ)
  leax: { idx: 0x30 },
  leay: { idx: 0x31 },
  leas: { idx: 0x32 },
  leau: { idx: 0x33 },
};

// 8 ビット即値だけを取る命令
export const IMM8_ONLY: Readonly<Record<string, number>> = {
  andcc: 0x1c,
  orcc: 0x1a,
  cwai: 0x3c,
};

// 相対分岐 (短い形式。長い形式は lbra $16、lbsr $17、その他は $10 を前置)
export const BRANCH: Readonly<Record<string, number>> = {
  bra: 0x20, brn: 0x21, bhi: 0x22, bls: 0x23,
  bhs: 0x24, bcc: 0x24, blo: 0x25, bcs: 0x25,
  bne: 0x26, beq: 0x27, bvc: 0x28, bvs: 0x29,
  bpl: 0x2a, bmi: 0x2b, bge: 0x2c, blt: 0x2d,
  bgt: 0x2e, ble: 0x2f, bsr: 0x8d,
};

export function longBranchOpcode(mnemonicBase: string): number {
  if (mnemonicBase === "bra") return 0x16;
  if (mnemonicBase === "bsr") return 0x17;
  return 0x1000 | BRANCH[mnemonicBase]!;
}

// PSH/PUL のポストバイト
export const STACK_OPS: Readonly<Record<string, number>> = {
  pshs: 0x34, puls: 0x35, pshu: 0x36, pulu: 0x37,
};
export const PUSH_BITS: Readonly<Record<string, number>> = {
  cc: 0x01, a: 0x02, b: 0x04, dp: 0x08, x: 0x10, y: 0x20, u: 0x40, s: 0x40, pc: 0x80, d: 0x06,
};

// TFR/EXG のレジスタコード
export const TFR_OPS: Readonly<Record<string, number>> = { tfr: 0x1f, exg: 0x1e };
export const TFR_CODES: Readonly<Record<string, number>> = {
  d: 0x0, x: 0x1, y: 0x2, u: 0x3, s: 0x4, pc: 0x5, a: 0x8, b: 0x9, cc: 0xa, dp: 0xb,
};

// インデックスレジスタのポストバイト内コード (bit6-5)
export const INDEX_RR_CODE: Readonly<Record<string, number>> = { x: 0, y: 1, u: 2, s: 3 };

// オペコードをバイト列にする
export function opcodeBytes(op: number): number[] {
  return op > 0xff ? [op >> 8, op & 0xff] : [op];
}
