// parser.ts — 手書き再帰下降構文解析。文と式、音・時間・
//             グラフィックス・画面の文
//
// 式の優先順位 (高い順):
//   ( ) → ^ → 単項 - → * / → \ → MOD → + - → 比較 → NOT → AND → OR → XOR → EQV → IMP

import { fail, type Pos } from '../errors.ts';
import { AV_KEYWORDS } from '../lexer/tokens.ts';
import { FltOverflow, parseNumber } from '../float/decimal.ts';
import type { Target as Machine } from '../lexer/lexer.ts';
import type { Token } from '../lexer/tokens.ts';
import type { AvWord, BinOp, DataItem, EvMode, Expr, GfxFunc, Line, PrintItem, Program, Stmt, Suffix, Target, VarRef, Warning } from './ast.ts';

/** まだ受け付けない文 */
export const N3_STMTS = new Set(['OPEN', 'CLOSE',
  'ERASE', 'MOTOR', 'OUT', 'WAIT', 'CALL', 'EXEC', 'LSET', 'RSET', 'FIELD',
  'LPRINT', 'TAPE', 'VIEW', 'WINDOW']);
/** グラフィックの機能の綴り → ファンクションコード */
const GFX_FUNCS: Record<string, GfxFunc> = { PSET: 0, PRESET: 1, OR: 2, AND: 3, XOR: 4 };
/** 7T-BASIC 3.1 が実行時に誤りとする綴りの警告 */
const RTERR_NOTE = 'インタプリタが実行時に誤りとする綴りなので、その文を実行したときの誤りとして生成します';
export const DELETED_STMTS = new Set(['LOAD', 'SAVE', 'MERGE', 'KILL', 'NAME', 'FILES', 'RUN', 'CHAIN',
  'COMMON', 'CONT', 'TRON', 'TROFF', 'LIST', 'LLIST', 'NEW', 'DELETE', 'RENUM', 'AUTO', 'EDIT']);
/** 引数の無い形で書ける関数 (式の中で `(` が続かなくてよい) */
const NULLARY_FUNCS = ['ERR', 'ERL', 'CSRLIN', 'TIME$', 'DATE$', 'INKEY$', 'RND'];

export class Parser {
  private readonly toks: Token[];
  private i = 0;
  private readonly warnings: Warning[] = [];
  private elseCount = 0;          // 生成中の行で読み終えた ELSE の数 (次の ELSE 節の番号)

  private readonly target: Machine;
  private readonly strict: boolean;

  constructor(toks: Token[], opts: { target?: Machine; strict?: boolean } = {}) {
    this.target = opts.target ?? 'fm7';
    this.strict = opts.strict ?? false;
    this.toks = toks;
  }

  // ---- 字句の取り扱い ----
  private peek(off = 0): Token {
    return this.toks[Math.min(this.i + off, this.toks.length - 1)] as Token;
  }
  private next(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.i++;
    return t;
  }
  private isKw(name: string, off = 0): boolean {
    const t = this.peek(off);
    return t.kind === 'keyword' && t.text === name;
  }
  private isOp(op: string, off = 0): boolean {
    const t = this.peek(off);
    return t.kind === 'op' && t.text === op;
  }
  private acceptKw(name: string): boolean {
    if (this.isKw(name)) { this.next(); return true; }
    return false;
  }
  private acceptOp(op: string): boolean {
    if (this.isOp(op)) { this.next(); return true; }
    return false;
  }
  private expectOp(op: string): void {
    if (!this.acceptOp(op)) fail(`'${op}' が必要です`, this.peek().pos);
  }
  private expectKw(name: string): void {
    if (!this.acceptKw(name)) fail(`${name} が必要です`, this.peek().pos);
  }
  private atStmtEnd(): boolean {
    const t = this.peek();
    return t.kind === 'eol' || t.kind === 'eof' || (t.kind === 'op' && t.text === ':') || (t.kind === 'keyword' && t.text === 'ELSE');
  }

  // ---- プログラム ----
  parseProgram(): Program {
    const lines: Line[] = [];
    while (this.peek().kind !== 'eof') {
      if (this.peek().kind === 'eol') { this.next(); continue; }
      lines.push(this.parseLine());
    }
    return { lines, warnings: this.warnings };
  }

  private parseLine(): Line {
    const pos = this.peek().pos;
    let lineNo: number | null = null;
    let label: string | null = null;
    if (this.peek().kind === 'number' && this.peek().pos.col === 1) {
      const t = this.next();
      if (t.isFloat || t.value < 0 || t.value > 65529) fail('行番号は 0〜65529 の整数です', t.pos);
      lineNo = t.value;
    }
    if (this.peek().kind === 'label') label = this.next().text;
    // 範囲を超える数の定数: 7T-BASIC 3.1 と同じく、その行に入ると文を 1 つも実行せずに Overflow になり、RESUME NEXT も
    // 同じ行へ戻る。ERROR 6 と、行番号かラベルがあれば自分の行への GOTO に置き換える
    for (let k = this.i; this.toks[k]?.kind !== 'eol' && this.toks[k]?.kind !== 'eof'; k++) {
      const t = this.toks[k] as Token;
      if (t.kind !== 'number' || t.text.endsWith('%')) continue;
      if (t.text.startsWith('&')) continue;
      try { parseNumber(t.text.toUpperCase(), 0); } catch (x) {
        if (!(x instanceof FltOverflow)) throw x;
        while (this.peek().kind !== 'eol' && this.peek().kind !== 'eof') this.next();
        if (this.peek().kind === 'eol') this.next();
        const stmts: Stmt[] = [{ k: 'error', e: { k: 'num', value: 6, isFloat: false, dbl: false, text: '6', pos: t.pos }, pos: t.pos }];
        const self = lineNo !== null ? String(lineNo) : label !== null ? `@${label}` : null;
        if (self !== null) stmts.push({ k: 'goto', target: self, pos: t.pos });
        return { lineNo, label, stmts, elseSegs: [], pos };
      }
    }
    this.elseCount = 0;
    const stmts = this.parseStmtList();
    // ELSE 節は行に属する (どの IF の ELSE かは位置で決まる。IF.elseSeg)
    const elseSegs: Stmt[][] = [];
    while (this.acceptKw('ELSE')) {
      this.elseCount++;
      elseSegs.push(this.parseBranch());
    }
    const t = this.peek();
    if (t.kind !== 'eol' && t.kind !== 'eof') fail('Syntax Error (文の終わりに余分な字句があります)', t.pos);
    if (t.kind === 'eol') this.next();
    return { lineNo, label, stmts, elseSegs, pos };
  }

