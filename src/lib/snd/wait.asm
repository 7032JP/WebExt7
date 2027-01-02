; snd 群の下位: 演奏と BEEP が終わるまで待つ
;
; WK_SNDACT (bit 0〜2 演奏中の声、bit 7 BEEP 中) が 0 になるまで回る。WK_SNDACT は snd_irq が落とす
; (タイマー IRQ が許可されていること。WK_SNDACT を立てるのは snd_init の後の snd_play / snd_beep だけ)。
; 入口: なし / 出口: A, CC 破壊。B, X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section snd_wait
                export  snd_wait

snd_wait
                lda     <WK_SNDACT
                bne     snd_wait
                rts

                end
