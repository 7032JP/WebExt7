; WIDTH [桁数][,行数]
;
; 桁数は 40 か 80、行数は 20 か 25 で、外は err_raise (5) で何も変えない。WK_WIDTH / WK_LINES を
; 置いてから con_console に「開始行 0、行数 = 使える行数全部、機能キー行と単色表示はそのまま
; (桁数を省いたときは 0)」を渡して INIT をやり直す (画面消去、カーソルは左上)。
; 入口: D = 桁数 (−1 省略)、X = 行数 (−1 省略) / 出口: A, B, X, Y, CC 破壊。U 保存。
;       WK_WIDTH、WK_LINES、WK_COL = 0、WK_ROW = 0
; 持ち越し: なし (con_console の引数はスタックに積む)

                include "ABI.inc"

                section con_width
                export  con_width
                import  con_console
                import  err_raise

con_width
                cmpx    #-1
                beq     wd_cols
                cmpx    #20
                beq     wd_cols
                cmpx    #25
                bne     wd_err
wd_cols
                cmpd    #-1
                beq     wd_keepcols
                cmpd    #40
                beq     wd_set
                cmpd    #80
                bne     wd_err
wd_set
                stb     <WK_WIDTH
                ldy     #WK_GFX
                ldb     GFX_PFROW,y
                lda     GFX_MONO,y
                bra     wd_lines
wd_keepcols
                clra                            ; 桁数の省略: 機能キー行と単色表示を 0 に
                clrb
wd_lines
                pshs    a,b                     ; 0,s = 単色表示、1,s = 機能キー行
                cmpx    #-1
                beq     wd_call
                tfr     x,d
                stb     <WK_LINES
wd_call
                clra
                clrb
                pshs    d                       ; 開始行 0
                ldb     <WK_LINES
                tst     3,s
                beq     wd_n
                subb    #2                      ; 機能キー行の 2 行
wd_n
                pshs    d                       ; 行数
                ldb     5,s
                pshs    d                       ; 機能キー行
                ldb     6,s
                pshs    d                       ; 単色表示
                lbsr    con_console
                leas    10,s
                rts
wd_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
