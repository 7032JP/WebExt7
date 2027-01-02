// webext7-api.d.ts — WebExt7 (7032.webext7) の公開 API の型 (V1)
//
// 他の拡張は、activate の戻り値からこの型で API を受け取る。

import type * as vscode from 'vscode';

// ---- 受け取り方 ----
export interface WebExt7Exports {
  /** 提供できるメジャーバージョンの一覧 (例 [1]) */
  readonly apiMajors: readonly number[];
  /** 指定したメジャーの API。無ければ undefined */
  getApi(major: 1): WebExt7ApiV1 | undefined;
}

// ---- V1 の型 ----
/** 機種。WebM7 のコアの機種名と同じ */
export type MachineId =
  | 'fm7' | 'fm77' | 'fm77av' | 'fm77av20' | 'fm77av40' | 'fm77av20ex' | 'fm77av40ex';

/** 起動モード (WebM7 の Boot Mode) */
export type BootMode = 'basic' | 'dos';

/** ROM の欄。WebM7 の ROM Files 欄と一対一 */
export type RomSlot =
  | 'fbasic' | 'bootdos' | 'bootbas' | 'subsys_c' | 'kanji'
  | 'initiate' | 'subsys_a' | 'subsys_b' | 'cg'
  | 'kanji2' | 'extsub' | 'dicrom';

export type RomSource = 'builtin' | 'user';

/** 選んだ機種でのその欄の要否。起動の判定に使う。ディスクが入っているときの扱いは MachineConfig.bootable を参照 (パネルのバッジの表示とは異なることがある) */
export type RomRequirement =
  | 'required' | 'requiredForBasicBoot' | 'requiredForDosBoot' | 'optional' | 'unused';

/** 欄の読込状態 (WebM7 の欄の右端のタグと同じ区分 + 読めなかった場合) */
export type RomStatus =
  | 'builtin'   // 同梱互換を使用 (「互換」)
  | 'loaded'    // 自分の ROM を読み込み済み (「OK」)
  | 'filled'    // 自分の ROM を選んだがファイルが未登録か見つからず、同梱互換で補っている (「補完」)
  | 'missing'   // その欄で使える ROM が見つからない (起動できるかは MachineConfig.bootable を見る)
  | 'error';    // ファイルはあるが読めない・大きさが合わない

export interface RomSlotState {
  readonly slot: RomSlot;
  /** 欄の表示名 (例 'FBASIC30.ROM'。WebM7 の Web UI の名前) */
  readonly label: string;
  readonly requirement: RomRequirement;
  readonly source: RomSource;
  /** 登録した自分の ROM のファイル (URI の文字列)。source が 'builtin' か、ファイルが未登録なら undefined。status が 'filled' でも残る */
  readonly userFile?: string;
  readonly status: RomStatus;
  readonly message?: string;
}

export interface MachineConfig {
  readonly machine: MachineId;
  readonly bootMode: BootMode;
  readonly roms: readonly RomSlotState[];   // 選んだ機種で表示する欄だけ
  /** ROM Set の表示 (例 「同梱互換 ROM」「同梱互換 ROM ＋ 自分の ROM 2 件」) */
  readonly romSetLabel: string;
  /**
   * 起動できるか。起動に要る欄の status がすべて builtin / loaded / filled なら true。
   * 起動に要る欄は、requirement が今の bootMode で必須のものと、ドライブ 0 にディスクが入っている間の
   * AV 系の subsys_a / subsys_b (requirement は 'optional' のまま)
   */
  readonly bootable: boolean;
}

/** 今の Session の状態 */
export type SessionState = 'off' | 'boot' | 'idle' | 'load' | 'run' | 'error';

export interface SessionEvent {
  readonly state: SessionState;
  readonly message: string;
  /** その状態に対応する要求 (runTape か debug.start の戻り値の id)。対応する要求が無ければ undefined */
  readonly requestId?: string;
  /** 要求した拡張の ID (複数の言語拡張が同じパネルを使うときの切り分け) */
  readonly requester?: string;
  readonly time: number;     // Date.now()
}

