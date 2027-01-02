; PRINT USING の数値欄 (整数)
;
; 整数の値を FAC (展開形) に入れて con_using_num へ渡す薄い入口 (欄の読み方・`.`・`^^^^`・`%`・符号の規則は
; con_using_num)。
; 整数は FAC の仮数の上位 2 B に正確に収まる (−32768 は絶対値 32768 を符号なしとして入れる)。
; 例: `###` に -5 → ` -5`、1234 → `%1234`。`**##` に -5 → `**-5`。`\\##` に -5 → ` -\5`。
;   `+#` に -123 → `%-123`。`#+` に -123 → `%123-`。`##-` に 5 → ` 5 `。`#,###` に 1234 → `1,234`。
;   `##.##` に 5 → ` 5.00`。`#.#^^^^` に 7 → `0.7E+01`。
; 文字列欄に当たったら Type Mismatch (13) (con_using_num)。
; 入口: D = 値
; 出口: A, B, X, Y, CC 破壊。U 保存。FAC を書き換える。WK_USINGBUF、WK_NUMBUF を使う。WK_COL 更新
; 持ち越し: なし (FAC を作ってから con_using_num へ飛ぶ)

                include "ABI.inc"

                section con_using_int
                export  con_using_int
                import  con_using_num

con_using_int
                clr     <FAC_SGN
                clr     <FAC_M+2
                clr     <FAC_M+3
                clr     <FAC_M+4
                clr     <FAC_M+5
                clr     <FAC_M+6
                cmpd    #0
                bne     uin_nz
                clr     <FAC_EXP
                bra     uin_go
uin_nz
                bpl     uin_pos
                pshs    a
                lda     #FLT_SIGN
                sta     <FAC_SGN
                puls    a
                coma
                comb
                addd    #1                      ; |値| (-32768 は $8000 のまま符号なし 32768)
uin_pos
                pshs    b
                ldb     #FLT_BIAS+16
                stb     <FAC_EXP
                puls    b
uin_norm
                tsta
                bmi     uin_st
                dec     <FAC_EXP
                lslb
                rola
                bra     uin_norm
uin_st
                std     <FAC_M
uin_go
                clrb                            ; 型 0 = 整数を FAC に入れたもの
                lbra    con_using_num

                end
