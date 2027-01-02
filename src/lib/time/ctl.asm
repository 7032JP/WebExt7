; TIME ON／OFF／STOP、INTERVAL ON／OFF／STOP、KEY(n) ON／OFF／STOP
;
; 状態は WK_EVMODE (INTERVAL は bit 0〜1、TIME は bit 2〜3。EVM_OFF / EVM_ON / EVM_STOP)、
; KEY(n) は LIBBSS の LB_EVENT の状態欄 (EVT_KEYMODE + (n − 1) ÷ 2。1 キー 4 ビット) に置く。
;   OFF:  INTERVAL・TIME は保留も捨てる (WK_EVENT の該当ビットを落とす)。KEY(n) は状態だけを変える。
;   ON:   OFF からの ON は計数を最初からやり直す (INTERVAL は WK_INTVCNT ← WK_INTVLOAD、TIME は
;         time_alarm を X = 0 で呼んで予約時刻までの残りを計算し直す)。STOP からの ON は保留を残す
;         (次の文の切れ目で time_evpoll が呼ぶ)。
;   STOP: 呼び出しだけを保留する (計数は続ける)。
; WK_EVENT と WK_EVMODE は IRQ を止めて書き換える (time_irq が同じバイトを読み書きするため)。
; 入口: A = 対象 (0 TIME、1 INTERVAL、2 + n KEY(n)、n = 1〜10)、B = 状態 (0 OFF、1 ON、2 STOP)
; 出口: A, B, X, Y, CC 破壊。U 保存。範囲外は Illegal Function Call (5)
; 持ち越し: 対象と状態をスタックに置き、time_alarm をまたいで持ち越す。
; LB_EVENT の内訳 (time 群の内部。time_on_set、time_evpoll と同じ値。ABI.inc の EVT_xxx):
;   EVT_INTV 0 (2 B) ON INTERVAL の飛び先、EVT_TIME 2 (2 B) ON TIME の飛び先、EVT_KEY 4 (20 B) ON KEY(1〜10)、
;   EVT_KEYMODE 24 (5 B) KEY(n) の状態 (n − 1 が偶数なら上位 4 ビット、奇数なら下位 4 ビット)、
;   EVT_KEYPEND 29 (2 B) KEY(n) の保留 (ビット n − 1)。31 は予約。

                include "ABI.inc"


                section time_ctl
                export  time_ctl
                import  time_alarm
                import  err_raise


time_ctl
                cmpb    #EVM_STOP
                lbhi    ct_err
                cmpa    #12
                lbhi    ct_err
                cmpa    #2
                lbeq    ct_err                  ; 2 + n の n は 1〜10
                pshs    a,b                     ; 0,s 対象、1,s 状態
                tsta
                beq     ct_time
                cmpa    #1
                beq     ct_intv
; KEY(n)
                suba    #3                      ; k = n − 1 (0〜9)
                ldx     <WK_LIBBSS
                leax    LB_EVENT+EVT_KEYMODE,x
                lsra                            ; A = k ÷ 2、C = k の奇偶
                leax    a,x
                bcs     ct_key_lo
                lslb
                lslb
                lslb
                lslb
                lda     ,x
                anda    #$0F
                bra     ct_key_put
ct_key_lo
                lda     ,x
                anda    #$F0
ct_key_put
                pshs    b
                ora     ,s+
                sta     ,x
                bra     ct_done
; INTERVAL (bit 0〜1)
ct_intv
                pshs    cc
                orcc    #$10
                lda     <WK_EVMODE
                anda    #$03
                pshs    a                       ; 0,s 前の状態、1,s CC、2,s 対象、3,s 状態
                ldb     3,s
                bne     ct_intv_on
                lda     <WK_EVENT               ; OFF: 保留を捨てる
                anda    #$FF-EV_INTERVAL
                sta     <WK_EVENT
                bra     ct_intv_set
ct_intv_on
                cmpb    #EVM_ON
                bne     ct_intv_set
                tst     ,s
                bne     ct_intv_set             ; STOP → ON は保留を残す
                ldd     <WK_INTVLOAD            ; OFF → ON: 計数をやり直す
                std     <WK_INTVCNT
                ldd     <WK_INTVLOAD_LO
                std     <WK_INTVCNT_LO
ct_intv_set
                lda     <WK_EVMODE
                anda    #$FC
                ora     3,s
                sta     <WK_EVMODE
                leas    1,s
                puls    cc
                bra     ct_done
; TIME (bit 2〜3)
ct_time
                lda     <WK_EVMODE
                anda    #$0C
                bne     ct_time_mode            ; OFF でなければやり直さない
                ldb     1,s
                cmpb    #EVM_ON
                bne     ct_time_mode
                ldx     #0
                lbsr    time_alarm              ; OFF → ON: 予約時刻までの残りを計算し直す
ct_time_mode
                pshs    cc
                orcc    #$10
                ldb     2,s                     ; 状態
                bne     ct_time_keep
                lda     <WK_EVENT               ; OFF: 保留を捨てる
                anda    #$FF-EV_TIME
                sta     <WK_EVENT
ct_time_keep
                lslb
                lslb
                lda     <WK_EVMODE
                anda    #$F3
                pshs    b
                ora     ,s+
                sta     <WK_EVMODE
                puls    cc
ct_done
                leas    2,s
                rts
ct_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
