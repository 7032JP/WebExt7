; PRINT USING の数値欄 (整数・単精度・倍精度)
;
; con_using_scan で次の欄まで進め (欄の前の文字はそのまま出す。末尾に達したら先頭へ戻る)、FAC の値を当てる。
; 参照モデルは src/compiler/float/decimal.ts の parseNumField／formatUsingNum (1 文字も違わないこと)。
; 欄の読み方: 先頭の `+` → `**` (続く `¥` で ¥ も) か `¥¥` → `#` と `,` の並び → `.` と `#` の並び →
;   `^^^^` (ちょうど 4 個。5 個目以降はただの文字) → 先頭に `+` が無ければ末尾の `+` か `-`。
;   小数点より前の桁位置の数 (`+`、`**`、`¥¥`／`**¥` の `¥`、`#`、`,`) を P、小数点より後の `#` の数を F とする。
; 値の桁: num_to_digits で有効桁 (整数と単精度は 6、倍精度は 16) の桁列と指数 p (値 ≈ 0.d₁… × 10^p) を得て、
;   その桁列を欄の桁へ丸め直す (2 度丸め。端数 0.5 は上へ。丸めで桁が増えても正規化し直さない)。有効桁を超える桁は 0。
;   固定表示: 桁数 T = p + F。指数表示: 仮数の整数部の桁数 I = P − 1 (末尾の符号があれば P)、T = I + F、指数 = p − I。
;   丸めた桁列の最後の F 桁が小数部、残りが整数部 (足りなければ小数部の頭に 0)。値 0 は整数部が空、小数部が 0、指数 +00。
; 組み立て: 符号 (先頭の `+` なら `+`／`-`、末尾の符号が無ければ負のときだけ `-`)、¥、整数部 (固定表示で `,` が
;   あれば 3 桁ずつ区切る)、`.`、小数部、指数 (`E`／倍精度は `D`、符号、2 桁)。整数部が空のとき、桁が 1 つも無ければ
;   必ず `0` を、幅に余りがあれば `0` を整数部に置く。幅 (P + `.` + F + 指数の 4) を超えたら先頭に `%`、収まれば
;   左を空白 (`**` なら `*`) で埋める。最後に末尾の符号 (`+` は `+`／`-`、`-` は負なら `-`、正なら空白)。
;   負は丸めの結果が 0 でも負として扱う (`##.##` に −0.001 → `-0.00`)。
; 文字列欄に当たったら Type Mismatch (13)。
; 入口: FAC、B = 型 (0 = 整数を FAC に入れたもの、1 = 単精度、2 = 倍精度)
; 出口: A, B, X, Y, CC 破壊。U 保存。FAC は保存。WK_USINGBUF (出力の組立。32 B ごとに出す)、WK_NUMBUF を使う。WK_COL 更新
; 持ち越し: 欄の記述と途中の値は U で指すスタックの枠に置き (入口で U を積み、出口で戻す)、con_using_scan・
;   num_to_digits・con_print_raw (どれも U を保存し、呼び出し側のスタックの枠を触らない) をまたぐ。
;   桁列は WK_NUMBUF+32 から (num_to_digits の置き場)。WK_NUMBUF+31 は丸めの繰り上がりの置き場

                include "ABI.inc"

                section con_using_num
                export  con_using_num
                import  con_using_scan
                import  num_to_digits
                import  con_print_raw
                import  err_raise

us_pos          equ     WK_USING+1              ; 1B 書式内の位置 (con_using_scan と同じ)
un_dig          equ     WK_NUMBUF+32            ; 桁列
; 枠 (U から)
un_type         equ     0                       ; 1B 型
un_plus         equ     1                       ; 1B 先頭の `+`
un_star         equ     2                       ; 1B `**`
un_yen          equ     3                       ; 1B ¥
un_comma        equ     4                       ; 1B `,`
un_ipos         equ     5                       ; 1B P
un_dot          equ     6                       ; 1B `.`
un_frac         equ     7                       ; 1B F
un_expo         equ     8                       ; 1B `^^^^`
un_trail        equ     9                       ; 1B 末尾の符号 ('+'、'-'、0)
un_zero         equ     10                      ; 1B 値が 0
un_neg          equ     11                      ; 1B 負
un_p            equ     12                      ; 1B p (符号付き)
un_n            equ     13                      ; 1B 有効桁
un_t            equ     14                      ; 1B T (符号付き)
un_x            equ     15                      ; 1B 指数 (符号付き)
un_l            equ     16                      ; 1B 丸めた桁列の長さ L
un_start        equ     17                      ; 1B 桁列の先頭 (WK_NUMBUF の中のオフセット 31 か 32)
un_ic           equ     18                      ; 1B L − F (符号付き)
un_il           equ     19                      ; 1B 整数部の桁数
un_slen         equ     20                      ; 1B 出す文字列の長さ (埋め・`%`・末尾の符号を除く)
un_w            equ     21                      ; 1B 幅
un_ins          equ     22                      ; 1B 整数部に 0 を置く
un_cnt          equ     23                      ; 1B WK_USINGBUF にためた文字数
un_flen         equ     24                      ; 1B 書式の長さ
un_sgn          equ     25                      ; 1B 符号の文字 (0 なら出さない)
un_ncom         equ     26                      ; 1B 区切りの `,` の数
un_i            equ     27                      ; 1B 数え
un_g            equ     28                      ; 1B 区切りまでの桁数
un_size         equ     29

