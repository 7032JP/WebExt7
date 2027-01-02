; 倍精度の乗算 FAC ← FAC × [X] (演算子 *)
;
; 仮数 56 ビット × 56 ビットの正確な積 (112 ビット、14 バイト) を MUL 49 回で求める (FAC の仮数の 0 のバイトの行は
; 飛ばす。単精度の値や整数から来た値は下位が 0 なので、MUL の回数が減る)。最上位ビットが 0 なら
; 1 ビット左へずらして指数を 1 減らす (正規化)。上位 56 ビットを仮数、次の 8 ビットを保護バイトとし、
; その次のビットが 1 なら保護バイトの位置で 1 を足してから (7T-BASIC 3.1 の倍精度の 2 段の丸め) float_norm で
; 仮数へ丸める。指数は FAC_EXP + ARG_EXP − 128 (16 ビット)。
; 入口: FAC (倍精度)、X = 倍精度の格納形 8 B
; 出口: FAC。A, B, X, Y, CC 破壊。ARG_*、FAC_GRD、FLT_TMP 破壊。U 保存。桁あふれは err_raise (Overflow)
; 持ち越し: 積の 14 バイトをスタック、U (保存する値) をその上、列の計数を FLT_TMP+2 に置く。
;   行の先頭の積の位置は U、被乗数のバイトは X、乗数のバイトは Y で指す (この間は下位ルーチンを呼ばない)

                include "ABI.inc"

                section float_muld
                export  float_muld
                import  float_x2arg
                import  float_norm

float_muld
                ldb     #1
                lbsr    float_x2arg
                tst     <FAC_EXP
                beq     muld_zero
                tst     <ARG_EXP
                bne     muld_go
muld_zero
                clra
                clrb
                sta     <FAC_EXP
                sta     <FAC_SGN
                std     <FAC_M
                std     <FAC_M+2
                std     <FAC_M+4
                sta     <FAC_M+6
                sta     <FAC_GRD
                rts
muld_go
                lda     <FAC_SGN
                eora    <ARG_SGN
                anda    #FLT_SIGN
                sta     <FAC_SGN
                clra
                ldb     <FAC_EXP
                addb    <ARG_EXP
                adca    #0
                subd    #FLT_BIAS
                std     <FLT_TMP                ; 指数 (16 ビット)
                pshs    u
                leas    -14,s                   ; 積 P0〜P13 (上位から) = 0,s〜13,s
                leau    ,s
                ldb     #14
muld_clr
                clr     ,u+
                decb
                bne     muld_clr
                leau    ,s                      ; 行 i の a_i × b_0 を足す位置 = P(i)
                ldx     #FAC_M
muld_row
                tst     ,x
                beq     muld_skip               ; 0 のバイトの行は積に効かない
                ldy     #ARG_M
                lda     #7
                sta     <FLT_TMP+2
                pshs    u
muld_col
                lda     ,x
                ldb     ,y+
                mul
                addd    ,u
                std     ,u
                bcc     muld_nc
                pshs    u
muld_cy
                leau    -1,u                    ; 桁上がりを上位のバイトへ伝える
                inc     ,u
                beq     muld_cy
                puls    u
muld_nc
                leau    1,u
                dec     <FLT_TMP+2
                bne     muld_col
                puls    u
muld_skip
                leau    1,u
                leax    1,x
                cmpx    #FAC_M+7
                bne     muld_row
; 正規化 (積は [1/4, 1) なので高々 1 ビット)
                tst     0,s
                bmi     muld_nrm
                asl     8,s
                rol     7,s
                rol     6,s
                rol     5,s
                rol     4,s
                rol     3,s
                rol     2,s
                rol     1,s
                rol     0,s
                ldd     <FLT_TMP
                subd    #1
                std     <FLT_TMP
muld_nrm
                tst     8,s                     ; 保護バイトの次のビット
                bpl     muld_put
                ldd     6,s                     ; 保護バイトの位置で 1 を足す (64 ビット)
                addd    #1
                std     6,s
                bcc     muld_put
                ldd     4,s
                addd    #1
                std     4,s
                bcc     muld_put
                ldd     2,s
                addd    #1
                std     2,s
                bcc     muld_put
                ldd     0,s
                addd    #1
                std     0,s
                bcc     muld_put
                lda     #FLT_SIGN               ; 2^64 へ繰り上がった: 0.1 (2 進) にして指数を 1 増やす
                sta     0,s
                ldd     <FLT_TMP
                addd    #1
                std     <FLT_TMP
muld_put
                ldd     0,s
                std     <FAC_M
                ldd     2,s
                std     <FAC_M+2
                ldd     4,s
                std     <FAC_M+4
                ldd     6,s
                sta     <FAC_M+6
                stb     <FAC_GRD
                leas    14,s
                puls    u
                ldb     #1
                lbra    float_norm

                end
