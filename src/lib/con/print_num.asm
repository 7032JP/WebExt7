; PRINT (実数)
;
; num_to_str で FAC を「符号桁 + 本体」にし、末尾に空白 1 個を付けて出す (例 ` 1.5 `、`-1E+06 `、0 は
; 単精度も倍精度も ` 0 `)。行末の折返しは con_print_int と同じ (符号と本体が行末までに収まらなければ先に改行する。末尾の空白は
; 数えない)。
; 入口: FAC、B = 0 (単精度) / 1 (倍精度)
; 出口: A, B, X, Y, CC 破壊。U 保存。FAC は保存。WK_COL 更新。WK_NUMBUF を使う
; 持ち越し: 長さをスタックに置き、con_newline (A, B, X, Y 破壊) をまたぐ。
;   本体は WK_NUMBUF (con_newline・con_print_raw は触らない)

                include "ABI.inc"

                section con_print_num
                export  con_print_num
                import  num_to_str
                import  con_newline
                import  con_print_raw

con_print_num
                lbsr    num_to_str              ; X = WK_NUMBUF、B = 長さ
                lda     #$20
                sta     b,x                     ; 末尾の空白
                pshs    b
                addb    <WK_COL
                cmpb    <WK_WIDTH
                bls     pn_put                  ; 行末までに収まる
                lbsr    con_newline
pn_put
                ldx     #WK_NUMBUF
                puls    b
                incb                            ; 末尾の空白も出す
                lbra    con_print_raw

                end
