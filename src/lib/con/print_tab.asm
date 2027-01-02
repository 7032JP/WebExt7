; PRINT TAB(n)
;
; 桁位置 n (0 始まり) まで空白を詰める。規則:
;   - n は CON_WIDTH (40) で割った余りにする (TAB(45) は 5 桁目、TAB(40)・TAB(80) は 0 桁目)
;   - 既にその桁にいれば何もしない (`"ABC";TAB(3)` は詰めない)
;   - 現在の桁より後ろなら、その桁まで空白を出す
;   - 現在の桁より前なら、改行してから行頭からその桁まで空白を出す (`"ABCD";TAB(3)` は次の行の 3 桁目)
; B は 8 ビットなので、呼び出し側は n が 255 を超えるとき n を 40 で割った余りを渡す
; (余りは同じ値になる)。
; 入口: B = 桁位置 (0〜255) / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: 目標桁をスタックに置き、con_newline (A, B, X, Y 破壊) をまたぐ。

                include "ABI.inc"

                section con_print_tab
                export  con_print_tab
                import  con_newline
                import  con_print_spc

con_print_tab
tab_mod
                cmpb    #CON_WIDTH
                blo     tab_target
                subb    #CON_WIDTH
                bra     tab_mod
tab_target
                cmpb    <WK_COL
                beq     tab_done                ; 既にその桁
                bhi     tab_fill                ; 後ろ → 空白で詰める
                pshs    b
                lbsr    con_newline             ; 前 → 改行して行頭から
                puls    b
                tstb
                beq     tab_done                ; 行頭が目標なら終わり
tab_fill
                subb    <WK_COL                 ; 詰める個数 = 目標 - 現在
                lbra    con_print_spc
tab_done
                rts

                end