con_using_num
                pshs    u
                leas    -un_size,s
                tfr     s,u
                stb     un_type,u
                clrb
                lbsr    con_using_scan          ; A = 種類、WK_USING = 欄の先頭
                cmpa    #4
                lbne    un_tm
; ---- 欄を読む ----
                leax    un_plus,u
                ldb     #un_size-un_plus
un_clr
                clr     ,x+
                decb
                bne     un_clr
                ldx     #WK_USINGFMT
                ldb     ,x
                stb     un_flen,u
                ldx     1,x                     ; X = 書式の本体 (この中では動かない)
                ldb     <us_pos                 ; B = 読む位置
                lbsr    un_peek
                cmpa    #'+'
                bne     un_f1
                inc     un_plus,u
                inc     un_ipos,u
                incb
un_f1
                lbsr    un_peek
                cmpa    #'*'
                bne     un_f3
                incb
                lbsr    un_peek
                decb
                cmpa    #'*'
                bne     un_f4
                inc     un_star,u
                addb    #2
                inc     un_ipos,u
                inc     un_ipos,u
                lbsr    un_peek
                cmpa    #$5C                    ; `**¥`
                bne     un_f4
                inc     un_yen,u
                inc     un_ipos,u
                incb
                bra     un_f4
un_f3
                cmpa    #$5C
                bne     un_f4
                incb
                lbsr    un_peek
                decb
                cmpa    #$5C                    ; `¥¥`
                bne     un_f4
                inc     un_yen,u
                addb    #2
                inc     un_ipos,u
                inc     un_ipos,u
un_f4
                lbsr    un_peek
                cmpa    #'#'
                beq     un_f_h
                cmpa    #','
                bne     un_f5
                inc     un_comma,u
un_f_h
                inc     un_ipos,u
                incb
                bra     un_f4
un_f5
                cmpa    #'.'
                bne     un_f7
                inc     un_dot,u
                incb
un_f6
                lbsr    un_peek
                cmpa    #'#'
                bne     un_f7
                inc     un_frac,u
                incb
                bra     un_f6
un_f7
; `^^^^` (ちょうど 4 個そろったときだけ)
                pshs    b
                lda     #4
                sta     un_i,u
un_f8
                lbsr    un_peek
                cmpa    #'^'
                bne     un_f9
                incb
                dec     un_i,u
                bne     un_f8
                inc     un_expo,u
                leas    1,s
                bra     un_f10
un_f9
                puls    b                       ; そろわなければ `^` は欄に含めない
un_f10
                tst     un_plus,u
                bne     un_f11
                lbsr    un_peek
                cmpa    #'+'
                beq     un_f_t
                cmpa    #'-'
                bne     un_f11
un_f_t
                sta     un_trail,u
                incb
un_f11
                stb     <us_pos                 ; 欄の次へ
; ---- 値の桁 ----
                tst     <FAC_EXP
                bne     un_v1
                inc     un_zero,u
                bra     un_v2
un_v1
                lda     <FAC_SGN
                anda    #$80
                sta     un_neg,u
                ldb     #6
                lda     un_type,u
                cmpa    #2
                bne     un_v_n
                ldb     #16
un_v_n
                stb     un_n,u
                lbsr    num_to_digits           ; A = p
                sta     un_p,u
un_v2
; T と指数
                tst     un_expo,u
                beq     un_fixed
                lda     un_ipos,u
                tst     un_trail,u
                bne     un_e1
                deca                            ; I = P − 1
