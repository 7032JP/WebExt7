; snd 群の下位: タイマー IRQ ごとの BEEP と PLAY の進行
;
; core_irq がタイマー IRQ のたびに WK_HOOK_SND 経由で呼ぶ。触るのは DP $C0〜$FF、LIBBSS の LB_VOICE と
; LB_PLAY、PSG の I/O だけ。
;   BEEP: WK_BEEPCNT を減らし、0 になったら WK_SNDACT の bit 7 を落とし、声 0 が演奏中でなければ R8 = 0。
;     BEEP 中は声 0 を進めない。BEEP が終わった IRQ で声 0 の次の音を続けて鳴らすので、BEEP の直後の
;     PLAY との間に隙間ができない (7T-BASIC 3.1 も隙間なし)。
;   声 ch (WK_SNDACT の bit ch が立っているもの): 残り VS_CNT を減らし、0 になったら snd_mml で次の
;     音か休符を読む。音なら R(2ch)・R(2ch+1) に周期、エンベロープなら R11・R12 に周期、R13 に形状、
;     R(8+ch) = $10、そうでなければ R(8+ch) = 音量 (V0 は音にならない)。休符は R(8+ch) = 0。
;     終端 (と誤り。誤りは snd_play が先に切り詰めている) なら bit ch を落とし、R(8+ch) = 0 は次の IRQ で
;     書く (VS_ENV の bit 6)。待ち行列が空になった直後に次の PLAY が入れば音を切らずに続けられる
;     (7T-BASIC 3.1 は PLAY をまたいでも切れ目なく鳴る)。
;   次の音は前の音の最後の IRQ で鳴らし始めるので、同じ高さの音が続くと切れ目なく続く。
; 入口: IRQ (core_irq から) / 出口: A, B, X, Y, CC 破壊。U 保存。RTI はしない
; 持ち越し: 声の番号と bit をスタックに置き、snd_mml (Y, U 保存) をまたいで持ち越す。Y = 声の状態。

                include "ABI.inc"

                section snd_irq
                export  snd_irq
                import  snd_mml


snd_irq
                lda     <WK_BEEPCNT
                beq     sq_voices
                deca
                sta     <WK_BEEPCNT
                bne     sq_voices
                lda     <WK_SNDACT
                anda    #$7F
                sta     <WK_SNDACT
                bita    #$01
                bne     sq_voices               ; 声 0 が鳴らしている
                ldd     #$0800                  ; R8 = 0
                lbsr    sq_psgw
sq_voices
                ldy     <WK_LIBBSS
                leay    LB_VOICE,y
                lda     #1
                pshs    a                       ; 1,s bit
                clr     ,-s                     ; 0,s 声の番号
sq_loop
                tst     ,s
                bne     sq_voice
                tst     <WK_SNDACT
                lbmi    sq_next                 ; BEEP 中は声 0 を進めない (BEEP が終わった IRQ で続けて鳴らす)
sq_voice
                lda     <WK_SNDACT
                anda    1,s
                bne     sq_active
                lda     VS_ENV,y
                bita    #VS_ENV_MUTE
                beq     sq_next
                anda    #$FF-VS_ENV_MUTE            ; 前の IRQ で終わった声を、続く PLAY が無ければここで消す
                sta     VS_ENV,y
                lda     ,s
                adda    #8
                clrb
                lbsr    sq_psgw
                bra     sq_next
sq_active
                ldd     VS_CNT,y
                beq     sq_fetch
                subd    #1
                std     VS_CNT,y
                bne     sq_next
sq_fetch
                lbsr    snd_mml
                bcs     sq_stop
                tsta
                beq     sq_stop
                cmpx    #0
                beq     sq_rest
                pshs    x                       ; 0,s 周期の上位、1,s 下位、2,s 声、3,s bit
                lda     2,s
                lsla
                ldb     1,s
                lbsr    sq_psgw                 ; R(2ch) = 下位
                lda     2,s
                lsla
                inca
                ldb     ,s
                lbsr    sq_psgw                 ; R(2ch+1) = 上位
                leas    2,s
                ldb     VS_ENV,y
                bpl     sq_vol
                lda     #11
                ldb     VS_MPER+1,y
                lbsr    sq_psgw
                lda     #12
                ldb     VS_MPER,y
                lbsr    sq_psgw
                lda     #13
                ldb     VS_ENV,y
                andb    #$0F
                lbsr    sq_psgw
                ldb     #$10
                bra     sq_volw
sq_vol
                ldb     VS_VOL,y
sq_volw
                lda     ,s
                adda    #8
                lbsr    sq_psgw
                bra     sq_next
sq_rest
                lda     ,s
                adda    #8
                clrb
                lbsr    sq_psgw
                bra     sq_next
sq_stop
                lda     VS_ENV,y
                ora     #VS_ENV_MUTE                ; 消すのは次の IRQ (続く PLAY が切れ目なく入れるように)
                sta     VS_ENV,y
                lda     1,s
                coma
                anda    <WK_SNDACT
                sta     <WK_SNDACT
sq_next
                leay    VS_SIZE,y
                lsl     1,s
                inc     ,s
                lda     ,s
                cmpa    #3
                lblo    sq_loop
                leas    2,s
sq_ret
                rts

; PSG のレジスタ A にデータ B を書く (IRQ の中なので割り込まれない)。A, CC 破壊
sq_psgw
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
