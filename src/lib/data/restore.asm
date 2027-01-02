; RESTORE / RESTORE n
;
; READ の次の読み出し位置 WK_DATAPTR を X にする。X は DATA ストリーム内の位置で、コンパイラが
; `leax prog_data,pcr` (RESTORE) または `leax d_<行>,pcr` (RESTORE 行番号。その行の $01 タグの位置) で求める。
; 行番号タグから読み始めるので、次の READ が WK_DATALINE をその行に更新する。
; 入口: X = ストリーム内の位置 / 出口: CC 破壊 (stx)。A, B, X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section data_restore
                export  data_restore

data_restore
                stx     <WK_DATAPTR
                rts

                end
