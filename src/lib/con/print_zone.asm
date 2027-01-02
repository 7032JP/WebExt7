; PRINT の `,` (ゾーン区切り)
;
; ゾーン幅は CON_ZONE (14) で、40 桁の 1 行に 2 ゾーン。
; 規則:
;   - 現在の桁が 0 または 14 (ゾーンの先頭) なら何もしない (`PRINT ,5` は 5 が行頭に出る)
;   - 0 < 桁 < 14 なら 14 桁目まで空白を詰める
;   - 桁 > 14 なら改行する (桁 15〜39 のすべて。28 桁目も改行する)
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: なし

                include "ABI.inc"

                section con_print_zone
                export  con_print_zone
                import  con_newline
                import  con_print_spc

con_print_zone
                ldb     <WK_COL
                beq     zone_done               ; 行頭
                cmpb    #CON_ZONE
                beq     zone_done               ; ゾーン 2 の先頭
                bhi     zone_nl
                negb
                addb    #CON_ZONE               ; 14 - 桁
                lbra    con_print_spc
zone_nl
                lbra    con_newline
zone_done
                rts

                end
