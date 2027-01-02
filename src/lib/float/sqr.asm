; SQR (平方根)
;
; float_rnds で引数を単精度にしてから、y ← (y + x ÷ y) ÷ 2 を 4 回繰り返す。除算と加算のたびに単精度へ丸める。
; 初めの y は x = [1/2, 1) × 2^E に対して 2^floor(E/2)。結果は 7T-BASIC 3.1 とビット単位で同じになる。負は Illegal Function Call
; 入口: FAC
; 出口: FAC (単精度)。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存。負は err_raise
; 持ち越し: スタック 0,s〜3,s = x、4,s〜7,s = y、8,s = 残りの回数 (下位ルーチンをまたぐ)

                include "ABI.inc"

                section float_sqr
                export  float_sqr
                import  float_rnds
                import  float_lds
                import  float_sts
                import  float_adds
                import  float_divs
                import  err_raise

float_sqr
                lbsr    float_rnds
                lda     <FAC_EXP
                bne     sqr_nz
                rts                             ; SQR(0) = 0
sqr_nz
                tst     <FAC_SGN
                bpl     sqr_pos
                lda     #ERR_ILLFUNC
                lbra    err_raise
sqr_pos
                leas    -9,s
                tfr     s,x
                lbsr    float_sts               ; x
                lda     <FAC_EXP                ; y の指数 = floor(E / 2) + 1 + 128
                suba    #FLT_BIAS
                asra
                adda    #FLT_BIAS+1
                sta     4,s
                clra
                clrb
                sta     5,s
                std     6,s
                lda     #4
                sta     8,s
                ldb     <FAC_EXP                ; 1 回目の x ÷ y は 2 のべきの除算なので指数だけ引く
                subb    4,s
                addb    #FLT_BIAS+1
                stb     <FAC_EXP
                bra     sqr_add
sqr_loop
                leax    4,s
                lbsr    float_lds               ; FAC = y
                tfr     s,x
                lbsr    float_divs              ; FAC = x ÷ y
sqr_add
                leax    4,s
                lbsr    float_adds              ; FAC = x ÷ y + y
                dec     <FAC_EXP                ; ÷ 2
                leax    4,s
                lbsr    float_sts
                dec     8,s
                bne     sqr_loop
                leas    9,s
                rts

                end
