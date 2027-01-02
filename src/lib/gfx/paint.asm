; PAINT
;
; 座標は gfx_clip で範囲を処理する。塗色の省略は COLOR の前景色。塗色・境界色は 0〜7 で、外は
; err_raise (5)。境界色が 0 個なら塗色 1 色を境界にする。9 色以上はコンパイラが呼ばない
; (何も描かない)。
; 入口: スタックに書いた順で X、Y、塗色 (−1 省略) を積む (塗色が 2,s)。
;       X = 境界色の並び (各 2 B の整数)、B = 個数 (0〜8)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 6,s で捨てる
; 持ち越し: 境界色の並びを Y に持ち gfx_clip (Y 保存) をまたぐ。送る並びはスタック。

                include "ABI.inc"

                section gfx_paint
                export  gfx_paint
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

; スタックの配置 (leas -16,s の後)
PT_LIST         equ     0               ; 16 B 送る並び (0 継続、1 コマンド、2〜3 X、4〜5 Y、6 Pc、7 Nc、8〜 Bc)
PT_PC           equ     18
PT_Y            equ     20
PT_X            equ     22

gfx_paint
                leas    -16,s
                stb     7,s                     ; Nc (仮)
                tfr     x,y
                ldd     PT_X,s
                ldx     PT_Y,s
                lbsr    gfx_clip
                std     2,s
                stx     4,s
                clr     0,s
                lda     #SCMD_PAINT
                sta     1,s                     ; PAINT
                ldd     PT_PC,s
                cmpd    #-1
                bne     pt_pc
                ldx     #WK_GFX
                ldb     GFX_FG,x
                bra     pt_pc_set
pt_pc
                cmpd    #7
                bhi     pt_err
pt_pc_set
                stb     6,s
                ldb     7,s
                bne     pt_list
                lda     6,s                     ; 境界色の省略は塗色
                sta     8,s
                inc     7,s
                bra     pt_send
pt_list
                leax    8,s
pt_copy
                pshs    b
                ldd     ,y++
                cmpd    #7
                bhi     pt_err
                stb     ,x+
                puls    b
                decb
                bne     pt_copy
pt_send
                ldb     7,s
                addb    #8                      ; 送るバイト数 = 8 + Nc
                leax    ,s
                clra
                lbsr    gfx_xfer
                leas    16,s
                rts
pt_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