export type EndReason =
  | 'panelClosed'       // パネルが閉じられた (エミュレータも止まる)
  | 'powerOff'          // 利用者が電源を切った
  | 'machineChanged'    // 機種・起動モード・ROM の組み直しで機械を作り直した
  | 'superseded'        // 新しい runTape か debug.start、またはリセットで終わった
  | 'returnedToReady';  // 実行の後でテキスト画面に Ready が戻った (BASIC の終了)

export interface EndEvent {
  readonly reason: EndReason;
  readonly requestId?: string;
  readonly time: number;
}

export interface OpenPanelOptions {
  readonly viewColumn?: vscode.ViewColumn;   // 既定 Beside
  readonly preserveFocus?: boolean;          // 既定 true
}

export interface ResetOptions {
  /** 指定するとその機種に切り替えてから電源を入れ直す。省略時は今の機種 */
  readonly machine?: MachineId;
  readonly bootMode?: BootMode;
  /** テープを外すか (既定 true)。false で残せるのは、機種も起動モードも変わらないときだけ (残したテープは巻き戻す) */
  readonly ejectTape?: boolean;
}

export interface RunTapeRequest {
  /** T77 のバイト列 */
  readonly t77: Uint8Array;
  /** 表示用の名前 (テープ上の名前や元のファイル名) */
  readonly name?: string;
  /** Ready の後に打つ文字列。改行は WebExt7 が足す (例 'LOAD"",R'、'LOADM"",,R') */
  readonly startupText: string;
  readonly machine?: MachineId;
  /** 何を待ってから装着・入力するか。既定 'basicReady' (テキスト画面の Ready) */
  readonly waitFor?: 'basicReady' | 'none';
  /** 呼び手の拡張 ID (SessionEvent.requester に入る) */
  readonly requester?: string;
}

export interface RunHandle {
  readonly id: string;
  /** 'run' (読み込み完了) か 'error' の SessionEvent、またはその前に要求が終わったときの EndEvent (理由は EndReason) で解決する。debug.start では、実行アドレスに着くと 'run' になる */
  readonly settled: Promise<SessionEvent | EndEvent>;
}

export interface ScreenCapture {
  readonly kind: 'text' | 'image' | 'colors';
  /** kind = 'text': テキスト画面の行 (今は 40 桁 × 20 行の読み取り) */
  readonly lines?: readonly string[];
  /** kind = 'image': PNG のバイト列 (表示中の画面そのもの) */
  readonly png?: Uint8Array;
  /** kind = 'colors' (apiMinor 1): 色番号 (0〜7) の並び。横 640 × 縦 200、行優先。8 色・640 × 200 の画面用で、ほかの表示モードやスクロールは反映しない */
  readonly colors?: Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface SendWavOptions {
  /** 再生前の待ち秒数 (実機で LOADM"",,R を打つ時間)。既定は設定値 */
  readonly countdown?: number;
}

/** 能力。capabilities にある名前のものだけ使える */
export type Capability =
  | 'panel' | 'machine' | 'rom' | 'tape' | 'startupText' | 'screen' | 'tapeCapture' | 'sendWav'   // V1.0 で全部ある
  | 'disk'      // 将来: D77 の装着
  | 'debug';    // V1.1 (apiMinor 1) から: 直接注入と実行制御

export interface WebExt7ApiV1 {
  readonly apiMajor: 1;
  readonly apiMinor: number;
  readonly capabilities: ReadonlySet<Capability>;

  // ---- パネル ----
  openPanel(options?: OpenPanelOptions): Promise<void>;
  readonly isPanelOpen: boolean;

  // ---- 機種と ROM ----
  getConfig(): MachineConfig;
  readonly onDidChangeConfig: vscode.Event<MachineConfig>;

  // ---- 実行 (パネルが無ければ、開いて電源を入れてから行う) ----
  /** 電源を入れ直す (パネルが無ければ開く) */
  reset(options?: ResetOptions): Promise<void>;
  /** 今の状態のまま仮想 CMT に装着する (リセットしない)。装着できなければ状態が 'error' になる */
  mountTape(t77: Uint8Array, options?: { name?: string }): Promise<void>;
  /** キーの自動入力 (改行は呼び手が書く) */
  enterText(text: string): Promise<void>;
  /** リセット → (Ready) → 装着 → startupText + 改行。F5 / Ctrl+F5 はこれ一つで済む */
  runTape(request: RunTapeRequest): RunHandle;

