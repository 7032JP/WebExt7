; LOCATE X,Y[,S]
;
; 範囲を確かめてから SBA を送り、WK_COL = X、WK_ROW = Y にする。文字の色 (SF オーダ) は
; 送った時点のバッファアドレスから後ろにだけ効くので、移す前の位置で SF を送ると、手前へ移したときに
; 色が付かない。そこで保留の SF (GFX_SFPEND。con_color) は SBA と一緒には送らずに外し、移した後に
; 今の前景色の SF を保留に置き直す (次の文字の出力の先頭で送る。con_print_raw)。S を書いたときは CONSOLE CONTROL で
; カーソルの表示を切り替える (オーダ動作とオート LF は con_init と同じく立てたまま)。
; 入口: D = X、X = Y、2,s = S (−1 省略。呼び出し側が leas 2,s で捨てる)
; 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL、WK_ROW
; 持ち越し: SBA の並びをスタックに組み、con_print_raw をまたいで持つ。

                include "ABI.inc"

                section con_locate
                export  con_locate
                import  con_print_raw
                import  con_subcmd
                import  err_raise

con_locate
                tsta
                bne     loc_err
                cmpb    <WK_WIDTH
                bhs     loc_err
                exg     d,x                     ; D = Y、X = X
                tsta
                bne     loc_err
                cmpb    <WK_LINES
                bhs     loc_err
                exg     d,x                     ; D = X、X = Y
                pshs    d                       ; 0,s = X (下位が 1,s)。S は 4,s
                ldd     4,s
                cmpd    #-1
                beq     loc_pos
                cmpd    #1
                bhi     loc_err
loc_pos
                tfr     x,d                     ; B = Y
                lda     1,s                     ; A = X
                leas    -3,s                    ; 0,s = SBA の並び (X は 3,s、S は 7,s)
                std     1,s
                lda     #ORD_SBA
                sta     ,s
                ldx     #WK_GFX
                clr     GFX_SFPEND,x            ; 移す前の位置では SF を送らない
                leax    ,s
                ldb     #3
                lbsr    con_print_raw
                ldx     #WK_GFX
                lda     GFX_FG,x
                ora     #$80
                sta     GFX_SFPEND,x            ; 移した後の位置から、今の前景色にする
                ldd     1,s
                sta     <WK_COL
                stb     <WK_ROW
                leas    5,s
                ldd     2,s                     ; S
                cmpd    #-1
                beq     loc_done
                andb    #CF_CURSOR
                orb     #CF_ORDER|CF_AUTOLF
                pshs    b
                leax    ,s
                ldb     #1
                lda     #SCMD_CONCTRL
                lbsr    con_subcmd
                leas    1,s
loc_done
                rts
loc_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
