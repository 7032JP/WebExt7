// stepper.ts — 行単位のステップ
//
// vscode API を使わない純粋部分。すべての行の先頭に一時ブレークポイントを張って続け、当たったときの S で止めるか決める
// (FOR・WHILE は S に何も積まない。GOSUB は戻り先の 2 B を積む)。

export type StepKind = 'next' | 'stepIn' | 'stepOut';

export interface Step {
  readonly kind: StepKind;
  /** 始めたときの S */
  readonly startS: number;
}

/** 行の先頭で当たったとき、そこで止めるか */
export function stepStopsAt(step: Step, s: number): boolean {
  switch (step.kind) {
    case 'next': return s >= step.startS;      // GOSUB の中に入っていない
    case 'stepIn': return true;
    case 'stepOut': return s > step.startS;    // RETURN した
  }
}

/** 張るブレークポイント (利用者のもの・内部のもの・ステップ中なら全行の先頭)。重なりを除いて昇順 */
export function breakpointSet(user: Iterable<number>, internal: Iterable<number>, lines: readonly number[] | null): number[] {
  const all = new Set<number>([...user, ...internal, ...(lines ?? [])]);
  return [...all].sort((a, b) => a - b);
}
