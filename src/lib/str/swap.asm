; SWAP A$,B$
;
; 2 つのディスクリプタの中身 (3 バイト) を入れ換え、本体がヒープにあるものはブロックの back を
; 新しい持ち主に直す (本体は写さない)。
; 入口: X, Y = ディスクリプタ / 出口: A, B, X, CC 破壊。Y, U 保存
; 持ち越し: Y (2 つ目のディスクリプタ) をスタックに置き、局所の sw_fix (X を見るだけ) をまたぐ。

                include "ABI.inc"

                section str_swap
                export  str_swap

str_swap
                pshs    y
                cmpx    ,s
                beq     sw_done                 ; 同じ変数
                lda     ,x
                ldb     ,y
                stb     ,x
                sta     ,y
                ldd     1,x
                pshs    d
                ldd     1,y
                std     1,x
                puls    d
                std     1,y
                bsr     sw_fix                  ; X の新しい本体
                ldx     ,s
                bsr     sw_fix                  ; Y の新しい本体
sw_done
                puls    y,pc

; X のディスクリプタの本体がヒープにあれば、そのブロックの back を X にする
; 入口: X = ディスクリプタ / 出口: D, Y, CC 破壊。X 保存
sw_fix
                tst     ,x
                beq     sw_fix_r
                ldd     1,x
                cmpd    <WK_HEAP
                blo     sw_fix_r
                cmpd    <WK_HEAPTOP
                bhs     sw_fix_r
                tfr     d,y
                leay    -HEAP_HDR,y
                stx     HEAP_BACK,y
sw_fix_r
                rts

                end
