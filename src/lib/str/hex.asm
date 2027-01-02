; HEX$
;
; 16 ビットの値を符号なしとして 16 進 4 桁 に分け、先頭の 0 を省いて一時スロットに作る (0 は `0`)。
; 負の数は 2 の補数のビット並び (`HEX$(-1)` → `FFFF`、`OCT$(-1)` → `177777`)。
; WK_STRBUF に組み立てて str_copy_buf で一時スロットへ写す。
; 入口: D = 値 / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存。WK_STRBUF を使う
; 持ち越し: なし (作業値はスタック。str_tmp_push・str_copy_buf の前に WK_STRBUF の長さを置く)

                include "ABI.inc"

                section str_hex
                export  str_hex
                import  str_tmp_push
                import  str_copy_buf

str_hex
                pshs    d                       ; 2,s = 値 (取り出すたびに左へ送る)
                ldb     #4
                pshs    b                       ; 1,s = 残りの桁数
                clr     ,-s                     ; 0,s = 出した桁の数 (0 でなければ、後ろの 0 も出す)
                ldy     #WK_STRBUF+1
                lda     #4               ; 最初の桁のビット数
hex_loop
                pshs    a                       ; 0,s = ビット数 (以下 1 ずつずれる)
                clra
hex_bit
                lsl     4,s
                rol     3,s
                rola                            ; 値の最上位ビットを A へ
                dec     ,s
                bne     hex_bit
                leas    1,s
                tsta
                bne     hex_put
                tst     ,s
                bne     hex_put
                ldb     1,s
                cmpb    #1
                bne     hex_skip            ; 先頭の 0 は省く (最後の桁は出す)
hex_put
                inc     ,s
                adda    #'0'
                cmpa    #'9'
                bls     hex_dig
                adda    #7                      ; '9' の次 → 'A'
hex_dig
                sta     ,y+
hex_skip
                lda     #4
                dec     1,s
                bne     hex_loop
                leas    4,s
                tfr     y,d
                subd    #WK_STRBUF+1            ; B = 長さ
                ldx     #WK_STRBUF
                stb     ,x
                lbsr    str_tmp_push            ; X = スロット
                lbra    str_copy_buf            ; X 保存で戻る

                end
