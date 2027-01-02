; BEEP
;
; 7T-BASIC 3.1 と同じく PSG のチャンネル 0 を周期 230・音量 15 で鳴らす。長さも
; 7T-BASIC 3.1 に合わせて約 82 ms (タイマー IRQ 40 回)。R7 は $B8。止めるのは snd_irq
; (WK_BEEPCNT が 0 になったら、声 0 が演奏中でなければ R8 = 0)。戻るのは残りが SB_EARLY 回になったとき:
; 直後の PLAY の写しと検査を BEEP の終わりより先に済ませ、声 0 は snd_irq が BEEP の終わりの IRQ から
; 続けて鳴らす (7T-BASIC 3.1 は隙間なし)。直後の SOUND は snd_sound が BEEP の終わりまで待つ (7T-BASIC 3.1 は BEEP の直後の
; SOUND 8,0 で音が切れない)。
; 入口: なし / 出口: A, B, X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section snd_beep
                export  snd_beep
                import  snd_init

SB_PERIOD       equ     230
SB_TICKS        equ     40                      ; 7T-BASIC 3.1 の実測 82 ms ÷ 2.03 ms
SB_EARLY        equ     8                       ; 残りがこの回数になったら戻る

snd_beep
                ldx     <WK_HOOK_SND
                bne     sb_ready
                lbsr    snd_init
sb_ready
                pshs    cc
                orcc    #$10
                ldd     #SB_PERIOD              ; R0 = 周期の下位 (A = 0、B = 230)
                bsr     sb_psgw
                ldd     #$0100              ; R1 = 周期の上位 (0)
                bsr     sb_psgw
                ldd     #$0800+15               ; R8 = 音量 15
                bsr     sb_psgw
                ldd     #$0700+PSG_MIXER_TONE         ; R7 = $B8
                bsr     sb_psgw
                lda     #SB_TICKS
                sta     <WK_BEEPCNT
                lda     <WK_SNDACT
                ora     #$80
                sta     <WK_SNDACT
                puls    cc
sb_wait
                lda     <WK_BEEPCNT             ; 残りが SB_EARLY 回 (約 16 ms) になるまで待つ
                cmpa    #SB_EARLY
                bhi     sb_wait
                rts

; PSG のレジスタ A にデータ B を書く。A, CC 破壊
sb_psgw
                sta     IO_PSG_DATA
                lda     #$03
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                stb     IO_PSG_DATA
                lda     #$02
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                rts

                end