  /** `:` 区切りの文並び。行末または ELSE で止まる */
  private parseStmtList(): Stmt[] {
    const stmts: Stmt[] = [];
    for (;;) {
      while (this.acceptOp(':')) { /* 空文 */ }
      if (this.atStmtEnd()) break;
      stmts.push(this.parseStmt());
      if (!this.isOp(':')) break;
    }
    return stmts;
  }

  // ---- 文 ----
  private parseStmt(): Stmt {
    const t = this.peek();
    const pos = t.pos;
    if (t.kind === 'ident') {
      if (this.target === 'fm7') this.checkAvForm(t);
      return this.parseLet(false);
    }
    if (t.kind !== 'keyword') fail('Syntax Error', pos);
    switch (t.text) {
      case 'REM': this.next(); return { k: 'rem', pos };
      case 'LET': this.next(); return this.parseLet(true);
      case 'PRINT': this.next(); return this.parsePrint(pos);
      case 'INPUT': this.next(); return this.parseInput(pos);
      case 'LINE':
        // LINE INPUTとグラフィックの LINE
        this.next();
        if (this.acceptKw('INPUT')) return this.parseLineInput(pos);
        return this.parseGfxLine(pos);
      case 'IF': this.next(); return this.parseIf(pos);
      case 'GOTO':
      case 'GOSUB': {
        // 行番号の後の余分な字句 (GOTO 1 00): 7T-BASIC 3.1 は行番号までを読んで飛ぶ
        this.next();
        const target = this.parseTarget();
        const junk = !this.atStmtEnd();
        while (!this.atStmtEnd()) this.next();
        return { k: t.text === 'GOTO' ? 'goto' : 'gosub', target, junk, pos };
      }
      case 'RETURN':
        // RETURN [行番号]
        this.next();
        return { k: 'return', target: this.atStmtEnd() ? null : this.parseTarget(), pos };
      case 'FOR': this.next(); return this.parseFor(pos);
      case 'NEXT': this.next(); return this.parseNext(pos);
      case 'ON': this.next(); return this.parseOn(pos);
      case 'DIM': this.next(); return this.parseDim(pos);
      case 'DEFINT': this.next(); return this.parseDefType('INT', pos);
      case 'DEFSNG': this.next(); return this.parseDefType('SNG', pos);
      case 'DEFDBL': this.next(); return this.parseDefType('DBL', pos);
      case 'DEFSTR': this.next(); return this.parseDefType('STR', pos);
      case 'DEF': this.next(); return this.parseDefFn(pos);
      case 'END': this.next(); return { k: 'end', pos };
      case 'STOP': this.next(); return { k: 'stop', pos };
      case 'CLS': this.next(); return { k: 'cls', pos };
      case 'WHILE': this.next(); return { k: 'while', cond: this.parseExpr(), pos };
      case 'WEND': this.next(); return { k: 'wend', pos };
      case 'DATA': this.next(); return this.parseData(pos);
      case 'READ': {
        this.next();
        const vars: VarRef[] = [];
        do { vars.push(this.parseVarRef()); } while (this.acceptOp(','));
        return { k: 'read', vars, pos };
      }
      case 'RESTORE': {
        this.next();
        const target = this.atStmtEnd() ? null : this.parseTarget();
        return { k: 'restore', target, pos };
      }
      case 'ERROR': this.next(); return { k: 'error', e: this.parseExpr(), pos };
      case 'RESUME': this.next(); return this.parseResume(pos);
      case 'SWAP': {
        this.next();
        const a = this.parseVarRef();
        this.expectOp(',');
        const b = this.parseVarRef();
        return { k: 'swap', a, b, pos };
      }
      case 'MID$': this.next(); return this.parseMidSet(pos);
      case 'BEEP': this.next(); return { k: 'beep', pos };
      case 'SOUND': {
        this.next();
        const r = this.parseExpr();
        this.expectOp(',');
        return { k: 'sound', r, d: this.parseExpr(), pos };
      }
      case 'PLAY': this.next(); return this.parsePlay(pos);
      case 'TIME$': case 'DATE$': {
        this.next();
        this.expectOp('=');
        const e = this.parseExpr();
        return t.text === 'TIME$' ? { k: 'timeset', e, pos } : { k: 'dateset', e, pos };
      }
      case 'TIME': {
        // TIME ON|OFF|STOP ／ TIME "hh:mm:ss"
        this.next();
        const mode = this.acceptMode();
        if (mode) return { k: 'evctl', ev: 'TIME', n: null, mode, pos };
        return { k: 'alarm', e: this.parseExpr(), pos };
      }
      case 'INTERVAL': this.next(); return this.parseInterval(pos);
      case 'KEY': this.next(); return this.parseKey(pos);
      case 'LOCATE': this.next(); return this.parseLocate(pos);
      case 'WIDTH': {
        this.next();
        const c = this.optArg();
        const l = this.acceptOp(',') ? this.optArg() : null;
        return { k: 'width', c, l, pos };
      }
      case 'CONSOLE': {
        this.next();
        const args: (Expr | null)[] = [this.optArg()];
        while (args.length < 4 && this.acceptOp(',')) args.push(this.optArg());
        if (this.isOp(',')) fail('Syntax Error (CONSOLE の引数は 4 個までです)', this.peek().pos);
        return { k: 'console', args, pos };
      }
      case 'COLOR': {
        this.next();
        if (this.acceptOp('=')) {
          // COLOR = (パレット, カラー)
          this.expectOp('(');
          const p = this.parseExpr();
          this.expectOp(',');
          const c = this.parseExpr();
          this.expectOp(')');
          return { k: 'palette', p, c, pos };
        }
        const f = this.optArg();
        const b = this.acceptOp(',') ? this.optArg() : null;
        return { k: 'color', f, b, pos };
      }
      case 'FMREG': this.next(); return this.parseAv('FMREG', 2, 2, pos);
      case 'FM': this.next(); return this.parseAv('FM', 4, 4, pos);
      case 'PALETTE': this.next(); return this.parseAv('PALETTE', 4, 4, pos);
      case 'PAGE': this.next(); return this.parseAv('PAGE', 2, 2, pos);
      case 'SCROLL': this.next(); return this.parseAv('SCROLL', 2, 3, pos);
      case 'ALU': this.next(); return this.parseAv('ALU', 3, 3, pos);
      case 'ALINE': this.next(); return this.parseAv('ALINE', 4, 5, pos);
      case 'SCREEN': {
        this.next();
        if (this.isOp('@')) {
          if (this.target !== 'fm77av') fail('SCREEN@ は #target fm77av の語です', pos);
          this.next();
          return this.parseAv('SCREEN@', 1, 1, pos);
        }
        const w = this.optArg();
        const d = this.acceptOp(',') ? this.optArg() : null;
        if (this.isOp(',')) fail('Syntax Error (SCREEN の引数は 2 個までです)', this.peek().pos);
        return { k: 'screen', w, d, pos };
      }
      case 'POKE': {
        this.next();
        const a = this.parseExpr();
        this.expectOp(',');
        return { k: 'poke', a, v: this.parseExpr(), pos };
      }
      case 'PSET': case 'PRESET': this.next(); return this.parsePset(t.text === 'PRESET', pos);
      case 'CONNECT': {
        this.next();
        const pts: [Expr, Expr][] = [this.parsePoint()];
        while (this.acceptOp('-')) pts.push(this.parsePoint());
        if (pts.length < 2) fail('CONNECT には点が 2 個以上必要です', pos);
        return { k: 'connect', pts, pos };
      }
      case 'CIRCLE': this.next(); return this.parseCircle(pos);
      case 'PAINT': {
        this.next();
        const [x, y] = this.parsePoint();
        let p: Expr | null = null;
        const borders: Expr[] = [];
        if (this.acceptOp(',')) {
          p = this.optArg();
          while (this.acceptOp(',')) borders.push(this.parseExpr());
        }
        return { k: 'paint', x, y, p, borders, pos };
      }
      case 'SYMBOL': this.next(); return this.parseSymbol(pos);
      case 'GCURSOR': this.next(); return this.parseGcursor(pos);
      case 'GET': case 'PUT': this.next(); return this.parseGetPut(t.text === 'PUT', pos);
      case 'RANDOMIZE': this.next(); return { k: 'randomize', e: this.atStmtEnd() ? null : this.parseExpr(), pos };
      case 'CLEAR': {
        this.next();
        if (this.atStmtEnd()) return { k: 'clear', size: null, top: null, bare: true, pos };
        const size = this.isOp(',') ? null : this.parseExpr();
        const top = this.acceptOp(',') && !this.atStmtEnd() ? this.parseExpr() : null;
        return { k: 'clear', size, top, bare: false, pos };
      }
      default:
        if (DELETED_STMTS.has(t.text)) fail(`${t.text} はコンパイルするプログラムでは使えません`, pos);
        if (N3_STMTS.has(t.text)) fail(`${t.text} はコンパイラではまだ使えません`, pos);
        fail(`Syntax Error (${t.text})`, pos);
    }
  }

