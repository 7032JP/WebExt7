; 固定小数点の乗算 (浮動小数の下位ルーチン。SIN 系の縮約の速い道)
;
; a・b は 48 ビットの小数 (0 <= a, b < 1。6 B、上位から。バイト i の重みは 256^-(i+1))。
; a·b の部分積 a(i)·b(j) のうち i + j <= 5 のものだけを足し、7 B の置き場の上位 6 B に a·b を得る
; (足さない部分積と 7 B 目の切り捨てで、上位 6 B の誤差は 6·2^-48 + 2^-53 未満。必ず小さい側に外れる)。
; a の 0 のバイトの行、b の 0 のバイトの列は MUL を飛ばす。
; 行 i は置き場の i バイト目を基点とし、列ごとに同じ形の命令の並び (fx_c5〜fx_c0。j の大きい方から) の
; 列 j = 5 − i の位置から呼ぶ。部分和は a·b を超えないので、置き場の先頭より上へは桁上がりしない。
; 入口: X = a (6 B)、Y = b (6 B)、U = 積の置き場 (7 B。a・b と重なってはいけない)
; 出口: [U]〜[U+5] = a·b (上位 6 B)、[U+6] は捨てる下位。A, B, CC、FLT_TMP+1 破壊。X, Y, U 保存
; 持ち越し: FLT_TMP+1 = a(i)。U は行の基点 (呼ばれたときの U をスタックに保存)

                include "ABI.inc"

                section float_fxmul
                export  float_fxmul

float_fxmul
                pshs    u
                clra
                clrb
                std     ,u
                std     2,u
                std     4,u
                sta     6,u
                lda     ,x
                beq     fx_r1
                sta     <FLT_TMP+1
                bsr     fx_c5
fx_r1
                leau    1,u
                lda     1,x
                beq     fx_r2
                sta     <FLT_TMP+1
                bsr     fx_c4
fx_r2
                leau    1,u
                lda     2,x
                beq     fx_r3
                sta     <FLT_TMP+1
                bsr     fx_c3
fx_r3
                leau    1,u
                lda     3,x
                beq     fx_r4
                sta     <FLT_TMP+1
                bsr     fx_c2
fx_r4
                leau    1,u
                lda     4,x
                beq     fx_r5
                sta     <FLT_TMP+1
                bsr     fx_c1
fx_r5
                leau    1,u
                lda     5,x
                beq     fx_r6
                sta     <FLT_TMP+1
                bsr     fx_c0
fx_r6
                puls    u,pc

fx_c5
                lda     <FLT_TMP+1
                ldb     5,y
                beq     fx_n5
                mul
                addd    5,u
                std     5,u
                bcc     fx_n5
                pshs    x
                leax    4,u
                bsr     fx_carry
                puls    x
fx_n5
fx_c4
                lda     <FLT_TMP+1
                ldb     4,y
                beq     fx_n4
                mul
                addd    4,u
                std     4,u
                bcc     fx_n4
                pshs    x
                leax    3,u
                bsr     fx_carry
                puls    x
fx_n4
fx_c3
                lda     <FLT_TMP+1
                ldb     3,y
                beq     fx_n3
                mul
                addd    3,u
                std     3,u
                bcc     fx_n3
                pshs    x
                leax    2,u
                bsr     fx_carry
                puls    x
fx_n3
fx_c2
                lda     <FLT_TMP+1
                ldb     2,y
                beq     fx_n2
                mul
                addd    2,u
                std     2,u
                bcc     fx_n2
                pshs    x
                leax    1,u
                bsr     fx_carry
                puls    x
fx_n2
fx_c1
                lda     <FLT_TMP+1
                ldb     1,y
                beq     fx_n1
                mul
                addd    1,u
                std     1,u
                bcc     fx_n1
                pshs    x
                leax    ,u
                bsr     fx_carry
                puls    x
fx_n1
fx_c0
                lda     <FLT_TMP+1
                ldb     ,y
                beq     fx_n0
                mul
                addd    ,u
                std     ,u
                bcc     fx_n0
                pshs    x
                leax    -1,u
                bsr     fx_carry
                puls    x
fx_n0
                rts
fx_carry                                        ; 桁上がりを [X] から上位のバイトへ伝える
                inc     ,x
                bne     fx_cr
                leax    -1,x
                bra     fx_carry
fx_cr
                rts

                end
