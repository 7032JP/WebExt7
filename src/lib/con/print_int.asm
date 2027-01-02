; PRINT (符号付き 16 ビット整数)
;
; 数値の表示形式: 正の数は先頭に空白 1 個、負の数は `-`、
; 続けて 10 進の桁、末尾に空白 1 個 (例 ` 12 `、`-1 `)。-32768 も正しく出す (絶対値 32768 を
; 符号なしとして int_udiv16 で桁に分ける)。
; 行末の折返し: 符号と桁 (末尾の空白を除く) が行末までに収まらないときは
; 先に改行する。末尾の空白は数えない (36 文字の後の ` 123` は同じ行に収まり、末尾の空白が次の行へ
; 回って空行になる)。
; 入口: D = 値 / 出口: A, B, X, Y, CC 破壊。U 保存。WK_TMP を一時に使う。WK_COL 更新
; 持ち越し: WK_TMP (文字数) は int_udiv16・con_newline・con_print_raw を、WK_TMP+1 (符号文字) は int_udiv16 を
;   またいで持ち越す (int_udiv16 は DP ワークを触らない。con_newline / con_print_raw は
;   WK_TMP を触らない)。文字はスタックに積み、X は con_print_raw の直前に設定し直す。

                include "ABI.inc"

                section con_print_int
                export  con_print_int
                import  int_udiv16
                import  con_newline
                import  con_print_raw

pint_cnt        equ     WK_TMP                  ; 1B 符号 + 桁の文字数
pint_sign       equ     WK_TMP+1                ; 1B 符号文字 (' ' または '-')

con_print_int
                pshs    d                       ; 値を退避 (末尾で捨てる)
                ldb     #$20
                stb     <pint_sign              ; 仮に正
                pshs    b                       ; 0,s = 末尾の空白、1,s = 値 (2B)
                ldd     1,s
                bpl     pint_abs
                ldb     #'-'
                stb     <pint_sign
                ldd     1,s
                coma
                comb
                addd    #1                      ; |値| (-32768 は $8000 のまま符号なし 32768)
pint_abs
                clr     <pint_cnt
pint_loop
                ldx     #10
                lbsr    int_udiv16              ; D = D/10、X = 余り
                exg     d,x                     ; D = 余り、X = 商
                addb    #'0'
                pshs    b                       ; 下位桁から積む (0,s が最上位になる)
                inc     <pint_cnt
                tfr     x,d
                cmpd    #0
                bne     pint_loop
                ldb     <pint_sign
                pshs    b                       ; 符号文字
                inc     <pint_cnt
                ldb     <pint_cnt
                addb    <WK_COL
                cmpb    <WK_WIDTH
                bls     pint_put                ; 行末までに収まる
                lbsr    con_newline             ; 収まらない → 項目ごと次の行へ
pint_put
                leax    ,s
                ldb     <pint_cnt
                incb                            ; 末尾の空白も出す
                lbsr    con_print_raw
                ldb     <pint_cnt
                addb    #3                      ; 末尾の空白 1 + 退避した値 2 も捨てる
                leas    b,s
                rts

                end