  private parseVarRef(): VarRef {
    const t = this.next();
    if (t.kind !== 'ident') fail('変数名が必要です', t.pos);
    // `#target fm7` の STICK( / STRIG( は 7T-BASIC 3.1 では配列なので、文の先頭でも式の中でも警告 (#strict でエラー) にして通す
    if (this.target === 'fm7' && t.suffix === '' && (t.text === 'STICK' || t.text === 'STRIG') && this.isOp('(')) {
      const hint = `${t.text} は #target fm77av の語です`;
      if (this.strict) fail(hint, t.pos);
      this.warn(`${hint} (#target fm7 では配列として扱います)`, t.pos);
    }
    const ref: VarRef = { name: t.text.slice(0, 16), suffix: t.suffix, args: null, pos: t.pos };
    if (this.acceptOp('(')) {
      const args: Expr[] = [];
      do { args.push(this.parseExpr()); } while (this.acceptOp(','));
      this.expectOp(')');
      ref.args = args;
    }
    return ref;
  }

  /** AV 拡張の文の引数 (min〜max 個。省いた引数は null で max 個に揃える) */
  private parseAv(word: AvWord, min: number, max: number, pos: Pos): Stmt {
    const args: (Expr | null)[] = [this.parseExpr()];
    while (this.acceptOp(',')) {
      if (args.length === max) fail(`Syntax Error (${word} の引数は ${max} 個までです)`, this.peek().pos);
      args.push(this.parseExpr());
    }
    if (args.length < min) fail(`Syntax Error (${word} の引数は ${min} 個以上です)`, pos);
    while (args.length < max) args.push(null);
    return { k: 'av', word, args, pos };
  }

  /**
   * `#target fm7` で文の先頭に AV の形を書いたときの診断。
   * 代入にならない形 (PALETTE 1,2,3,4 など) は 7T-BASIC 3.1 でも誤りなので、理由の分かるコンパイルエラーにする。
   * STICK( / STRIG( の警告は式の中でも出すので parseVarRef、parseDim、parseGetPut にある
   */
  private checkAvForm(t: Token): void {
    if (t.suffix !== '' || !AV_KEYWORDS.includes(t.text)) return;
    if (!this.isOp('=', 1) && !this.isOp('(', 1)) fail(`${t.text} は #target fm77av の語です`, t.pos);
  }

  private parseLet(hadLet: boolean): Stmt {
    const pos = this.peek().pos;
    const target = this.parseVarRef();
    if (!this.acceptOp('=')) fail(hadLet ? "'=' が必要です" : 'Syntax Error (代入の = がありません)', this.peek().pos);
    const e = this.parseExpr();
    return { k: 'let', target, e, pos };
  }

  private parsePrint(pos: Pos): Stmt {
    const items: PrintItem[] = [];
    let using: Expr | null = null;
    if (this.acceptKw('USING')) {
      // PRINT USING "書式";式[{;|,}式...]。書式の後は `;` (`,` も受ける)
      using = this.parseExpr();
      // 値の無い PRINT USING "書式"; は書式をそのまま出す
      if (!this.acceptOp(';') && !this.acceptOp(',')) fail("PRINT USING の書式の後には ';' か ',' が必要です", this.peek().pos);
    }
    while (!this.atStmtEnd()) {
      if (this.acceptOp(';')) { items.push({ k: 'semi' }); continue; }
      if (this.acceptOp(',')) { items.push({ k: 'zone' }); continue; }
      if (this.isKw('TAB') || this.isKw('SPC')) {
        if (using) fail('PRINT USING では TAB / SPC は使えません', this.peek().pos);
        const kw = this.next().text;
        this.expectOp('(');
        const e = this.parseExpr();
        this.expectOp(')');
        items.push({ k: kw === 'TAB' ? 'tab' : 'spc', e });
        continue;
      }
      items.push({ k: 'expr', e: this.parseExpr() });
    }
    const eol = this.peek();
    const quote = eol.kind === 'eol' && eol.quote === true;
    if (quote) { this.warn(`PRINT の後の ': ${RTERR_NOTE}`, pos); items.push({ k: 'semi' }); }   // 改行しないで誤りになる
    return { k: 'print', using, items, quote, pos };
  }

