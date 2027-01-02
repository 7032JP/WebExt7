; COLOR [前景][,背景]
;
; 色は 0〜7 で、外は err_raise (5)。省略した側は保つ。前景色・背景色を WK_GFX の GFX_FG / GFX_BG に
; 置く (図形の色の省略、PRESET、POINT、CLS の地の色が使う)。前景色を書いたときは GFX_SFPEND に
; SF の保留を置き、次の文字の出力 (con_print_raw) の先頭で SF オーダを送って以後の文字の色にする
; (既に表示されている文字は描き直されない)。背景色は既に表示されている
; 文字にも以後の文字にも作用しない (CLS で画面の地の色になる)。
; 入口: D = 前景 (−1 省略)、X = 背景 (−1 省略) / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section con_color
                export  con_color
                import  err_raise

con_color
                cmpx    #-1
                beq     col_fg
                cmpx    #7
                bhi     col_err
col_fg
                cmpd    #-1
                beq     col_bg
                cmpd    #7
                bhi     col_err
                ldy     #WK_GFX
                stb     GFX_FG,y
                orb     #$80
                stb     GFX_SFPEND,y            ; 次の PUT の先頭に SF を付ける (con_print_raw)
col_bg
                cmpx    #-1
                beq     col_done
                tfr     x,d
                ldy     #WK_GFX
                stb     GFX_BG,y
col_done
                rts
col_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
