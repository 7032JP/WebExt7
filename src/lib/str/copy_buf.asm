; WK_STRBUF からヒープに本体を作る
;
; WK_STRBUF の [len:1][bytes] をヒープの新しいブロックへ写し、ディスクリプタ X をそこへ向ける
; (STR$ / HEX$ / OCT$ / INPUT の項目の下請け)。先に X を空にしてから確保するので、X が持っていた
; 古いブロックはコンパクションで回収できる。WK_STRBUF はヒープの外なのでコンパクションで動かない。
; 入口: X = 置き先ディスクリプタ / 出口: X 保存、A, B, Y, CC 破壊。U 保存
; 持ち越し: X を str_alloc (X 保存) をまたいで持ち越す。

                include "ABI.inc"

                section str_copy_buf
                export  str_copy_buf
                import  str_alloc

str_copy_buf
                clr     ,x
                clr     1,x
                clr     2,x
                ldy     #WK_STRBUF
                ldb     ,y
                lbsr    str_alloc               ; X 保存、Y = 本体
                ldb     ,x
                beq     cb_done
                pshs    x
                ldx     #WK_STRBUF+1
cb_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     cb_copy
                puls    x
cb_done
                rts

                end