  private parseInput(pos: Pos): Stmt {
    this.acceptOp(';');                     // INPUT; (改行の抑止) は受理して無視する
    let prompt: string | null = null;
    let promptSep: ';' | ',' | null = null;
    if (this.peek().kind === 'string') {
      prompt = this.next().text;
      if (this.acceptOp(';')) promptSep = ';';
      else if (this.acceptOp(',')) promptSep = ',';
      else fail("プロンプトの後には ';' か ',' が必要です", this.peek().pos);
    }
    const vars: VarRef[] = [];
    do { vars.push(this.parseVarRef()); } while (this.acceptOp(','));
    return { k: 'input', prompt, promptSep, vars, pos };
  }

  /** LINE INPUT [;] ["プロンプト"{;|,}] 文字列変数。`?` は付けない */
  private parseLineInput(pos: Pos): Stmt {
    this.acceptOp(';');
    let prompt: string | null = null;
    if (this.peek().kind === 'string') {
      prompt = this.next().text;
      if (!this.acceptOp(';') && !this.acceptOp(',')) fail("プロンプトの後には ';' か ',' が必要です", this.peek().pos);
    }
    const v = this.parseVarRef();
    if (!this.atStmtEnd()) fail('LINE INPUT の変数は 1 つです', this.peek().pos);
    return { k: 'lineinput', prompt, v, pos };
  }

  private parseTarget(): Target {
    const t = this.next();
    if (t.kind === 'number' && !t.isFloat) return String(t.value);
    if (t.kind === 'label') return '@' + t.text;
    if (t.kind === 'op' && t.text === '@') {
      // 飛び先のラベル @名前
      const n = this.next();
      if (n.kind !== 'ident' || n.suffix !== '' || n.pos.col !== t.pos.col + 1) fail('ラベルは @名前 の形で書きます', t.pos);
      return '@' + n.text;
    }
    fail('行番号が必要です', t.pos);
  }

  private parseIf(pos: Pos): Stmt {
    const cond = this.parseExpr();
    let thenStmts: Stmt[];
    if (this.acceptKw('GOTO')) {
      thenStmts = [{ k: 'goto', target: this.parseTarget(), pos: this.peek().pos }];
    } else {
      this.expectKw('THEN');
      thenStmts = this.parseBranch();
    }
    // 偽のときは IF より後ろで最初の ELSE の節へ (入れ子の IF の ELSE でも同じ)。
    // ELSE は読まずに残し、行の終わりで parseLine が節として読む
    const elseSeg = this.isKw('ELSE') ? this.elseCount : null;
    return { k: 'if', cond, then: thenStmts, elseSeg, pos };
  }

  /** THEN / ELSE の直後: 行番号だけ、または文並び */
  private parseBranch(): Stmt[] {
    const t = this.peek();
    if ((t.kind === 'number' && !t.isFloat) || t.kind === 'label') {
      const target = this.parseTarget();
      const junk = !this.atStmtEnd();
      while (!this.atStmtEnd()) this.next();
      return [{ k: 'goto', target, junk, pos: t.pos }];
    }
    return this.parseStmtList();
  }

  private parseFor(pos: Pos): Stmt {
    const v = this.parseVarRef();
    if (v.args) fail('FOR の制御変数は単純変数です', v.pos);
    this.expectOp('=');
    const from = this.parseExpr();
    this.expectKw('TO');
    const to = this.parseExpr();
    let step: Expr | null = null;
    if (this.acceptKw('STEP')) step = this.parseExpr();
    return { k: 'for', v, from, to, step, pos };
  }

  private parseNext(pos: Pos): Stmt {
    const vars: VarRef[] = [];
    if (!this.atStmtEnd()) {
      do { vars.push(this.parseVarRef()); } while (this.acceptOp(','));
    }
    return { k: 'next', vars, pos };
  }

  private parseOn(pos: Pos): Stmt {
    // ON INTERVAL / ON TIME (ON TIME$) / ON KEY(n) GOSUB 行番号
    if (this.isKw('INTERVAL') || this.isKw('TIME') || this.isKw('TIME$') || this.isKw('KEY')) {
      const kw = this.next().text;
      const ev = kw === 'INTERVAL' ? 'INTERVAL' : kw === 'KEY' ? 'KEY' : 'TIME';
      let n: Expr | null = null;
      if (ev === 'KEY') {
        this.expectOp('(');
        n = this.parseExpr();
        this.expectOp(')');
      }
      if (this.acceptKw('GOSUB')) return { k: 'onevent', ev, n, target: this.parseTarget(), pos };
      if (ev === 'INTERVAL' && this.acceptKw('GOTO')) {
        // ON INTERVAL GOTO は 7T-BASIC 3.1 が実行時に Syntax Error とする
        do { this.parseTarget(); } while (this.acceptOp(','));
        this.warn(`ON INTERVAL GOTO: ${RTERR_NOTE}`, pos);
        return { k: 'rterr', err: 'ERR_SYNTAX', what: 'ON INTERVAL GOTO', pos };
      }
      fail(`Syntax Error (ON ${kw}${n ? '(n)' : ''} の後には GOSUB が必要です)`, this.peek().pos);
    }
    if (this.acceptKw('ERROR')) {
      // ON ERROR GOTO 行番号 | 0
      this.expectKw('GOTO');
      const t = this.peek();
      if (t.kind === 'number' && !t.isFloat && t.value === 0) { this.next(); return { k: 'onerror', target: null, pos }; }
      return { k: 'onerror', target: this.parseTarget(), pos };
    }
    const e = this.parseExpr();
    let kind: 'goto' | 'gosub';
    if (this.acceptKw('GOTO')) kind = 'goto';
    else if (this.acceptKw('GOSUB')) kind = 'gosub';
    else fail('ON 式 の後には GOTO か GOSUB が必要です', this.peek().pos);
    const targets: Target[] = [];
    do { targets.push(this.parseTarget()); } while (this.acceptOp(','));
    const junk = !this.atStmtEnd();
    while (!this.atStmtEnd()) this.next();
    return { k: 'on', e, kind, targets, junk, pos };
  }

  /** RESUME [0 | NEXT | 行番号] */
  private parseResume(pos: Pos): Stmt {
    if (this.atStmtEnd()) return { k: 'resume', mode: 'same', target: null, pos };
    if (this.acceptKw('NEXT')) return { k: 'resume', mode: 'next', target: null, pos };
    const t = this.peek();
    if (t.kind === 'number' && !t.isFloat && t.value === 0) { this.next(); return { k: 'resume', mode: 'same', target: null, pos }; }
    return { k: 'resume', mode: 'line', target: this.parseTarget(), pos };
  }

