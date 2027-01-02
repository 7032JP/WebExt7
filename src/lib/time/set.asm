; TIME$= (時計を合わせる)
;
; 書式は "HH:MM:SS" だけを受け付ける (8 文字、時・分・秒は 2 桁の数字、区切りは `:`。時 24 以上、
; 分・秒 60 以上は誤り 5)。
; T1 だけを書き換え (RS = bit 1)、20 ms の桁は 0 にする。続けて割込予約時刻までの残りを
; 計算し直す (time_alarm を X = 0 で呼ぶ)。
; 入口: X = ディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: パラメータ列 (6 B) をスタックに置き、ts_pair をまたいで持ち越す。

                include "ABI.inc"

                section time_set
                export  time_set
                import  con_subcmd
                import  time_alarm
                import  err_raise


time_set
                leas    -6,s                    ; 0,s RS、1,s TC、2,s 時、3,s 分、4,s 秒、5,s 20 ms
                ldb     ,x
                cmpb    #8
                bne     ts_err
                ldx     1,x                     ; 本体
                bsr     ts_pair
                bcs     ts_err
                cmpb    #24
                bhs     ts_err
                stb     2,s
                bsr     ts_colon
                bne     ts_err
                bsr     ts_pair
                bcs     ts_err
                cmpb    #60
                bhs     ts_err
                stb     3,s
                bsr     ts_colon
                bne     ts_err
                bsr     ts_pair
                bcs     ts_err
                cmpb    #60
                bhs     ts_err
                stb     4,s
                clr     5,s
                clr     1,s
                lda     #TIMER_RS_T1
                sta     ,s
                tfr     s,x
                ldb     #6
                lda     #SCMD_SETTIMER
                lbsr    con_subcmd
                leas    6,s
                ldx     #0
                lbra    time_alarm              ; 残りの計算し直し (戻り先は呼び出し元)
ts_err
                leas    6,s
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ,X+ の 2 文字を 10 進 2 桁として B に。数字でなければ C = 1。A, CC 破壊
ts_pair
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ts_bad
                ldb     #10
                mul                             ; B = 十の位 × 10 (A = 0)
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ts_bad
                pshs    a
                addb    ,s+
                andcc   #$FE                    ; C = 0
                rts
ts_bad
                orcc    #$01                    ; C = 1
                rts

; ,X+ が `:` なら Z = 1。A, CC 破壊
ts_colon
                lda     ,x+
                cmpa    #':'
                rts

                end