un_e1
                pshs    a                       ; 0,s = I
                adda    un_frac,u
                sta     un_t,u                  ; T = I + F
                lda     un_p,u
                suba    ,s+
                sta     un_x,u                  ; 指数 = p − I
                tst     un_zero,u
                beq     un_round
                clr     un_x,u
                bra     un_round
un_fixed
                lda     un_p,u
                adda    un_frac,u
                sta     un_t,u                  ; T = p + F
; ---- 桁列を T 桁へ丸める ----
un_round
                lda     #32
                sta     un_start,u
                clr     un_l,u
                tst     un_zero,u
                lbne    un_lay
                lda     un_t,u
                lbmi    un_lay                  ; T < 0: 桁は無い (L = 0)
                sta     un_l,u
                cmpa    un_n,u
                bhs     un_lay                  ; 有効桁を超える桁は 0 (丸めない)
                ldx     #un_dig
                lda     #'0'
                sta     -1,x                    ; 繰り上がりの置き場
                ldb     un_t,u
                lda     b,x
                cmpa    #'5'
                blo     un_lay
                leax    b,x                     ; X = T 桁目の次
un_r_l
                lda     ,-x
                inca
                cmpa    #'9'+1
                blo     un_r_s
                lda     #'0'
                sta     ,x
                bra     un_r_l
un_r_s
                sta     ,x
                ldx     #un_dig
                lda     -1,x
                cmpa    #'1'
                bne     un_lay
                dec     un_start,u              ; 繰り上がった: 1 桁増える
                inc     un_l,u
; ---- 整数部と小数部の桁数 ----
un_lay
                lda     un_l,u
                suba    un_frac,u
                sta     un_ic,u                 ; ic = L − F
                bpl     un_lay1
                clra
un_lay1
                sta     un_il,u                 ; 整数部の桁数 = max(ic, 0)
                tst     un_zero,u
                beq     un_lay2
                clr     un_il,u                 ; 0: 整数部は空、小数部は F 個の 0
                lda     un_frac,u
                nega
                sta     un_ic,u
un_lay2
; 区切りの `,` の数 (固定表示だけ)
                tst     un_expo,u
                bne     un_lay3
                tst     un_comma,u
                beq     un_lay3
                lda     un_il,u
                beq     un_lay3
                deca
                clrb
un_cm
                cmpa    #3
                blo     un_cm_d
                suba    #3
                incb
                bra     un_cm
un_cm_d
                stb     un_ncom,u
un_lay3
; 符号
                tst     un_plus,u
                beq     un_sg1
                lda     #'+'
                tst     un_neg,u
                beq     un_sg_s
                lda     #'-'
                bra     un_sg_s
un_sg1
                clra
                tst     un_trail,u
                bne     un_sg_s
                tst     un_neg,u
                beq     un_sg_s
                lda     #'-'
un_sg_s
                sta     un_sgn,u
; 長さ (0 を置く前)
                clrb
                tst     un_sgn,u
                beq     un_ln1
                incb
un_ln1
                addb    un_yen,u
                addb    un_il,u
                addb    un_ncom,u
                addb    un_dot,u
                addb    un_frac,u
                tst     un_expo,u
                beq     un_ln2
                addb    #4
un_ln2
                stb     un_slen,u
; 幅
                lda     un_ipos,u
                adda    un_dot,u
                adda    un_frac,u
                tst     un_expo,u
                beq     un_w1
                adda    #4
un_w1
                sta     un_w,u
; 整数部が空なら 0 を置くか
                tst     un_il,u
                bne     un_ins_d
                tst     un_frac,u
                beq     un_ins1                 ; 桁が 1 つも無い → 必ず置く
                ldb     un_slen,u
                cmpb    un_w,u
                bhs     un_ins_d
un_ins1
                inc     un_ins,u
                inc     un_slen,u
un_ins_d
; ---- 出力 ----
                clr     un_cnt,u
                ldb     un_slen,u
                cmpb    un_w,u
                bls     un_pad
                lda     #'%'
                lbsr    un_putc
                bra     un_body
un_pad
                lda     un_w,u
                suba    un_slen,u
                beq     un_body
                sta     un_i,u
                lda     #$20
                tst     un_star,u
                beq     un_pad_l
                lda     #'*'
un_pad_l
                lbsr    un_putc
                dec     un_i,u
                bne     un_pad_l
un_body
                lda     un_sgn,u
                beq     un_b1
                lbsr    un_putc
