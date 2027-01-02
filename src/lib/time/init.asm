; time 群の初期化 (タイマー IRQ の掛け金)
;
; WK_HOOK_TIME に time_irq の実行時アドレスを置き、タイマー IRQ を許可する ($FD02 は書き込み専用
; なので、写し WK_IRQMASK にタイマーのビットを足して写しを更新してから書く)。何度呼んでもよい。
; 入口: なし / 出口: A, X, CC 破壊。B, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section time_init
                export  time_init
                import  time_irq

time_init
                leax    time_irq,pcr
                stx     <WK_HOOK_TIME
                lda     <WK_IRQMASK             ; $FD02 の写し (書き込み専用)
                ora     #IRQMASK_TIMER
                sta     <WK_IRQMASK             ; 写しを更新してから書く
                sta     IO_IRQMASK
                rts

                end
