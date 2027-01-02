; 一時ディスクリプタの全解放
;
; 使用中のスロット (0〜WK_STRSP-1) を len=0、ptr=0 にし、WK_STRSP を 0 にする。
; スロットが指していたヒープのブロックは次のコンパクションで回収される。
; コンパイラは文の終わりに (その文で一時を使ったときだけ) 1 回呼ぶ。
; 入口: なし / 出口: A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section str_tmp_reset
                export  str_tmp_reset

str_tmp_reset
                pshs    x
                ldb     <WK_STRSP
                beq     tr_done
                lda     #3
                mul                             ; B = 使用中のバイト数 (≦ 48)
                ldx     #WK_STRTMP
tr_loop
                clr     ,x+
                decb
                bne     tr_loop
                clr     <WK_STRSP
tr_done
                puls    x,pc

                end
