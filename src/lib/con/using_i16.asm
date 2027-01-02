; PRINT USING の数値欄 (整数だけで閉じる欄)
;
; con_using_scan で次の欄まで進め (欄の前の文字はそのまま出す。末尾に達したら先頭へ戻る)、D の整数を当てる。
; con_using_num に整数 (型 0) を渡したときと 1 文字も違わない結果を、浮動小数と num 群を使わずに作る。
; 参照モデルは src/compiler/float/decimal.ts の parseNumField／formatUsingNum (値が整数で、欄に `.` と `^^^^` が無いとき)。
; 使える欄: `#` と `,` の並び、先頭の `+`、`**`、`¥¥`、`**¥`、先頭に `+` が無いときの末尾の `+`／`-`。
;   欄に `.` (`+.#`、`.#` を含む) か `^^^^` がある書式には使えない (コンパイラは書式が定数で、どの数値欄にも
;   `.` と `^^^^` が無いときだけこの入口を選ぶ)。
; 規則 (con_using_num の整数の場合と同じ): 桁は |値| の 10 進 (先頭の 0 なし。値 0 は桁なしで整数部に `0` を置く)。
;   P = 小数点より前の桁位置の数 (`+`、`**`、`¥¥`／`**¥` の `¥`、`#`、`,`)。符号 (先頭の `+` なら `+`／`-`、
;   末尾の符号が無ければ負のときだけ `-`)、¥、桁 (`,` があれば 3 桁ずつ区切る)。長さが P を超えたら先頭に `%`、
;   収まれば左を空白 (`**` なら `*`) で埋める。最後に末尾の符号 (`+` は `+`／`-`、`-` は負なら `-`、正なら空白)。
;   例: `###` に -5 → ` -5`、1234 → `%1234`。`**##` に -5 → `**-5`。`\\##` に -5 → ` -\5`。
;   `+#` に -123 → `%-123`。`#+` に -123 → `%123-`。`##-` に 5 → ` 5 `。`#,###` に 1234 → `1,234`。
; 文字列欄に当たったら Type Mismatch (13)。
; 入口: D = 値
; 出口: A, B, X, Y, CC 破壊。U 保存。WK_USINGBUF (出力の組立。32 B ごとに出す)、WK_NUMBUF (桁) を使う。WK_COL 更新
; 持ち越し: 値と欄の記述は U で指すスタックの枠に置き (入口で U を積み、出口で戻す)、con_using_scan・
;   int_udiv16・con_print_raw (どれも U を保存し、呼び出し側のスタックの枠を触らない) をまたぐ。
;   桁は WK_NUMBUF の先頭から上の桁の順に置く。

                include "ABI.inc"

                section con_using_i16
                export  con_using_i16
                import  con_using_scan
                import  int_udiv16
                import  con_print_raw
                import  err_raise

us_pos          equ     WK_USING+1              ; 1B 書式内の位置 (con_using_scan と同じ)
; 枠 (U から)
ui_val          equ     0                       ; 2B 値
ui_plus         equ     2                       ; 1B 先頭の `+`
ui_star         equ     3                       ; 1B `**`
ui_yen          equ     4                       ; 1B ¥
ui_comma        equ     5                       ; 1B `,`
ui_ipos         equ     6                       ; 1B P (= 幅)
ui_trail        equ     7                       ; 1B 末尾の符号 ('+'、'-'、0)
ui_neg          equ     8                       ; 1B 負
ui_nd           equ     9                       ; 1B 桁数 (値 0 は 0)
ui_sgn          equ     10                      ; 1B 符号の文字 (0 なら出さない)
ui_slen         equ     11                      ; 1B 出す文字列の長さ (埋め・`%`・末尾の符号を除く)
ui_cnt          equ     12                      ; 1B WK_USINGBUF にためた文字数
ui_i            equ     13                      ; 1B 数え
ui_g            equ     14                      ; 1B 区切りまでの桁数
ui_flen         equ     15                      ; 1B 書式の長さ
ui_size         equ     16

ui_tm
                lda     #ERR_TYPE
                lbra    err_raise

; 書式の B 番目の文字 (書式の外なら 0)。入口: X = 本体、B = 位置 / 出口: A。B, X 保存、CC 破壊
ui_peek
                cmpb    ui_flen,u
                bhs     ui_peek_0
                lda     b,x
                rts
ui_peek_0
                clra
                rts

con_using_i16
                pshs    u
                leas    -ui_size,s
                tfr     s,u
                std     ui_val,u
                leax    ui_plus,u
                ldb     #ui_size-ui_plus
ui_clr
                clr     ,x+
                decb
                bne     ui_clr
                lbsr    con_using_scan          ; B = 0。A = 種類、WK_USING = 欄の先頭
                cmpa    #4
                bne     ui_tm
; ---- 欄を読む ----
                ldx     #WK_USINGFMT
                ldb     ,x
                stb     ui_flen,u
                ldx     1,x                     ; X = 書式の本体 (この中では動かない)
                ldb     <us_pos                 ; B = 読む位置
                bsr     ui_peek
                cmpa    #'+'
                bne     ui_f1
                inc     ui_plus,u
                inc     ui_ipos,u
                incb
ui_f1
                bsr     ui_peek
                cmpa    #'*'
                bne     ui_f3
                incb
                bsr     ui_peek
                decb
                cmpa    #'*'
                bne     ui_f4
                inc     ui_star,u
                addb    #2
                inc     ui_ipos,u
                inc     ui_ipos,u
                bsr     ui_peek
                cmpa    #$5C                    ; `**¥`
                bne     ui_f4
                inc     ui_yen,u
                inc     ui_ipos,u
                incb
                bra     ui_f4
