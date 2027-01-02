; 下位: 多倍長の整数を FAC の仮数へ丸める
;
; X が指す B バイト (ビッグエンディアン) の符号なし整数 N の上位 A バイト分 (単精度 3、倍精度 7) を、
; 最近接 (端数 0.5 は上へ) に丸めて FAC_M へ置く (最上位ビットは 1。残りの FAC_M は 0)。
; 戻り値 D は丸めた後の値のビット数 L (N ≈ 0.M × 2^L。丸めで桁が上がれば 1 増える)。
; 呼び出し側は N × 2^s の指数を FAC_EXP = L + s + 128 として求める (num_to_digits・num_parse が使う)。
; 端数 0.5 の判定は仮数の次の 1 ビットだけで足りる (それより下は見ない)。
; 入口: X = 最上位バイトのアドレス、B = バイト数 (0〜255)、A = 仮数のバイト数 (1〜7)
; 出口: FAC_M、D = L (N = 0 なら D = 0 で Z = 1、FAC_M はすべて 0)。CC 破壊。X, Y, U 保存。FAC_EXP は触らない
; 持ち越し: なし (下位ルーチンを呼ばない。作業はスタックの 15 B の枠)

                include "ABI.inc"

                section num_wround
                export  num_wround

; 枠 (S から)
wr_tmp          equ     0                       ; 9B 上位 A + 2 バイトの写し
wr_n            equ     9                       ; 1B 仮数のバイト数
wr_len          equ     10                      ; 1B 残りのバイト数
wr_lz           equ     11                      ; 1B 先頭の 0 のビット数
wr_cnt          equ     12                      ; 1B 数え
wr_bits         equ     13                      ; 2B ビット数
wr_size         equ     15

num_wround
                pshs    y,x
                leas    -wr_size,s
                sta     wr_n,s
wr_skip
                tstb
                lbeq    wr_zero
                tst     ,x
                bne     wr_nz
                leax    1,x
                decb
                bra     wr_skip
wr_nz
                stb     wr_len,s
                clra
                lslb
                rola
                lslb
                rola
                lslb
                rola                            ; D = 残りのバイト数 × 8
                std     wr_bits,s
                lda     wr_n,s
                adda    #2
                sta     wr_cnt,s
                leay    wr_tmp,s
wr_cp
                clra
                tst     wr_len,s
                beq     wr_cp0
                lda     ,x+
                dec     wr_len,s
wr_cp0
                sta     ,y+
                dec     wr_cnt,s
                bne     wr_cp
; 最上位ビットが 1 になるまで左へずらす
                clr     wr_lz,s
wr_norm
                tst     wr_tmp,s
                bmi     wr_normed
                inc     wr_lz,s
                lda     wr_n,s
                adda    #2
                sta     wr_cnt,s
                leay    wr_tmp,s
                ldb     wr_cnt,s
                leay    b,y                     ; Y = 写しの末尾の次
                andcc   #$FE
wr_shl
                rol     ,-y
                dec     wr_cnt,s
                bne     wr_shl
                bra     wr_norm
wr_normed
                ldd     wr_bits,s
                subb    wr_lz,s
                sbca    #0
                std     wr_bits,s
; 丸め: 仮数の次のバイトの最上位ビット
                leay    wr_tmp,s
                ldb     wr_n,s
                tst     b,y
                bpl     wr_store
                leay    b,y                     ; Y = 仮数の末尾の次
wr_inc
                inc     ,-y
                bne     wr_store
                decb
                bne     wr_inc
                lda     #$80                    ; 全部の桁が上がった: 0.1000… × 2^(L+1)
                sta     wr_tmp,s
                ldd     wr_bits,s
                addd    #1
                std     wr_bits,s
wr_store
                leay    wr_tmp,s
                ldx     #FAC_M
                ldb     wr_n,s
wr_st
                lda     ,y+
                sta     ,x+
                decb
                bne     wr_st
                lda     wr_n,s
wr_clr
                cmpa    #7
                bhs     wr_done
                clr     ,x+
                inca
                bra     wr_clr
wr_done
                ldd     wr_bits,s
                leas    wr_size,s
                puls    x,y,pc
wr_zero
                ldx     #FAC_M
                ldb     #7
wr_z
                clr     ,x+
                decb
                bne     wr_z
                leas    wr_size,s
                clra
                clrb
                puls    x,y,pc

                end