  private parseDim(pos: Pos): Stmt {
    const arrays: { name: string; suffix: Suffix; dims: number[]; pos: Pos }[] = [];
    do {
      const t = this.next();
      if (t.kind !== 'ident') fail('DIM には配列名が必要です', t.pos);
      // `#target fm7` の STICK / STRIG は 7T-BASIC 3.1 では配列名なので、parseVarRef と同じ警告 (#strict でエラー) にして通す
      if (this.target === 'fm7' && t.suffix === '' && (t.text === 'STICK' || t.text === 'STRIG')) {
        const hint = `${t.text} は #target fm77av の語です`;
        if (this.strict) fail(hint, t.pos);
        this.warn(`${hint} (#target fm7 では配列として扱います)`, t.pos);
      }
      this.expectOp('(');
      const dims: number[] = [];
      do {
        const e = this.parseExpr();
        const v = constInt(e);
        if (v === null) fail('DIM の添字はコンパイル時に決まる定数です', e.pos);
        if (v < 0 || v > 32767) fail('Subscript Out Of Range (DIM の上限)', e.pos);
        dims.push(v);
      } while (this.acceptOp(','));
      this.expectOp(')');
      arrays.push({ name: t.text.slice(0, 16), suffix: t.suffix, dims, pos: t.pos });
    } while (this.acceptOp(','));
    return { k: 'dim', arrays, pos };
  }

  private parseDefType(type: 'INT' | 'SNG' | 'DBL' | 'STR', pos: Pos): Stmt {
    const letters: string[] = [];
    do {
      const a = this.next();
      if (a.kind !== 'ident' || a.text.length !== 1 || a.suffix !== '') fail(`DEF${type} には英字 1 字または 英字-英字 を書きます`, a.pos);
      let last = a.text;
      if (this.acceptOp('-')) {
        const b = this.next();
        if (b.kind !== 'ident' || b.text.length !== 1 || b.suffix !== '') fail('範囲の右側に英字が必要です', b.pos);
        if (b.text < a.text) fail('Syntax Error (範囲の順序が逆です)', b.pos);
        last = b.text;
      }
      for (let c = a.text.charCodeAt(0); c <= last.charCodeAt(0); c++) letters.push(String.fromCharCode(c));
    } while (this.acceptOp(','));
    return { k: 'deftype', type, letters, pos };
  }

  /** DEF FN名[$](仮引数[,...]) = 式。`DEFFNA(X)` のように詰めた書き方も字句解析が DEF / FN に分ける */
  private parseDefFn(pos: Pos): Stmt {
    if (!this.acceptKw('FN')) fail('DEF の後には FN (DEF FN) が必要です', this.peek().pos);
    const nameTok = this.next();
    if (nameTok.kind !== 'ident') fail('DEF FN の関数名が必要です', nameTok.pos);
    const params: VarRef[] = [];
    if (this.acceptOp('(')) {
      do {
        const p = this.next();
        if (p.kind !== 'ident') fail('DEF FN の仮引数は変数名です', p.pos);
        params.push({ name: p.text.slice(0, 16), suffix: p.suffix, args: null, pos: p.pos });
      } while (this.acceptOp(','));
      this.expectOp(')');
    }
    this.expectOp('=');
    const body = this.parseExpr();
    return { k: 'deffn', name: nameTok.text.slice(0, 16), suffix: nameTok.suffix, params, body, pos };
  }

  /** MID$(文字列変数, 開始[, 長さ]) = 文字列式 */
  private parseMidSet(pos: Pos): Stmt {
    this.expectOp('(');
    const v = this.parseVarRef();
    this.expectOp(',');
    const m = this.parseExpr();
    let n: Expr | null = null;
    if (this.acceptOp(',')) n = this.parseExpr();
    this.expectOp(')');
    this.expectOp('=');
    const e = this.parseExpr();
    return { k: 'midset', v, m, n, e, pos };
  }

  /** DATA の生テキストを値に分ける。引用符は区切り記号で値に入らない。引用符なしは前後の空白を落とす */
  private parseData(pos: Pos): Stmt {
    const t = this.peek();
    const raw = t.kind === 'data' ? (this.next().text) : '';
    return { k: 'data', items: splitDataItems(raw), pos };
  }

  // ---- 文 ----
  private warn(message: string, pos: Pos): void {
    this.warnings.push({ message, pos });
  }

  /** 引数の位置で文や引数が尽きていれば省略 (null)、そうでなければ式 */
  private optArg(): Expr | null {
    if (this.atStmtEnd() || this.isOp(',') || this.isOp(')')) return null;
    return this.parseExpr();
  }

  /** ON / OFF / STOP (OFF は予約語ではないので名前として現れる) */
  private acceptMode(): EvMode | null {
    const t = this.peek();
    if (t.kind === 'keyword' && (t.text === 'ON' || t.text === 'STOP')) { this.next(); return t.text; }
    if (t.kind === 'ident' && t.text === 'OFF' && t.suffix === '') { this.next(); return 'OFF'; }
    return null;
  }

  /** 機能の綴り (PSET / PRESET / OR / AND / XOR) があれば読む */
  private acceptGfxFunc(): GfxFunc | null {
    const t = this.peek();
    if (t.kind !== 'keyword') return null;
    const f = GFX_FUNCS[t.text];
    if (f === undefined) return null;
    this.next();
    return f;
  }
  private expectGfxFunc(): GfxFunc {
    const f = this.acceptGfxFunc();
    if (f === null) fail('Syntax Error (機能は PSET / PRESET / AND / OR / XOR です)', this.peek().pos);
    return f;
  }

  /** 修飾なしの名前 (CIRCLE の F / N、LINE の B / BF、GET@ の G) */
  private acceptWord(...words: string[]): string | null {
    const t = this.peek();
    if (t.kind === 'ident' && t.suffix === '' && words.includes(t.text)) { this.next(); return t.text; }
    return null;
  }

  /** (x, y) */
  private parsePoint(): [Expr, Expr] {
    this.expectOp('(');
    const x = this.parseExpr();
    this.expectOp(',');
    const y = this.parseExpr();
    this.expectOp(')');
    return [x, y];
  }

  /** PLAY a$[, b$[, c$]]。省略した声は null */
  private parsePlay(pos: Pos): Stmt {
    const voices: (Expr | null)[] = [this.optArg()];
    while (this.acceptOp(',')) {
      if (voices.length >= 3) fail('Syntax Error (PLAY は 3 声までです)', this.peek().pos);
      voices.push(this.optArg());
    }
    if (voices.every((v) => v === null)) fail('Missing Operand (PLAY には MML の文字列が必要です)', pos);
    return { k: 'play', voices, pos };
  }

