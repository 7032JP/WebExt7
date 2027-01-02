; 倍精度の比較 [X] と FAC (関係演算子 = <> < > <= >=)
;
; [X] の格納形と FAC を、符号 → 指数 → 仮数の順に比べる。値 0 は指数 0 だけで判定する (符号は見ない)。
; [X] < FAC なら D = −1、等しければ 0、[X] > FAC なら 1。FAC は変えない。
; 入口: FAC (倍精度)、X = 倍精度の格納形 8 B
; 出口: D = −1／0／1。CC 破壊。X, Y, U、FAC 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_cmpd
                export  float_cmpd

float_cmpd
                lda     ,x                      ; [X] の符号: 0 なら 0、正なら 1、負なら −1 を B へ
                beq     cmpd_xz
                ldb     #1
                tst     1,x
                bpl     cmpd_xs
                ldb     #-1
                bra     cmpd_xs
cmpd_xz
                clrb
cmpd_xs
                lda     <FAC_EXP                ; FAC の符号を A へ
                beq     cmpd_fz
                lda     #1
                tst     <FAC_SGN
                bpl     cmpd_fs
                lda     #-1
                bra     cmpd_fs
cmpd_fz
                clra
cmpd_fs
                pshs    a
                cmpb    ,s+
                bne     cmpd_bysign          ; 符号が違えば符号の大小で決まる
                tstb
                beq     cmpd_eq              ; 両方 0
                pshs    b                       ; 0,s = 符号 (1 / −1)
                lda     ,x                      ; 絶対値の比較: 指数
                cmpa    <FAC_EXP
                bne     cmpd_mag
                lda     1,x
                ora     #FLT_SIGN
                cmpa    <FAC_M
                bne     cmpd_mag
                lda     2,x
                cmpa    <FAC_M+1
                bne     cmpd_mag
                lda     3,x
                cmpa    <FAC_M+2
                bne     cmpd_mag
                lda     4,x
                cmpa    <FAC_M+3
                bne     cmpd_mag
                lda     5,x
                cmpa    <FAC_M+4
                bne     cmpd_mag
                lda     6,x
                cmpa    <FAC_M+5
                bne     cmpd_mag
                lda     7,x
                cmpa    <FAC_M+6
                bne     cmpd_mag
                leas    1,s                     ; 絶対値も等しい
cmpd_eq
                clra
                clrb
                rts
cmpd_mag
                bhi     cmpd_big             ; |[X]| > |FAC|
                puls    b                       ; |[X]| < |FAC|: 正なら −1、負なら 1
                negb
                bra     cmpd_sex
cmpd_big
                puls    b                       ; |[X]| > |FAC|: 正なら 1、負なら −1
                bra     cmpd_sex
cmpd_bysign
                pshs    a                       ; [X] の符号 (B) と FAC の符号 (A) の大小
                cmpb    ,s+
                bgt     cmpd_one
                ldd     #-1
                rts
cmpd_one
                ldd     #1
                rts
cmpd_sex
                sex
                rts

                end
