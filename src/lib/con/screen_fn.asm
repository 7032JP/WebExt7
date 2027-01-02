; SCREEN(X,Y[,SW]) 関数
;
; 1 セルの枠を読み、SW = 0 ならキャラクタコード、SW = 1 ならアトリビュートの下位 4 ビットを返す。
; キャラクタコードが 0 (表示が無い) なら SW によらず 0。SW は 0 か 1 (外は 5)。
; 入口: D = X、X = Y、2,s = SW (−1 省略。呼び出し側が leas 2,s で捨てる)
; 出口: D = 値。A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 送る並びと戻り値の受け皿をスタックに組み、gfx_xfer をまたいで持つ。

                include "ABI.inc"

                section con_screen_fn
                export  con_screen_fn
                import  gfx_xfer
                import  err_raise

; スタックの配置 (leas -12,s の後)
SF_LIST         equ     0               ; 6 B 送る並び (0 継続、1 コマンド、2 X1、3 Y1、4 X2、5 Y2)
SF_RET          equ     6               ; 6 B 戻り値 (相対 0〜5)
SF_SW           equ     14

con_screen_fn
                tsta
                bne     sf_err
                cmpb    <WK_WIDTH
                bhs     sf_err
                exg     d,x
                tsta
                bne     sf_err
                cmpb    <WK_LINES
                bhs     sf_err
                exg     d,x                     ; B = X、X = Y
                leas    -12,s
                stb     2,s
                stb     4,s
                tfr     x,d
                stb     3,s
                stb     5,s
                ldd     SF_SW,s
                cmpd    #-1
                beq     sf_send
                cmpd    #1
                bhi     sf_err
sf_send
                clr     0,s
                lda     #SCMD_GETCB2
                sta     1,s                     ; GET Character BLOCK 2
                leax    ,s
                leay    SF_RET,s
                ldb     #6
                lda     #6
                lbsr    gfx_xfer
                ldb     SF_RET+5,s              ; キャラクタコード
                beq     sf_done                 ; 表示が無い
                ldx     SF_SW,s
                cmpx    #1
                bne     sf_done
                ldb     SF_RET+4,s              ; アトリビュート
                andb    #$0F
sf_done
                clra
                leas    12,s
                rts
sf_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