  /** INTERVAL 式 ／ ON ／ OFF ／ STOP。引数なし・2 個以上は 7T-BASIC 3.1 と同じく実行時の誤り */
  private parseInterval(pos: Pos): Stmt {
    if (this.atStmtEnd()) {
      this.warn(`INTERVAL (引数なし): ${RTERR_NOTE}`, pos);
      return { k: 'rterr', err: 'ERR_OPERAND', what: 'INTERVAL', pos };
    }
    const mode = this.acceptMode();
    if (mode) return { k: 'evctl', ev: 'INTERVAL', n: null, mode, pos };
    const e = this.parseExpr();
    if (this.isOp(',')) {
      while (this.acceptOp(',')) this.parseExpr();
      this.warn(`INTERVAL n,m: ${RTERR_NOTE}`, pos);
      return { k: 'rterr', err: 'ERR_SYNTAX', what: 'INTERVAL n,m', pos };
    }
    return { k: 'interval', e, pos };
  }

  /** KEY n,s$ ／ KEY LIST ／ KEY(n) ON|OFF|STOP。KEY ON / KEY OFF は実行時の Syntax Error */
  private parseKey(pos: Pos): Stmt {
    if (this.acceptKw('LIST')) return { k: 'keylist', pos };
    if (this.isOp('(')) {
      this.next();
      const n = this.parseExpr();
      this.expectOp(')');
      const mode = this.acceptMode();
      if (!mode) fail('Syntax Error (KEY(n) の後には ON / OFF / STOP が必要です)', this.peek().pos);
      return { k: 'evctl', ev: 'KEY', n, mode, pos };
    }
    const save = this.i;
    const mode = this.acceptMode();
    if (mode === 'ON' || mode === 'OFF') {
      if (this.atStmtEnd()) {
        this.warn(`KEY ${mode}: ${RTERR_NOTE}`, pos);
        return { k: 'rterr', err: 'ERR_SYNTAX', what: `KEY ${mode}`, pos };
      }
    }
    this.i = save;
    const n = this.parseExpr();
    this.expectOp(',');
    return { k: 'keydef', n, e: this.parseExpr(), pos };
  }

  /** LOCATE X,Y[,S]。X・Y は省略できない */
  private parseLocate(pos: Pos): Stmt {
    if (this.atStmtEnd()) fail('Missing Operand (LOCATE には X と Y が必要です)', pos);
    if (this.isOp(',')) fail('Syntax Error (LOCATE の X は省略できません)', this.peek().pos);
    const x = this.parseExpr();
    this.expectOp(',');
    if (this.atStmtEnd()) fail('Missing Operand (LOCATE には Y が必要です)', this.peek().pos);
    if (this.isOp(',')) fail('Syntax Error (LOCATE の Y は省略できません)', this.peek().pos);
    const y = this.parseExpr();
    let s: Expr | null = null;
    if (this.acceptOp(',')) {
      if (this.atStmtEnd()) fail('Missing Operand (LOCATE の S がありません)', this.peek().pos);
      s = this.parseExpr();
    }
    return { k: 'locate', x, y, s, pos };
  }

  /** PSET / PRESET (X,Y[,パレットコード][,機能]) */
  private parsePset(reset: boolean, pos: Pos): Stmt {
    this.expectOp('(');
    const x = this.parseExpr();
    this.expectOp(',');
    const y = this.parseExpr();
    let c: Expr | null = null;
    let f: GfxFunc | null = null;
    if (this.acceptOp(',')) {
      f = this.acceptGfxFunc();
      if (f === null) {
        c = this.optArg();
        if (this.acceptOp(',')) f = this.expectGfxFunc();
      }
    }
    this.expectOp(')');
    // 色と機能は閉じ括弧の後にも書ける (`PSET (X,Y),色`)
    if (c === null && f === null && this.acceptOp(',')) {
      f = this.acceptGfxFunc();
      if (f === null) {
        c = this.optArg();
        if (this.acceptOp(',')) f = this.expectGfxFunc();
      }
    }
    return { k: 'pset', reset, x, y, c, f, pos };
  }

  /** LINE [@][(X1,Y1)]-(X2,Y2)[,機能][,色][,B|BF] ／ LINE [@][(X1,Y1)]-(X2,Y2),"文字"[,色][,B|BF] */
  private parseGfxLine(pos: Pos): Stmt {
    this.acceptOp('@');   // `@` の有無で結果は変わらない
    const p1 = this.isOp('(') ? this.parsePoint() : null;
    if (!this.acceptOp('-')) fail("Syntax Error (LINE の終点の前には '-' が必要です)", this.peek().pos);
    const p2 = this.parsePoint();
    let f: GfxFunc | null = null;
    let c: Expr | null = null;
    let box: 0 | 1 | 2 = 0;
    let chr: Expr | null = null;
    if (this.acceptOp(',')) {
      const t = this.peek();
      if (t.kind === 'string') {
        // 文字は定数の先頭の 1 文字 (`""` は閉じる引用符の文字)。続けて [,色][,B|BF] を書ける
        this.next();
        chr = { k: 'str', value: t.text === '' ? '"' : t.text, pos: t.pos };
        if (this.acceptOp(',')) {
          c = this.optArg();
          if (this.acceptOp(',') && !this.atStmtEnd()) {
            const w = this.acceptWord('B', 'BF');
            if (w === null) fail('Syntax Error (LINE の第 4 引数は B か BF です)', this.peek().pos);
            box = w === 'B' ? 1 : 2;
          }
        }
        return { k: 'line', p1, p2, f, c, box, chr, pos };
      }
      if (!this.isOp(',') && !this.atStmtEnd()) f = this.expectGfxFunc();
      if (this.acceptOp(',')) {
        c = this.optArg();
        if (this.acceptOp(',')) {
          const w = this.acceptWord('B', 'BF');
          if (w === null) fail('Syntax Error (LINE の第 4 引数は B か BF です)', this.peek().pos);
          box = w === 'B' ? 1 : 2;
        }
      }
    }
    return { k: 'line', p1, p2, f, c, box, chr, pos };
  }

