; TIME$ (参照)
;
; 時計の正はサブシステムのタイマー T1 に置く。参照のたびに READ TIMER を
; 発行し、時・分・秒を "HH:MM:SS" (2 桁ずつ、0 詰め) にして一時スロットへ写す。
; 入口: なし / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存。WK_STRBUF を使う
; 持ち越し: 時・分・秒をスタックに置き、con_sub_release をまたいで持ち越す。

                include "ABI.inc"

                section time_get
                export  time_get
                import  con_subcmd
                import  con_sub_halt
                import  con_sub_release
                import  str_tmp_push
                import  str_copy_buf


time_get
                lda     #SCMD_READTIMER
                clrb
                lbsr    con_subcmd              ; 実行完了まで待つ
                lbsr    con_sub_halt            ; 戻り値を読むため共有 RAM を開く
                ldb     SH_TIMER_T1+2                 ; 秒
                pshs    b
                ldb     SH_TIMER_T1+1                 ; 分
                pshs    b
                ldb     SH_TIMER_T1                   ; 時
                pshs    b                       ; 0,s 時、1,s 分、2,s 秒
                lbsr    con_sub_release
                ldy     #WK_STRBUF
                lda     #8
                sta     ,y+                     ; 長さ 8
                puls    b
                bsr     tg_two
                lda     #':'
                sta     ,y+
                puls    b
                bsr     tg_two
                lda     #':'
                sta     ,y+
                puls    b
                bsr     tg_two
                lbsr    str_tmp_push            ; X = スロット (Y 保存)
                lbra    str_copy_buf            ; X 保存。戻り値 X = スロット

; B (0〜99) を 10 進 2 桁にして ,Y+ へ。A, B, CC 破壊
tg_two
                lda     #'0'-1
tg_ten
                inca
                subb    #10
                bcc     tg_ten
                addb    #'0'+10
                sta     ,y+
                stb     ,y+
                rts

                end