un_b1
                tst     un_yen,u
                beq     un_b2
                lda     #$5C                    ; ¥
                lbsr    un_putc
un_b2
; 整数部
                lda     un_il,u
                beq     un_b4
                sta     un_i,u
                clrb                            ; B = 桁の番号
; 区切りまでの桁数 g = il mod 3 (0 なら 3)
                lda     un_il,u
un_g1
                cmpa    #3
                bls     un_g2
                suba    #3
                bra     un_g1
un_g2
                sta     un_g,u
un_b3
                lbsr    un_rdig
                lbsr    un_putc
                incb
                dec     un_i,u
                beq     un_b4
                dec     un_g,u
                bne     un_b3
                lda     #3
                sta     un_g,u
                tst     un_ncom,u
                beq     un_b3
                lda     #','
                lbsr    un_putc
                bra     un_b3
un_b4
                tst     un_ins,u
                beq     un_b5
                lda     #'0'
                lbsr    un_putc
un_b5
                tst     un_dot,u
                beq     un_b6
                lda     #'.'
                lbsr    un_putc
un_b6
; 小数部 (F 個): ic ≥ 0 なら桁列の ic 番目から、ic < 0 なら −ic 個の 0 の後に桁列の先頭から
                lda     un_frac,u
                beq     un_b8
                sta     un_i,u
                ldb     un_ic,u
                bpl     un_b7
un_b7z
                lda     #'0'
                lbsr    un_putc
                dec     un_i,u
                beq     un_b8
                incb
                bne     un_b7z
un_b7
                lbsr    un_rdig
                lbsr    un_putc
                incb
                dec     un_i,u
                bne     un_b7
un_b8
; 指数
                tst     un_expo,u
                beq     un_b9
                lda     #'E'
                ldb     un_type,u
                cmpb    #2
                bne     un_e_l
                lda     #'D'
un_e_l
                lbsr    un_putc
                lda     #'+'
                ldb     un_x,u
                bpl     un_e_s
                lda     #'-'
                negb
un_e_s
                lbsr    un_putc
                lda     #'0'-1
un_e_10
                inca
                subb    #10
                bhs     un_e_10
                addb    #10+'0'
                lbsr    un_putc
                tfr     b,a
                lbsr    un_putc
un_b9
; 末尾の符号
                lda     un_trail,u
                beq     un_fl
                cmpa    #'+'
                bne     un_tr_m
                tst     un_neg,u
                beq     un_tr_p
                lda     #'-'
                bra     un_tr_p
un_tr_m
                lda     #$20
                tst     un_neg,u
                beq     un_tr_p
                lda     #'-'
un_tr_p
                lbsr    un_putc
un_fl
                lbsr    un_flush
                leas    un_size,s
                puls    u,pc
un_tm
                lda     #ERR_TYPE
                lbra    err_raise

; 書式の B 番目の文字 (書式の外なら 0)。入口: X = 本体、B = 位置 / 出口: A。B, X 保存、CC 破壊
un_peek
                cmpb    un_flen,u
                bhs     un_peek_0
                lda     b,x
                rts
un_peek_0
                clra
                rts

; 丸めた桁列の B 番目 (桁列の外なら '0')。出口: A。B, X, Y 保存、CC 破壊
un_rdig
                pshs    x,b
                addb    un_start,u              ; B = WK_NUMBUF の中の位置 (31〜)
                pshs    b
                lda     un_n,u
                adda    #32                     ; 桁列の終わり
                cmpa    ,s+
                bls     un_rd_z
                ldx     #WK_NUMBUF
                abx
                lda     ,x
                puls    b,x,pc
un_rd_z
                lda     #'0'
                puls    b,x,pc

; A の 1 文字を WK_USINGBUF にためる (32 文字で出す)。A, B, X, Y 保存、CC 破壊
un_putc
                pshs    x,b
                ldx     #WK_USINGBUF
                ldb     un_cnt,u
                sta     b,x
                incb
                stb     un_cnt,u
                cmpb    #32
                blo     un_pc_r
                bsr     un_flush
un_pc_r
                puls    b,x,pc

; ためた文字を出す。A, B, X, Y 保存、CC 破壊
un_flush
                pshs    y,x,b,a
                ldb     un_cnt,u
                beq     un_fl_r
                ldx     #WK_USINGBUF
                lbsr    con_print_raw
                clr     un_cnt,u
un_fl_r
                puls    a,b,x,y,pc

                end