  /** CIRCLE (X,Y),半径[,パレットコード[,比率[,開始位置[,終了位置[,F|N[,機能]]]]]]。空の引数は省略 (最後の機能だけは、`,` を書いたら省けない) */
  private parseCircle(pos: Pos): Stmt {
    const [x, y] = this.parsePoint();
    this.expectOp(',');
    const r = this.parseExpr();
    const opt: (Expr | null)[] = [];
    let fill = false;
    let f: GfxFunc | null = null;
    while (opt.length < 4 && this.acceptOp(',')) opt.push(this.optArg());
    if (opt.length === 4 && this.acceptOp(',')) {
      const w = this.acceptWord('F', 'N');
      if (w === null && !this.isOp(',') && !this.atStmtEnd()) fail('Syntax Error (CIRCLE の第 7 引数は F か N です)', this.peek().pos);
      fill = w === 'F';
      if (this.acceptOp(',')) f = this.expectGfxFunc();
    }
    return { k: 'circle', x, y, r, c: opt[0] ?? null, ratio: opt[1] ?? null, start: opt[2] ?? null, end: opt[3] ?? null, fill, f, pos };
  }

  /** SYMBOL (X,Y),文字列,横倍率,縦倍率[,色][,角度][,機能] */
  private parseSymbol(pos: Pos): Stmt {
    const [x, y] = this.parsePoint();
    this.expectOp(',');
    const s = this.parseExpr();
    this.expectOp(',');
    const w = this.parseExpr();
    this.expectOp(',');
    const h = this.parseExpr();
    const opt: (Expr | null)[] = [];
    let f: GfxFunc | null = null;
    while (f === null && this.acceptOp(',')) {
      f = this.acceptGfxFunc();
      if (f !== null) break;
      if (opt.length >= 2) { f = this.expectGfxFunc(); break; }
      opt.push(this.optArg());
    }
    return { k: 'symbol', x, y, s, w, h, c: opt[0] ?? null, a: opt[1] ?? null, f, pos };
  }

  /** GCURSOR (X,Y),(変数,変数)[,(変数,変数)…][,パレットコード]。組が 0 個・11 個以上は実行時の Syntax Error */
  private parseGcursor(pos: Pos): Stmt {
    const [x, y] = this.parsePoint();
    const pairs: [VarRef, VarRef][] = [];
    let c: Expr | null = null;
    while (this.acceptOp(',')) {
      if (this.isOp('(') && this.peek(1).kind === 'ident') {
        this.next();
        const a = this.parseVarRef();
        this.expectOp(',');
        const b = this.parseVarRef();
        this.expectOp(')');
        pairs.push([a, b]);
        continue;
      }
      c = this.parseExpr();
      break;
    }
    if (pairs.length === 0 || pairs.length > 10) {
      this.warn(`GCURSOR (組が ${pairs.length} 個): ${RTERR_NOTE}`, pos);
      return { k: 'rterr', err: 'ERR_SYNTAX', what: `GCURSOR (組 ${pairs.length} 個)`, pos };
    }
    return { k: 'gcursor', x, y, pairs, c, pos };
  }

  /** GET@[A] (X1,Y1)-(X2,Y2),配列[,G[,色…]] ／ PUT@[A] (X1,Y1)-(X2,Y2),配列 の後に [,色] か [,機能[,色]] */
  private parseGetPut(isPut: boolean, pos: Pos): Stmt {
    const kw = isPut ? 'PUT' : 'GET';
    if (!this.acceptOp('@')) fail(`${kw} (ファイルのレコード) はコンパイルするプログラムでは使えません。画面の転送は ${kw}@ です`, pos);
    const at = this.peek();
    const attr = at.kind === 'ident' && at.text === 'A' && at.suffix === '' && this.isOp('(', 1);
    if (attr) this.next();
    const [x1, y1] = this.parsePoint();
    if (!this.acceptOp('-')) fail("Syntax Error (終点の前には '-' が必要です)", this.peek().pos);
    const [x2, y2] = this.parsePoint();
    this.expectOp(',');
    const at2 = this.peek();
    if (at2.kind !== 'ident') fail(`${kw}@ には配列名が必要です`, at2.pos);
    // `#target fm7` の STICK / STRIG は 7T-BASIC 3.1 では配列名なので、parseVarRef と同じ警告 (#strict でエラー) にして通す
    if (this.target === 'fm7' && at2.suffix === '' && (at2.text === 'STICK' || at2.text === 'STRIG')) {
      const hint = `${at2.text} は #target fm77av の語です`;
      if (this.strict) fail(hint, at2.pos);
      this.warn(`${hint} (#target fm7 では配列として扱います)`, at2.pos);
    }
    this.next();
    const arr: VarRef = { name: at2.text.slice(0, 16), suffix: at2.suffix, args: null, pos: at2.pos };
    const rect: [Expr, Expr, Expr, Expr] = [x1, y1, x2, y2];
    if (!isPut) {
      let g = false;
      const colors: Expr[] = [];
      if (this.acceptOp(',')) {
        if (this.acceptWord('G') === null) fail('Syntax Error (GET@ の配列名の後は G です)', this.peek().pos);
        g = true;
        while (this.acceptOp(',')) colors.push(this.parseExpr());
      }
      return { k: 'getat', attr, rect, arr, g, colors, pos };
    }
    let f: GfxFunc | null = null;
    let c: Expr | null = null;
    if (this.acceptOp(',')) {
      f = this.acceptGfxFunc();
      if (f === null) c = this.parseExpr();
      else if (this.acceptOp(',')) c = this.parseExpr();
    }
    return { k: 'putat', attr, rect, arr, f, c, pos };
  }

