; サブ CPU CANCEL (実行中コマンドの中止)
;
; 入口: なし / 出口: A, CC 破壊。X, Y, U 保存 (カウンタの X は退避する。理由は con_sub_halt と同じ)

                include "ABI.inc"

                section con_sub_cancel
                export  con_sub_cancel

SUB_CANCEL_WAIT equ     2000            ; サブが IRQ 処理を終えてコマンド待ちへ戻るまでの空転回数

con_sub_cancel
                pshs    x
                lda     #SUBCTRL_CANCEL
                sta     IO_SUBCTRL              ; CANCEL 要求 (bit6=1, HALT=0)
                ldx     #SUB_CANCEL_WAIT
cancel_wait
                leax    -1,x
                bne     cancel_wait
                clr     IO_SUBCTRL              ; 要求を下ろす
                ldx     #SUB_CANCEL_WAIT
cancel_wait2
                leax    -1,x
                bne     cancel_wait2
                puls    x,pc

                end
