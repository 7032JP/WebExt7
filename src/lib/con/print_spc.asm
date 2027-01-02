; PRINT SPC(n)
;
; 空白を n 個 (0〜255) 表示する。項目単位の行末折返しは行わず、行末に達した分はその場から
; 次の行へ回る (`"ABCD";SPC(38);"P"` は P が次の行の 3 桁目に出る)。
; 桁は con_print_raw が進める。
; 入口: B = 個数 / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: 残り個数をスタックに置き、con_print_raw (A, B, X, Y 破壊) をまたぐ。

                include "ABI.inc"

                section con_print_spc
                export  con_print_spc
                import  con_print_raw

con_print_spc
                pshs    b                       ; 0,s = 残り
spc_next
                ldb     ,s
                beq     spc_done
                cmpb    #spc_blanks_len
                bls     spc_chunk
                ldb     #spc_blanks_len
spc_chunk
                pshs    b                       ; 0,s = 今回、1,s = 残り
                leax    spc_blanks,pcr
                lbsr    con_print_raw
                puls    b
                negb
                addb    ,s                      ; 残り -= 今回
                stb     ,s
                bra     spc_next
spc_done
                leas    1,s
                rts

spc_blanks      fcc     "                                        "
spc_blanks_len  equ     *-spc_blanks            ; 40 (= CON_WIDTH)

                end
