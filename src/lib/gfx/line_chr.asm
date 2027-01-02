; LINE [(X1,Y1)]-(X2,Y2),"文字"[,色][,B|BF]
;
; 座標はキャラクタ座標 (LINE (2,5)-(6,7),"*" は桁 2〜6、行 5〜7 に「*」を並べる)。
; 桁は 0〜WK_WIDTH−1、行は 0〜WK_LINES−1 で、外は err_raise (5)。
; 色の省略は COLOR の前景色。色は 0〜255 で下位 3 ビットを使い、外は 5。
; 始点の省略は直前の点 (WK_GFX の GFX_LASTX / GFX_LASTY)。終点を直前の点にする。
; 文字は文字列の先頭の 1 文字 ($20〜$FE。外と空の文字列は 5)。
; 入口: スタックに書いた順で X1、Y1 (始点の省略は Y1 = $8000)、X2、Y2、色、箱 (下位 0 直線 / 1 B / 2 BF、上位が 0 で
;       なければ色の省略) を積む (箱が 2,s)。X = 文字列のディスクリプタ
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 12,s で捨てる
; 持ち越し: 送る並びをスタックに組み、gfx_xfer をまたいで持つ。

                include "ABI.inc"

                section gfx_line_chr
                export  gfx_line_chr
                import  gfx_xfer
                import  err_raise

; スタックの配置 (leas -13,s の後)
LC_BOX          equ     15
LC_CL           equ     17
LC_Y2           equ     19
LC_X2           equ     21
LC_Y1           equ     23
LC_X1           equ     25

gfx_line_chr
                leas    -13,s                   ; 送る並び (0 継続、1 コマンド、2 CL、3 CHR、4〜11 座標、12 B)
                ldb     ,x
                lbeq    lc_err
                ldx     1,x
                ldb     ,x                      ; 先頭の文字
                cmpb    #$20
                lblo    lc_err
                cmpb    #$FE
                lbhi    lc_err
                stb     3,s
                ldy     #WK_GFX
                tst     LC_BOX,s
                beq     lc_color
                ldb     GFX_FG,y
                bra     lc_color_set
lc_color
                ldd     LC_CL,s
                cmpd    #255
                lbhi    lc_err
                andb    #7
lc_color_set
                stb     2,s
                clr     0,s
                lda     #SCMD_CHRLINE
                sta     1,s                     ; CHARACTER LINE
                clr     4,s
                clr     6,s
                clr     8,s
                clr     10,s
                ldb     LC_BOX+1,s
                stb     12,s
                ldd     LC_Y1,s
                cmpd    #$8000
                bne     lc_start
                ldd     GFX_LASTY,y             ; 始点の省略は直前の点
                std     LC_Y1,s
                ldd     GFX_LASTX,y
                std     LC_X1,s
lc_start
                ldd     LC_X2,s                 ; 範囲の外でも終点を直前の点にする
                std     GFX_LASTX,y
                ldd     LC_Y2,s
                std     GFX_LASTY,y
                ldd     LC_X1,s
                bsr     lc_col
                stb     5,s
                ldd     LC_Y1,s
                bsr     lc_row
                stb     7,s
                ldd     LC_X2,s
                bsr     lc_col
                stb     9,s
                ldd     LC_Y2,s
                bsr     lc_row
                stb     11,s
                leax    ,s
                ldb     #13
                clra
                lbsr    gfx_xfer
                leas    13,s
                rts
lc_col
                tsta
                bne     lc_err
                cmpb    <WK_WIDTH
                bhs     lc_err
                rts
lc_row
                tsta
                bne     lc_err
                cmpb    <WK_LINES
                bhs     lc_err
                rts
lc_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
