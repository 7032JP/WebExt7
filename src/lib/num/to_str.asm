; 実数を PRINT／STR$ の形式の文字列へ
;
; FAC を WK_NUMBUF の先頭に「符号桁 (正は空白、負は `-`) + 本体」の文字列にする (末尾の空白は付けない)。
; 参照モデルは src/compiler/float/decimal.ts の formatNumber (1 文字も違わないこと):
;   num_to_digits で有効桁 (単精度 6、倍精度 16) の桁列 d₁…d_n と指数 p (値 ≈ 0.d₁… × 10^p) を得て、
;   末尾の 0 を落とした桁数を k とする。固定表示に要る桁数 (p > 0 なら max(p, k)、p ≤ 0 なら k − p) が
;   有効桁以下なら固定表示 (`123`、`1.5`、`.0025`。整数部が 0 なら先頭の 0 を出さない)、超えたら
;   指数表示 d₁[.d₂…d_k] に `E` (単精度)／`D` (倍精度)、符号、2 桁 (`1E+06`、`1.23E-05`、`1D+17`)。
;   0 は単精度も倍精度も ` 0` (`PRINT 0#` は ` 0 `)。
; 入口: FAC、B = 0 (単精度) / 1 (倍精度)
; 出口: X = WK_NUMBUF、B = 長さ (2〜22)。A, Y, CC 破壊。U 保存。FAC は保存
; 持ち越し: 精度・桁数・指数はスタック (num_to_digits は呼び出し側のスタックを触らない)。
;   桁列は WK_NUMBUF+32 から (num_to_digits の置き場)。文字列は WK_NUMBUF の先頭から組み立てる (重ならない)

                include "ABI.inc"

                section num_to_str
                export  num_to_str
                import  num_to_digits

ts_dig          equ     WK_NUMBUF+32            ; num_to_digits の桁列
; 枠 (S から)
ts_prec         equ     0                       ; 1B 0 単精度 / 1 倍精度
ts_n            equ     1                       ; 1B 有効桁
ts_p            equ     2                       ; 1B 指数 p
ts_k            equ     3                       ; 1B 末尾の 0 を落とした桁数
ts_size         equ     4

num_to_str
                leas    -ts_size,s
                stb     ts_prec,s
                ldy     #WK_NUMBUF
                lda     #$20
                tst     <FAC_SGN
                bpl     ts_sg
                tst     <FAC_EXP
                beq     ts_sg
                lda     #'-'
ts_sg
                sta     ,y+
                tst     <FAC_EXP
                bne     ts_nz
                lda     #'0'
                sta     ,y+
                lbra    ts_out
ts_nz
                lda     #6
                tstb
                beq     ts_n6
                lda     #16
ts_n6
                sta     ts_n,s
                tfr     a,b
                pshs    y
                lbsr    num_to_digits           ; A = p、X = 桁列
                puls    y
                sta     ts_p,s
; 末尾の 0 を落とした桁数 k
                ldb     ts_n,s
ts_k_l
                ldx     #ts_dig
                abx
                lda     -1,x
                cmpa    #'0'
                bne     ts_k_d
                decb
                bne     ts_k_l
ts_k_d
                stb     ts_k,s
; 固定表示に要る桁数
                lda     ts_p,s
                bgt     ts_need_p
                nega
                adda    ts_k,s                  ; k − p
                bra     ts_need
ts_need_p
                cmpa    ts_k,s
                bhs     ts_need
                lda     ts_k,s                  ; max(p, k)
ts_need
                cmpa    ts_n,s
                bhi     ts_exp
; ---- 固定表示 ----
                ldx     #ts_dig
                lda     ts_p,s
                bgt     ts_fx_int
; p ≤ 0: '.'、'0' × (−p)、桁
                lda     #'.'
                sta     ,y+
                ldb     ts_p,s
                negb
                beq     ts_fx_d
                lda     #'0'
ts_fx_z
                sta     ,y+
                decb
                bne     ts_fx_z
ts_fx_d
                ldb     ts_k,s
                bsr     ts_copy
                bra     ts_out
ts_fx_int
                cmpa    ts_k,s
                blo     ts_fx_frac
; p ≥ k: 桁、'0' × (p − k)
                ldb     ts_k,s
                bsr     ts_copy
                ldb     ts_p,s
                subb    ts_k,s
                beq     ts_out
                lda     #'0'
ts_fx_z2
                sta     ,y+
                decb
                bne     ts_fx_z2
                bra     ts_out
; 0 < p < k: 桁 p 個、'.'、残り
ts_fx_frac
                ldb     ts_p,s
                bsr     ts_copy
                lda     #'.'
                sta     ,y+
                ldb     ts_k,s
                subb    ts_p,s
                bsr     ts_copy
                bra     ts_out
; ---- 指数表示 ----
ts_exp
                ldx     #ts_dig
                lda     ,x+
                sta     ,y+
                ldb     ts_k,s
                decb
                beq     ts_e_l
                lda     #'.'
                sta     ,y+
                bsr     ts_copy
ts_e_l
                lda     #'E'
                tst     ts_prec,s
                beq     ts_e_e
                lda     #'D'
ts_e_e
                sta     ,y+
                lda     #'+'
                ldb     ts_p,s
                decb                            ; 指数 = p − 1
                bpl     ts_e_s
                lda     #'-'
                negb
ts_e_s
                sta     ,y+
                lda     #'0'-1
ts_e_10
                inca
                subb    #10
                bhs     ts_e_10
                addb    #10+'0'
                sta     ,y+
                stb     ,y+
ts_out
                tfr     y,d
                subd    #WK_NUMBUF
                ldx     #WK_NUMBUF
                leas    ts_size,s
                rts

; X から B 個 (0 可) を Y へ写す。X, Y は進める。A, B, CC 破壊
ts_copy
                tstb
                beq     ts_c_r
ts_c_l
                lda     ,x+
                sta     ,y+
                decb
                bne     ts_c_l
ts_c_r
                rts

                end
