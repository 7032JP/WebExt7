; 単精度の比較 [X] と FAC (関係演算子 = <> < > <= >=)
;
; [X] の格納形と FAC を、符号 → 指数 → 仮数の順に比べる。値 0 は指数 0 だけで判定する (符号は見ない)。
; [X] < FAC なら D = −1、等しければ 0、[X] > FAC なら 1。FAC は変えない。
; 入口: FAC (単精度)、X = 単精度の格納形 4 B
; 出口: D = −1／0／1。CC 破壊。X, Y, U、FAC 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_cmps
                export  float_cmps

float_cmps
                lda     ,x                      ; [X] の符号: 0 なら 0、正なら 1、負なら −1 を B へ
                beq     cmps_xz
                ldb     #1
                tst     1,x
                bpl     cmps_xs
                ldb     #-1
                bra     cmps_xs
cmps_xz
                clrb
cmps_xs
                lda     <FAC_EXP                ; FAC の符号を A へ
                beq     cmps_fz
                lda     #1
                tst     <FAC_SGN
                bpl     cmps_fs
                lda     #-1
                bra     cmps_fs
cmps_fz
                clra
cmps_fs
                pshs    a
                cmpb    ,s+
                bne     cmps_bysign          ; 符号が違えば符号の大小で決まる
                tstb
                beq     cmps_eq              ; 両方 0
                pshs    b                       ; 0,s = 符号 (1 / −1)
                lda     ,x                      ; 絶対値の比較: 指数
                cmpa    <FAC_EXP
                bne     cmps_mag
                lda     1,x
                ora     #FLT_SIGN
                cmpa    <FAC_M
                bne     cmps_mag
                lda     2,x
                cmpa    <FAC_M+1
                bne     cmps_mag
                lda     3,x
                cmpa    <FAC_M+2
                bne     cmps_mag
                leas    1,s                     ; 絶対値も等しい
cmps_eq
                clra
                clrb
                rts
cmps_mag
                bhi     cmps_big             ; |[X]| > |FAC|
                puls    b                       ; |[X]| < |FAC|: 正なら −1、負なら 1
                negb
                bra     cmps_sex
cmps_big
                puls    b                       ; |[X]| > |FAC|: 正なら 1、負なら −1
                bra     cmps_sex
cmps_bysign
                pshs    a                       ; [X] の符号 (B) と FAC の符号 (A) の大小
                cmpb    ,s+
                bgt     cmps_one
                ldd     #-1
                rts
cmps_one
                ldd     #1
                rts
cmps_sex
                sex
                rts

                end