  // ---- 状態 ----
  getState(): SessionEvent;
  readonly onDidChangeState: vscode.Event<SessionEvent>;
  readonly onDidEnd: vscode.Event<EndEvent>;

  // ---- 画面 ----
  captureScreen(kind: 'text' | 'image' | 'colors'): Promise<ScreenCapture>;

  // ---- テープの書き出しと送出 ----
  /** 仮想 CMT に書かれたもの (SAVE / SAVEM の結果) を取り出す。何も書かれていなければ失敗 (reject) する */
  exportTape(format: 't77' | 'wav'): Promise<Uint8Array>;
  /** WAV を Web Audio で再生する (実機の CMT IN へ)。再生が終わるか止められたら解決 */
  sendWav(wav: Uint8Array, options?: SendWavOptions): Promise<'finished' | 'cancelled'>;

  // ---- 追加の能力 (capabilities で有無を確かめる) ----
  readonly disk?: WebExt7DiskApi;
  readonly debug?: WebExt7DebugApi;
}

/** 将来: D77 の装着 */
export interface WebExt7DiskApi {
  mount(drive: 0 | 1 | 2 | 3, d77: Uint8Array, options?: { name?: string }): Promise<void>;
  eject(drive: 0 | 1 | 2 | 3): Promise<void>;
}

/** メイン CPU のレジスタ */
export interface CpuRegisters {
  readonly a: number; readonly b: number; readonly x: number; readonly y: number;
  readonly u: number; readonly s: number; readonly pc: number; readonly dp: number; readonly cc: number;
  /** 最後のリセットからのメイン CPU のサイクル数 */
  readonly cycles: number;
}

export type HaltReason = 'breakpoint' | 'pause' | 'step' | 'entry';

export interface DebugStartRequest {
  /** LOADM 形式のバイト列 */
  readonly image: Uint8Array;
  readonly machine?: MachineId;
  /** 実行を始める前に張るブレークポイント */
  readonly breakAt?: readonly number[];
  /** 実行アドレスで止めてから知らせる (DAP の stopOnEntry) */
  readonly stopOnEntry?: boolean;
  readonly requester?: string;
}

/** 直接注入と実行制御 (capabilities に 'debug'、apiMinor 1) */
export interface WebExt7DebugApi {
  loadBinary(bytes: Uint8Array, org: number): Promise<{ start: number; end: number }>;
  loadLoadM(bytes: Uint8Array): Promise<{ entry: number; blocks: readonly { addr: number; length: number }[] }>;
  setPC(addr: number): Promise<void>;
  run(): Promise<void>;
  halt(): Promise<void>;
  readMemory(addr: number, length: number): Promise<Uint8Array>;
  writeMemory(addr: number, bytes: Uint8Array): Promise<void>;
  setBreakpoints(addrs: readonly number[]): Promise<void>;
  readonly onBreakpointHit: vscode.Event<{ pc: number }>;
  readonly onHalt: vscode.Event<{ pc: number; reason: string }>;
  /** リセット → (Ready) → loadLoadM → ブレークポイント → 実行アドレスから実行。前の要求は runTape と同じく、同じ機種のままなら superseded、機種が変わるなら machineChanged で終わる */
  start(request: DebugStartRequest): RunHandle;
  /** 停止中のレジスタ (実行中に呼んだらその瞬間の写し) */
  getRegisters(): Promise<CpuRegisters>;
  /** 停止中だけ。setPC はこの pc だけの場合 */
  setRegisters(regs: Partial<Omit<CpuRegisters, 'cycles'>>): Promise<void>;
  /** 命令を count 個 (既定 1) 実行して止める。機械語のステップ用 (BASIC の行単位では使わない) */
  stepInstruction(count?: number): Promise<CpuRegisters>;
  /** 止まっているか */
  readonly isHalted: boolean;
}