ui_f3
                cmpa    #$5C
                bne     ui_f4
                incb
                bsr     ui_peek
                decb
                cmpa    #$5C                    ; `¥¥`
                bne     ui_f4
                inc     ui_yen,u
                addb    #2
                inc     ui_ipos,u
                inc     ui_ipos,u
ui_f4
                bsr     ui_peek
                cmpa    #'#'
                beq     ui_fh
                cmpa    #','
                bne     ui_f5
                inc     ui_comma,u
ui_fh
                inc     ui_ipos,u
                incb
                bra     ui_f4
ui_f5
                tst     ui_plus,u               ; A = 欄の続きの文字 (`.`・`^^^^` は来ない)
                bne     ui_f6
                cmpa    #'+'
                beq     ui_ft
                cmpa    #'-'
                bne     ui_f6
ui_ft
                sta     ui_trail,u
                incb
ui_f6
                stb     <us_pos                 ; 欄の次へ
; ---- 値の桁 ----
                ldd     ui_val,u
                beq     ui_v3                   ; 0: 桁なし
                bpl     ui_v1
                inc     ui_neg,u
                coma
                comb
                addd    #1                      ; |値| (-32768 は $8000 のまま符号なし 32768)
ui_v1
                ldx     #10
                lbsr    int_udiv16              ; D = 商、X = 余り
                exg     d,x
                addb    #'0'
                pshs    b                       ; 下の桁から積む (0,s が最上位になる)
                inc     ui_nd,u
                tfr     x,d
                leax    ,x
                bne     ui_v1
                ldx     #WK_NUMBUF
                ldb     ui_nd,u
ui_v2
                lda     ,s+
                sta     ,x+
                decb
                bne     ui_v2
ui_v3
; ---- 符号 ----
                tst     ui_plus,u
                beq     ui_s1
                lda     #'+'
                tst     ui_neg,u
                beq     ui_ss
                lda     #'-'
                bra     ui_ss
ui_s1
                clra
                tst     ui_trail,u
                bne     ui_ss
                tst     ui_neg,u
                beq     ui_ss
                lda     #'-'
ui_ss
                sta     ui_sgn,u
; ---- 長さ ----
                clrb
                tsta
                beq     ui_l1
                incb
ui_l1
                addb    ui_yen,u
                addb    ui_nd,u
                lda     ui_nd,u
                bne     ui_l2
                incb                            ; 値 0: 整数部に `0` を置く
                bra     ui_l4
ui_l2
                tst     ui_comma,u
                beq     ui_l4
                deca                            ; 区切りの `,` の数 = (桁数 − 1) ÷ 3
ui_l3
                cmpa    #3
                blo     ui_l4
                suba    #3
                incb
                bra     ui_l3
ui_l4
                stb     ui_slen,u
                bra     ui_out

; A の 1 文字を WK_USINGBUF にためる (32 文字で出す)。A, B, X, Y 保存、CC 破壊
ui_putc
                pshs    x,b
                ldx     #WK_USINGBUF
                ldb     ui_cnt,u
                sta     b,x
                incb
                stb     ui_cnt,u
                cmpb    #32
                blo     ui_pc_r
                bsr     ui_flush
ui_pc_r
                puls    b,x,pc

; ためた文字を出す。A, B, X, Y 保存、CC 破壊
ui_flush
                pshs    y,x,b,a
                ldb     ui_cnt,u
                beq     ui_fl_r
                ldx     #WK_USINGBUF
                lbsr    con_print_raw
                clr     ui_cnt,u
ui_fl_r
                puls    a,b,x,y,pc

; ---- 出力 ----
ui_out
                cmpb    ui_ipos,u
                bls     ui_pad
                lda     #'%'
                bsr     ui_putc
                bra     ui_body
ui_pad
                lda     ui_ipos,u
                suba    ui_slen,u
                beq     ui_body
                sta     ui_i,u
                lda     #$20
                tst     ui_star,u
                beq     ui_pl
                lda     #'*'
ui_pl
                bsr     ui_putc
                dec     ui_i,u
                bne     ui_pl
ui_body
                lda     ui_sgn,u
                beq     ui_b1
                bsr     ui_putc
ui_b1
                tst     ui_yen,u
                beq     ui_b2
                lda     #$5C                    ; ¥
                bsr     ui_putc
ui_b2
                lda     ui_nd,u
                bne     ui_g1
                lda     #'0'
                bsr     ui_putc
                bra     ui_b5
; 区切りまでの桁数 g = 桁数 mod 3 (0 なら 3)
ui_g1
                cmpa    #3
                bls     ui_g2
                suba    #3
                bra     ui_g1
ui_g2
                sta     ui_g,u
                clrb                            ; B = 桁の番号
ui_b3
                ldx     #WK_NUMBUF
                lda     b,x
                bsr     ui_putc
                incb
                cmpb    ui_nd,u
                beq     ui_b5
                dec     ui_g,u
                bne     ui_b3
                lda     #3
                sta     ui_g,u
                tst     ui_comma,u
                beq     ui_b3
                lda     #','
                lbsr    ui_putc
                bra     ui_b3
ui_b5
; ---- 末尾の符号 ----
                lda     ui_trail,u
                beq     ui_fl
                cmpa    #'+'
                bne     ui_tr_m
                tst     ui_neg,u
                beq     ui_tr_p
                lda     #'-'
                bra     ui_tr_p
ui_tr_m
                lda     #$20
                tst     ui_neg,u
                beq     ui_tr_p
                lda     #'-'
ui_tr_p
                lbsr    ui_putc
ui_fl
                lbsr    ui_flush
                leas    ui_size,s
                puls    u,pc

                end
