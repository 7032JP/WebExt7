; 下位: 多倍長の符号なし整数を 10 倍する
;
; X が指す B バイト (ビッグエンディアン) の符号なし整数をその場で 10 倍し、あふれた上位を A に返す
; (num_to_digits・num_parse が正確な 10 進変換に使う)。下位から 1 バイトずつ MUL で 10 倍して繰り上げる。
; 入口: X = 最上位バイトのアドレス、B = バイト数 (1〜255)
; 出口: A = あふれ (0〜9)、[X..X+B-1] = 10 倍した値の下位 B バイト。B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない。繰り上がりと残りの数はスタック)

                include "ABI.inc"

                section num_big_mul10
                export  num_big_mul10

num_big_mul10
                pshs    x
                abx                             ; X = 末尾の次
                pshs    b                       ; 1,s = 残りの数
                clr     ,-s                     ; 0,s = 繰り上がり
bm_loop
                lda     ,-x
                ldb     #10
                mul                             ; D = バイト × 10
                addb    ,s
                adca    #0
                stb     ,x
                sta     ,s
                dec     1,s
                bne     bm_loop
                lda     ,s
                leas    2,s
                puls    x,pc

                end
