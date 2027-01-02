; IRQ ハンドラ (キーボード・タイマー)
;
;
; 触ってよいワーク: DP $C0〜$FF、WK_LIBBSS が指す LIBBSS、PSG の I/O。
; DP は IRQ スタック上に保存されるがハンドラ内では変更しないので、エントリスタブが設定した $00 のまま使える。
; $FD03 を読むとタイマー要因が、$FD01 を読むとキー要因が解除される。
; タイマー要因なら WK_TICK を進め、WK_HOOK_SND / WK_HOOK_TIME が 0 でなければその順に呼ぶ
; (ldx → jsr ,x。間接の絶対参照を書かないため)。掛け金のルーチンは
; A, B, X, Y, CC を壊してよく、DP $C0〜$FF と LIBBSS、PSG の I/O だけを触る。
; 入口: IRQ / 出口: RTI (全レジスタ復元)。WK_KEYBUF、WK_TICK を更新
; 持ち越し: $FD03 の値を S に積んで、掛け金の呼び出しをまたいで持つ

                include "ABI.inc"

                section core_irq
                export  core_irq

core_irq
                lda     IO_IRQFLAG              ; 要因 (0 = あり)。読み出しでタイマー要因を解除
                pshs    a
                bita    #IRQMASK_TIMER
                bne     irq_key                 ; bit2 = 1 → タイマーではない
                ldx     <WK_TICK
                leax    1,x
                stx     <WK_TICK
                ldx     <WK_HOOK_SND
                beq     irq_hook_time
                jsr     ,x                      ; snd_irq
irq_hook_time
                ldx     <WK_HOOK_TIME
                beq     irq_key
                jsr     ,x                      ; time_irq
irq_key
                puls    a
                bita    #IRQMASK_KEY
                bne     irq_done                ; bit0 = 1 → キーではない
                ldb     IO_KEYDATA              ; 読み出しでキー要因を解除
                cmpb    #$FF
                beq     irq_done                ; $FF は無効な値とみなして捨てる
                stb     <WK_KEYBUF              ; 直近 1 文字だけ保持
irq_done
                rti

                end
