; LINE (直線・箱・塗った箱)
;
; 座標は gfx_clip で範囲を処理する。色は 0〜7、機能は 0〜4 で、外は err_raise (5)。
; 終点を直前の点 (WK_GFX の GFX_LASTX / GFX_LASTY) にする。
; 入口: スタックに書いた順で X1、Y1 (始点の省略は Y1 = $8000)、X2、Y2、機能 (−1 省略)、
;       色 (−1 省略)、箱 (0 直線 / 1 B / 2 BF) を積む (箱が 2,s)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 14,s で捨てる
; 持ち越し: 送る並びをスタックに組み、gfx_clip (Y 保存) と gfx_xfer をまたいで持つ。

                include "ABI.inc"

                section gfx_line
                export  gfx_line
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

; スタックの配置 (leas -13,s の後)
LN_BOX          equ     15
LN_CL           equ     17
LN_FN           equ     19
LN_Y2           equ     21
LN_X2           equ     23
LN_Y1           equ     25
LN_X1           equ     27

gfx_line
                leas    -13,s                   ; 0〜12 送る並び (相対 1 から)
                ldy     #WK_GFX
                ldd     LN_Y1,s
                cmpd    #$8000
                bne     ln_start
                ldd     GFX_LASTX,y             ; 始点の省略は直前の点
                ldx     GFX_LASTY,y
                bra     ln_start_set
ln_start
                ldd     LN_X1,s
                ldx     LN_Y1,s
                lbsr    gfx_clip
ln_start_set
                std     4,s
                stx     6,s
                ldd     LN_X2,s
                ldx     LN_Y2,s
                lbsr    gfx_clip
                std     8,s
                stx     10,s
                std     GFX_LASTX,y
                stx     GFX_LASTY,y
                clr     0,s
                lda     #SCMD_LINE
                sta     1,s                     ; LINE
                ldd     LN_CL,s
                cmpd    #-1
                bne     ln_color
                ldb     GFX_FG,y
                bra     ln_color_set
ln_color
                cmpd    #7
                bhi     ln_err
ln_color_set
                stb     2,s
                ldd     LN_FN,s
                cmpd    #-1
                bne     ln_fn
                ldd     #0
ln_fn
                cmpd    #4
                bhi     ln_err
                stb     3,s
                ldb     LN_BOX+1,s
                stb     12,s
                leax    ,s
                ldb     #13
                clra
                lbsr    gfx_xfer
                leas    13,s
                rts
ln_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
