; サブ CPU コマンド完了待ち
;
;
; HALT 解除直後はサブがまだ BUSY を立てていないことがあるので、
; まず BUSY=1 を上限付きで待ち (立たなければ短いコマンドが終わったとみなす)、
; 次に BUSY=0 (READY) を待つ。共有 RAM は読まない (HALT が不要)。
; 入口: なし / 出口: A, CC 破壊。X, Y, U 保存 (呼び出し側が転送ポインタを X に持ったまま
;       呼ぶので、カウンタに使う X はここで退避する。理由は con_sub_halt と同じ)

                include "ABI.inc"

                section con_sub_wait
                export  con_sub_wait

SUB_BUSY_RISE   equ     4000            ; BUSY が立つのを待つ上限 (ループ回数)

con_sub_wait
                pshs    x
                ldx     #SUB_BUSY_RISE
wait_rise
                lda     IO_SUBCTRL
                bmi     wait_fall               ; bit7 = 1 → 実行中
                leax    -1,x
                bne     wait_rise
                puls    x,pc                    ; 立たなかった → 完了扱い
wait_fall
                lda     IO_SUBCTRL
                bmi     wait_fall               ; READY になるまで
                puls    x,pc

                end
