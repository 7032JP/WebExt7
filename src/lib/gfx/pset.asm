; PSET / PRESET
;
; 座標は gfx_clip で範囲を処理する (横は 639 へ、縦は 199 へか 5)。色は 0〜7、機能は 0〜4 で、
; 外は err_raise (5)。直前の点 (WK_GFX の GFX_LASTX / GFX_LASTY) は変えない。
; 入口: スタックに書いた順で X、Y、色 (−1 省略)、機能 (−1 省略) を積む (機能が 2,s)。
;       B = 0 PSET / 1 PRESET
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 8,s で捨てる
; 持ち越し: B をスタックに置いて gfx_clip をまたぐ。送る並びは gfx_clip の後にスタックへ組む。

                include "ABI.inc"

                section gfx_pset
                export  gfx_pset
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

; スタックの配置 (pshs b、leas -9,s の後)
PS_LIST         equ     0               ; 9 B 送る並び (相対 1 から)
PS_KIND         equ     9               ; 1 B 0 PSET / 1 PRESET
PS_FN           equ     12              ; 2 B 機能
PS_CL           equ     14              ; 2 B 色
PS_Y            equ     16              ; 2 B 縦
PS_X            equ     18              ; 2 B 横

gfx_pset
                pshs    b
                leas    -9,s
                ldd     PS_X,s
                ldx     PS_Y,s
                lbsr    gfx_clip                ; D = 横、X = 縦
                std     3,s                     ; X1
                stx     5,s                     ; Y1
                ldy     #WK_GFX
                clr     0,s                     ; 継続フラグなし
                lda     #SCMD_POINT
                sta     1,s                     ; POINT
                lda     #1
                sta     2,s                     ; 点の数 1
                ldd     PS_CL,s
                cmpd    #-1
                bne     ps_color
                ldb     GFX_FG,y                ; PSET の省略は前景色
                tst     PS_KIND,s
                beq     ps_color_set
                ldb     GFX_BG,y                ; PRESET の省略は背景色
                bra     ps_color_set
ps_color
                cmpd    #7
                bhi     ps_err
ps_color_set
                stb     7,s
                ldd     PS_FN,s
                cmpd    #-1
                bne     ps_fn
                ldd     #0                         ; 機能の省略は PSET
ps_fn
                cmpd    #4
                bhi     ps_err
                stb     8,s
                leax    ,s
                ldb     #9
                clra
                lbsr    gfx_xfer
                leas    10,s
                rts
ps_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