  // ---- 式 (優先順位の低い方から) ----
  parseExpr(): Expr {
    return this.parseImp();
  }
  private binLevel(ops: readonly string[], sub: () => Expr): Expr {
    let l = sub();
    for (;;) {
      const t = this.peek();
      const isMatch = (t.kind === 'keyword' || t.kind === 'op') && ops.includes(t.text);
      if (!isMatch) return l;
      this.next();
      const r = sub();
      l = { k: 'bin', op: t.text as BinOp, l, r, pos: t.pos };
    }
  }
  private parseImp(): Expr { return this.binLevel(['IMP'], () => this.parseEqv()); }
  private parseEqv(): Expr { return this.binLevel(['EQV'], () => this.parseXor()); }
  private parseXor(): Expr { return this.binLevel(['XOR'], () => this.parseOr()); }
  private parseOr(): Expr { return this.binLevel(['OR'], () => this.parseAnd()); }
  private parseAnd(): Expr { return this.binLevel(['AND'], () => this.parseNot()); }
  private parseNot(): Expr {
    const t = this.peek();
    if (t.kind === 'keyword' && t.text === 'NOT') {
      this.next();
      return { k: 'not', e: this.parseNot(), pos: t.pos };
    }
    return this.parseCmp();
  }
  private parseCmp(): Expr { return this.binLevel(['=', '<>', '<', '>', '<=', '>='], () => this.parseAdd()); }
  private parseAdd(): Expr { return this.binLevel(['+', '-'], () => this.parseMod()); }
  private parseMod(): Expr { return this.binLevel(['MOD'], () => this.parseIdiv()); }
  private parseIdiv(): Expr { return this.binLevel(['\\'], () => this.parseMul()); }
  private parseMul(): Expr { return this.binLevel(['*', '/'], () => this.parseUnary()); }
  private parseUnary(): Expr {
    const t = this.peek();
    if (t.kind === 'op' && t.text === '-') {
      this.next();
      return { k: 'neg', e: this.parseUnary(), pos: t.pos };
    }
    if (t.kind === 'op' && t.text === '+') { this.next(); return this.parseUnary(); }
    return this.parsePow();
  }
  /** ^ は左結合 (2^3^2 = 64)。指数の前の単項 - を許す (2^-2) */
  private parsePow(): Expr {
    let l = this.parsePrimary();
    for (;;) {
      const t = this.peek();
      if (!(t.kind === 'op' && t.text === '^')) return l;
      this.next();
      let r: Expr;
      const m = this.peek();
      if (m.kind === 'op' && (m.text === '-' || m.text === '+')) {
        this.next();
        const p = this.parsePrimary();
        r = m.text === '-' ? { k: 'neg', e: p, pos: m.pos } : p;
      } else {
        r = this.parsePrimary();
      }
      l = { k: 'bin', op: '^', l, r, pos: t.pos };
    }
  }
  private parsePrimary(): Expr {
    const t = this.next();
    switch (t.kind) {
      case 'number':
        // 16 ビットを超える `&` の定数は、その文を実行すると Overflow。畳まれずに実行時の誤りになる式にする
        if (t.text.startsWith('&') && t.value > 0xFFFF) {
          const num = (text: string, value: number): Expr => ({ k: 'num', value, isFloat: true, dbl: false, text, pos: t.pos });
          return { k: 'bin', op: '*', l: num('1E38', 1e38), r: num('1E38', 1e38), pos: t.pos };
        }
        return { k: 'num', value: t.value, isFloat: t.isFloat || t.suffix === '!' || t.suffix === '#', dbl: isDoubleLiteral(t.text, t.suffix), text: t.text, pos: t.pos };
      case 'string':
        return { k: 'str', value: t.text, pos: t.pos };
      case 'ident': {
        this.i--;
        const ref = this.parseVarRef();
        return { k: 'var', ref, pos: t.pos };
      }
      case 'op':
        if (t.text === '(') {
          const e = this.parseExpr();
          this.expectOp(')');
          return e;
        }
        break;
      case 'keyword':
        if (t.text === 'FN') {
          // FN名[$](実引数[,...])
          const nameTok = this.next();
          if (nameTok.kind !== 'ident') fail('FN の後には関数名が必要です', nameTok.pos);
          const args: Expr[] = [];
          if (this.acceptOp('(')) {
            if (!this.isOp(')')) { do { args.push(this.parseExpr()); } while (this.acceptOp(',')); }
            this.expectOp(')');
          }
          return { k: 'fn', name: nameTok.text.slice(0, 16), suffix: nameTok.suffix, args, pos: t.pos };
        }
        if (this.isOp('(')) {
          this.next();
          const args: Expr[] = [];
          if (!this.isOp(')')) { do { args.push(this.parseExpr()); } while (this.acceptOp(',')); }
          this.expectOp(')');
          return { k: 'call', name: t.text, args, pos: t.pos };
        }
        if (NULLARY_FUNCS.includes(t.text)) return { k: 'call', name: t.text, args: [], pos: t.pos };
        break;
      default:
        break;
    }
    fail('Missing Operand (式が必要です)', t.pos);
  }
}

/**
 * DATA の生テキスト (`:` または行末まで) を値に分ける。
 * - `,` で区切る。引用符の中の `,` は値の一部
 * - 引用符なしの値は前後の空白を落とす (途中の空白は残す)。引用符ありは中身そのまま
 * - 閉じていない引用符は行末まで (7T-BASIC 3.1 と同じ扱い)
 * - 空のテキストは値 1 個 (空) とする (`DATA` だけの行。READ で数値なら Syntax Error、文字列なら長さ 0)
 */
export function splitDataItems(raw: string): DataItem[] {
  const items: DataItem[] = [];
  let i = 0;
  const n = raw.length;
  for (;;) {
    // 先頭の空白
    let j = i;
    while (j < n && (raw[j] === ' ' || raw[j] === '\t')) j++;
    if (raw[j] === '"') {
      let k = j + 1;
      while (k < n && raw[k] !== '"') k++;
      items.push({ text: raw.slice(j + 1, k), quoted: true });
      // 閉じ引用符の後は次の `,` まで読み飛ばす
      k = k < n ? k + 1 : k;
      while (k < n && raw[k] !== ',') k++;
      if (k >= n) break;
      i = k + 1;
      continue;
    }
    let k = j;
    while (k < n && raw[k] !== ',') k++;
    items.push({ text: raw.slice(i, k).trim(), quoted: false });
    if (k >= n) break;
    i = k + 1;
  }
  return items;
}

/**
 * 倍精度の綴りか: 接尾辞 `#`、`D` 指数、最初の空白までの有効桁が 8 桁以上。`!` と `E` 指数は単精度。
 * 16 進・8 進 (`&H`／`&O`) は倍精度にならないので false
 */
export function isDoubleLiteral(text: string, suffix: string): boolean {
  if (suffix === '#') return true;
  if (suffix === '!' || text.startsWith('&')) return false;
  const body = text.replace(/[%!#]$/, '');
  if (/[dD]/.test(body)) return true;
  if (/[eE]/.test(body)) return false;
  const digits = (body.split(' ')[0] as string).replace('.', '').replace(/^0+/, ''); // 最初の空白までの桁を数える
  return digits.length >= 8;
}

/** 定数式の値 (整数で閉じるときのみ)。DIM の添字に使う */
export function constInt(e: Expr): number | null {
  switch (e.k) {
    case 'num': return e.isFloat ? null : e.value;
    case 'neg': { const v = constInt(e.e); return v === null ? null : -v; }
    case 'bin': {
      const l = constInt(e.l); const r = constInt(e.r);
      if (l === null || r === null) return null;
      switch (e.op) {
        case '+': return l + r;
        case '-': return l - r;
        case '*': return l * r;
        default: return null;
      }
    }
    default: return null;
  }
}

export function parse(toks: Token[], opts: { target?: Machine; strict?: boolean } = {}): Program {
  return new Parser(toks, opts).parseProgram();
}
