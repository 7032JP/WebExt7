; snd 群の初期化 (タイマー IRQ の掛け金、声の状態の既定値、ミキサ)
;
; WK_HOOK_SND に snd_irq の実行時アドレスを置き、3 声の状態に既定値 (音量 4、エンベロープなし、
; エンベロープ周期 0、待ち行列は空) を置き、
; R7 = $B8 (上位 2 ビット 1・0、トーン 3 声有効、ノイズ無効) にして、
; タイマー IRQ を許可する ($FD02 は書き込み専用なのでキー IRQ のビットも立てたまま書く)。
; snd_beep・snd_play は WK_HOOK_SND が 0 ならこれを先に呼ぶ。
; 入口: なし / 出口: A, B, X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section snd_init
                export  snd_init
                import  snd_irq


snd_init
                ldx     <WK_LIBBSS
                leax    LB_VOICE,x
                ldb     #3
si_voice
                lda     #4
                sta     VS_VOL,x
                clr     VS_ENV,x
                clr     VS_MPER,x
                clr     VS_MPER+1,x
                clr     VS_WOFF,x            ; 待ち行列は空
                clr     VS_QCNT,x
                clr     VS_QCNT+1,x
                leax    VS_SIZE,x
                decb
                bne     si_voice
                pshs    cc
                orcc    #$10                    ; PSG の 2 段の書き込みを IRQ に割り込ませない
                lda     #7
                sta     IO_PSG_DATA
                lda     #$03
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                lda     #PSG_MIXER_TONE
                sta     IO_PSG_DATA
                lda     #$02
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                leax    snd_irq,pcr
                stx     <WK_HOOK_SND
                lda     <WK_IRQMASK             ; $FD02 の写し (書き込み専用)
                ora     #IRQMASK_TIMER
                sta     <WK_IRQMASK             ; 写しを更新してから書く
                sta     IO_IRQMASK
                puls    cc,pc

                end
