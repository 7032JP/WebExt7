; 文字列ヒープの確保
;
; WK_HEAPTOP から [len:1][back:2][本体 B バイト] を切り出し、ディスクリプタ X を本体に向ける
; (本体は未初期化)。back にはディスクリプタ X のアドレスを置く (コンパクションの生存判定に使う)。
; 空きが足りなければ str_compact を 1 回行って再試行し、それでも足りなければ
; Out Of String Space (14)。長さ 0 のときはヒープを使わず len=0、ptr=0 にする
; (ヒープ外なのでコンパクションの対象にならない)。
; 入口: X = ディスクリプタ、B = 長さ (0〜255)
; 出口: X 保存、Y = 本体先頭 (長さ 0 のときは不定)、A, B, CC 破壊。U 保存
; 持ち越し: X (ディスクリプタ) と長さをスタックに置き、str_compact (X, Y, U 保存) をまたぐ。

                include "ABI.inc"

                section str_alloc
                export  str_alloc
                import  str_compact
                import  err_raise

str_alloc
                tstb
                bne     sa_nz
                clr     ,x                      ; len 0
                clr     1,x
                clr     2,x                     ; ptr 0 (ヒープ外)
                rts
sa_nz
                pshs    x,b                     ; 0,s = 長さ、1,s = ディスクリプタ
                clra
                addd    #HEAP_HDR               ; D = 長さ + ヘッダ
                ldy     <WK_HEAPTOP
                leay    d,y                     ; Y = 確保後の空き先頭
                cmpy    <WK_HEAPEND
                bls     sa_fit
                lbsr    str_compact             ; 足りない → コンパクション
                ldb     ,s
                clra
                addd    #HEAP_HDR
                ldy     <WK_HEAPTOP
                leay    d,y
                cmpy    <WK_HEAPEND
                bls     sa_fit
                lda     #ERR_STRSPACE
                lbra    err_raise               ; それでも足りない (戻らない)
sa_fit
                ldx     <WK_HEAPTOP             ; X = 新しいブロックのヘッダ
                sty     <WK_HEAPTOP
                ldb     ,s
                stb     HEAP_LEN,x              ; ブロックの長さ
                ldd     1,s
                std     HEAP_BACK,x             ; back = ディスクリプタ
                leay    HEAP_HDR,x              ; Y = 本体
                puls    b,x                     ; B = 長さ、X = ディスクリプタ
                stb     ,x
                sty     1,x
                rts

                end
