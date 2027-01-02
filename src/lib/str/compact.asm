; 文字列ヒープのコンパクション
;
; ヒープ (WK_HEAP〜WK_HEAPTOP) を先頭から 1 回走査する。各ブロック [len:1][back:2][本体] について
; back が指すディスクリプタの ptr が本体を指していれば生存とみなし、前へ詰めてディスクリプタの
; ptr を書き直す。そうでなければ死んでいるので捨てる。走査後に WK_HEAPTOP を詰めた末尾にする。
; 1 ブロックを指すディスクリプタは常に 1 つなので、書き直すのは back の
; ディスクリプタだけでよい。
; 入口: なし / 出口: A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section str_compact
                export  str_compact

str_compact
                pshs    u,y,x
                ldx     <WK_HEAP                ; X = 走査位置 (元)
                ldy     <WK_HEAP                ; Y = 詰め先
sc_loop
                cmpx    <WK_HEAPTOP
                bhs     sc_done
                ldu     HEAP_BACK,x             ; U = back (ディスクリプタ)
                tfr     x,d
                addd    #HEAP_HDR               ; D = 本体のアドレス
                cmpd    1,u                     ; ディスクリプタの ptr と一致 → 生存
                bne     sc_dead
                pshs    x
                cmpy    ,s++                    ; 詰め先 = 元 (まだ隙間が無い)
                beq     sc_same
                tfr     y,d
                addd    #HEAP_HDR
                std     1,u                     ; ディスクリプタの ptr = 新しい本体
                ldb     HEAP_LEN,x
                pshs    b                       ; 0,s = 本体の長さ
                lda     ,x+                     ; ヘッダ 3 バイト
                sta     ,y+
                lda     ,x+
                sta     ,y+
                lda     ,x+
                sta     ,y+
                ldb     ,s
                beq     sc_copied
sc_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     sc_copy
sc_copied
                leas    1,s
                bra     sc_loop
sc_same
                ldb     HEAP_LEN,x
                clra
                addd    #HEAP_HDR
                leax    d,x
                leay    d,y
                bra     sc_loop
sc_dead
                ldb     HEAP_LEN,x
                clra
                addd    #HEAP_HDR
                leax    d,x                     ; 捨てる (詰め先は進めない)
                bra     sc_loop
sc_done
                sty     <WK_HEAPTOP
                puls    x,y,u,pc

                end
