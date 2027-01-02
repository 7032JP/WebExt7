; 下位: 多倍長の符号なし整数を 10 で割る
;
; X が指す B バイト (ビッグエンディアン) の符号なし整数をその場で 10 で割り (切り捨て)、余りを A に返す
; (num_to_digits・num_parse が正確な 10 進変換に使う)。上位から 4 ビットずつ割る:
; 余り r (0〜9) と 4 ビット n から v = r × 16 + n (160 未満) を作り、商 v ÷ 10 = (v × 205) ÷ 2048 を MUL で求める。
; 入口: X = 最上位バイトのアドレス、B = バイト数 (1〜255)
; 出口: A = 余り (0〜9)、[X..X+B-1] = 商。B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない。余りと残りの数はスタック)

                include "ABI.inc"

                section num_big_div10
                export  num_big_div10

num_big_div10
                pshs    x
                pshs    b                       ; 1,s = 残りの数
                clr     ,-s                     ; 0,s = 余り
bd_loop
                lda     ,x
                lsra
                lsra
                lsra
                lsra                            ; A = 上位 4 ビット
                ldb     ,s
                lslb
                lslb
                lslb
                lslb                            ; B = 余り × 16
                pshs    b
                adda    ,s+                     ; A = v (160 未満)
                bsr     bd_dv10                 ; A = 商、B = 余り
                lsla
                lsla
                lsla
                lsla
                pshs    a                       ; 0,s = 商の上位 4 ビット (以下 1 ずれる)
                lda     ,x
                anda    #$0F
                lslb
                lslb
                lslb
                lslb
                pshs    b
                adda    ,s+                     ; A = v
                bsr     bd_dv10
                ora     ,s+
                sta     ,x+
                stb     ,s
                dec     1,s
                bne     bd_loop
                lda     ,s
                leas    2,s
                puls    x,pc

; A = v (160 未満) → A = v ÷ 10、B = v mod 10
bd_dv10
                pshs    a
                ldb     #205
                mul
                lsra
                lsra
                lsra                            ; A = (v × 205) ÷ 2048
                pshs    a
                ldb     #10
                mul                             ; B = 商 × 10
                negb
                addb    1,s                     ; B = v − 商 × 10
                puls    a
                leas    1,s
                rts

                end
