; 級数 r·(1 + c1·w + … + c6·w^6) (浮動小数の下位ルーチン。SIN 系・ATN)
;
; w = r² (単精度へ丸める)。p = c6 (単精度) から始めて、一段ごとに p·w を単精度へ丸め、仮数 32 ビットの係数 c_i
; を float_addc で足して単精度へ丸める。最後に 1 を同じように足し、r を掛ける。
; 入口: FAC = r (単精度)、X = 係数の並び (c6 は単精度の 4 B、続けて c5〜c1 を float_addc の形の 5 B ずつ)
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存
; 持ち越し: スタックの一時 0,s = r、4,s = w (単精度 4 B ずつ)、8,s = 次の係数の位置、10,s = 残りの段の数。
;   下位ルーチンをまたいでスタックの値だけを持つ

                include "ABI.inc"

                section float_poly
                export  float_poly
                import  float_sts
                import  float_lds
                import  float_muls
                import  float_addc

float_poly
                leas    -11,s
                stx     8,s
                lda     #5
                sta     10,s
                tfr     s,x
                lbsr    float_sts               ; r
                tfr     s,x
                lbsr    float_muls              ; r²
                leax    4,s
                lbsr    float_sts               ; w
                ldx     8,s
                lbsr    float_lds               ; p = c6
                leax    4,x
                stx     8,s
poly_loop
                leax    4,s
                lbsr    float_muls              ; p·w
                ldx     8,s
                lbsr    float_addc              ; + c_i
                ldx     8,s
                leax    5,x
                stx     8,s
                dec     10,s
                bne     poly_loop
                leax    4,s
                lbsr    float_muls
                leax    poly_one,pcr
                lbsr    float_addc              ; + 1
                tfr     s,x
                lbsr    float_muls              ; × r
                leas    11,s
                rts

poly_one        fcb     $81,$00,$00,$00,$00

                end
