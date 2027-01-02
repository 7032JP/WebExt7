; RND(x)
;
; 状態 s (32 ビット、WK_RNDST〜WK_RNDST+3、上位から) を持つ。x > 0 なら s を 32 ビットの xorshift
; (s ^= s << 13、s ^= s >> 17、s ^= s << 5) で 1 歩進め、x = 0 なら進めず、x < 0 なら x の単精度の格納形
; [E][S|M1][M2][M3] から s = [S|M1][M2][M3][E − 1] を作ってから 1 歩進める。値は s / 2^32 を 24 ビットへ
; 最近接で丸めた単精度 (同点は上へ。float_norm)。
; WK_RNDST+4〜+7 に印 ("RND" と $A5) が無ければ、まだ使っていない状態として s = $37542AF1 で始める
; (プログラムの開始時の系列が 7T-BASIC 3.1 の電源投入直後の系列と同じになる。印は再実行でも残るので、7T-BASIC 3.1 と同じく
; RUN し直しても系列は続く)。
; 入口: FAC = x
; 出口: FAC (単精度、0 より大きく 1 以下。s が $FFFFFF80 以上のときは丸めで 1 になる。7T-BASIC 3.1 と同じ)。A, B, X, Y, CC 破壊。FAC_GRD、FLT_TMP、WK_TMP 破壊。U 保存
; 持ち越し: X = WK_RNDST を float_rnds (A, B, CC 破壊、X 保存) をまたいで持つ

                include "ABI.inc"

                section float_rnd
                export  float_rnd
                import  float_rnds
                import  float_norm

RND_INIT_HI     equ     $3754                   ; 状態の初期値 $37542AF1
RND_INIT_LO     equ     $2AF1

float_rnd
                ldx     #WK_RNDST
                ldd     4,x                     ; 印の確認
                cmpd    #$524E
                bne     rnd_init
                ldd     6,x
                cmpd    #$44A5
                beq     rnd_ready
rnd_init
                ldd     #RND_INIT_HI
                std     ,x
                ldd     #RND_INIT_LO
                std     2,x
                ldd     #$524E
                std     4,x
                ldd     #$44A5
                std     6,x
rnd_ready
                lda     <FAC_EXP
                beq     rnd_value               ; RND(0): 直前の値
                tst     <FAC_SGN
                bpl     rnd_step
                lbsr    float_rnds              ; 負の引数: 単精度の格納形から状態を作る
                lda     <FAC_EXP
                beq     rnd_value
                lda     <FAC_M                  ; [S|M1] (符号は 1、M1 の最上位も 1)
                sta     ,x
                ldd     <FAC_M+1
                std     1,x
                lda     <FAC_EXP
                deca
                sta     3,x
rnd_step
                ldd     1,x                     ; t = s << 13 = [s1 s2 s3 0] << 5
                std     <WK_TMP
                lda     3,x
                sta     <WK_TMP+2
                clr     <WK_TMP+3
                ldb     #5
                lbsr    rnd_xorsh
                lda     ,x                      ; s ^= s >> 17: s2 ^= s0 >> 1、s3 ^= (s0 << 7) | (s1 >> 1)
                lsra
                eora    2,x
                sta     2,x
                lda     ,x
                ldb     1,x
                lsra
                rorb
                eorb    3,x
                stb     3,x
                ldd     ,x                      ; t = s << 5
                std     <WK_TMP
                ldd     2,x
                std     <WK_TMP+2
                ldb     #5
                lbsr    rnd_xorsh
rnd_value
                ldd     ,x                      ; 値 = s / 2^32 (仮数 3 バイト + 保護バイト)
                std     <FAC_M
                ldd     2,x
                sta     <FAC_M+2
                stb     <FAC_GRD
                clr     <FAC_SGN
                ldd     #FLT_BIAS
                std     <FLT_TMP
                clrb
                lbra    float_norm

; WK_TMP〜WK_TMP+3 を B ビット左へずらして状態 [X] に排他的論理和で足す。A, B 破壊。X 保存
rnd_xorsh
                asl     <WK_TMP+3
                rol     <WK_TMP+2
                rol     <WK_TMP+1
                rol     <WK_TMP
                decb
                bne     rnd_xorsh
                ldd     ,x
                eora    <WK_TMP
                eorb    <WK_TMP+1
                std     ,x
                ldd     2,x
                eora    <WK_TMP+2
                eorb    <WK_TMP+3
                std     2,x
                rts

                end
