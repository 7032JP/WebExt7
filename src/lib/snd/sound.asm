; SOUND r,d
;
; PSG のレジスタ r (0〜13) にデータ d (0〜255) をそのまま書く (R7 の上位 2 ビットも書いたとおり)。
; 範囲外 (負を含む) は Illegal Function Call (5)。
; タイマー IRQ の snd_irq も PSG を書くので、2 段の書き込みの間は IRQ を止める。
; BEEP の途中なら鳴り終わるまで待ってから書く (7T-BASIC 3.1 は BEEP の直後の SOUND 8,0 で BEEP が切れない)。
; 入口: D = r、X = d / 出口: A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section snd_sound
                export  snd_sound
                import  err_raise

snd_sound
                cmpd    #13
                bhi     ss_err
                cmpx    #255
                bhi     ss_err
ss_beep
                tst     <WK_SNDACT
                bmi     ss_beep                 ; BEEP が鳴り終わるまで待つ (snd_beep は終わりの少し前に戻る)
                pshs    cc,x                    ; 0,s CC、1〜2,s d
                orcc    #$10
                stb     IO_PSG_DATA             ; レジスタ番号
                lda     #$03
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                ldb     2,s                     ; d の下位バイト
                stb     IO_PSG_DATA
                lda     #$02
                sta     IO_PSG_CMD
                clr     IO_PSG_CMD
                puls    cc,x,pc
ss_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
