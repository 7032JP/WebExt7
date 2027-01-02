// virtual.d.ts — build.mjs が束ねるときに作る仮想モジュールの型

declare module 'basic:lib' {
  /** src/lib/ からの相対パス (区切りは `/`) → 中身。*.asm と ABI.inc */
  const files: Readonly<Record<string, string>>;
  export default files;
}
