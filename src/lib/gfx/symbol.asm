; SYMBOL
;
; 座標は gfx_clip で範囲を処理する。倍率は 0〜255、色は 0〜7、角度は 0〜3、機能は 0〜4 で、
; 外は err_raise (5)。文字列が空なら何もしない。81 文字目以降は送らない (1 回のコマンドの上限)。
; 入口: スタックに書いた順で X、Y、横倍率、縦倍率、色 (−1 省略)、角度 (−1 省略)、
;       機能 (−1 省略) を積む (機能が 2,s)。X = 文字列のディスクリプタ
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 14,s で捨てる
; 持ち越し: ディスクリプタを Y に持ち gfx_clip (Y 保存) をまたぐ。送る並びはスタック。

                include "ABI.inc"

                section gfx_symbol
                export  gfx_symbol
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

SY_MAXCH        equ     80
; スタックの配置 (leas -92,s の後)
SY_SIZE         equ     92              ; 送る並び (0 継続、1 コマンド、2 CL、3 F、4 A、5 W、6 H、7〜8 X、9〜10 Y、11 N、12〜 文字列)
SY_FN           equ     SY_SIZE+2
SY_ANG          equ     SY_SIZE+4
SY_CL           equ     SY_SIZE+6
SY_H            equ     SY_SIZE+8
SY_W            equ     SY_SIZE+10
SY_Y            equ     SY_SIZE+12
SY_X            equ     SY_SIZE+14

gfx_symbol
                leas    -SY_SIZE,s
                tfr     x,y
                ldd     SY_X,s
                ldx     SY_Y,s
                lbsr    gfx_clip
                std     7,s
                stx     9,s
                clr     0,s
                lda     #SCMD_SYMBOL
                sta     1,s                     ; SYMBOL
                ldx     #WK_GFX
                ldd     SY_CL,s
                cmpd    #-1
                bne     sy_cl
                ldb     GFX_FG,x
                bra     sy_cl_set
sy_cl
                cmpd    #7
                bhi     sy_err
sy_cl_set
                stb     2,s
                ldd     SY_FN,s
                cmpd    #-1
                bne     sy_fn
                ldd     #0
sy_fn
                cmpd    #4
                bhi     sy_err
                stb     3,s
                ldd     SY_ANG,s
                cmpd    #-1
                bne     sy_ang
                ldd     #0
sy_ang
                cmpd    #3
                bhi     sy_err
                stb     4,s
                ldd     SY_W,s
                cmpd    #255
                bhi     sy_err
                stb     5,s
                ldd     SY_H,s
                cmpd    #255
                bhi     sy_err
                stb     6,s
                ldb     ,y                      ; 長さ
                beq     sy_done
                cmpb    #SY_MAXCH
                bls     sy_len
                ldb     #SY_MAXCH
sy_len
                stb     11,s
                ldy     1,y                     ; 本体
                leax    12,s
sy_copy
                lda     ,y+
                sta     ,x+
                decb
                bne     sy_copy
                ldb     11,s
                addb    #12                     ; 送るバイト数 = 12 + N
                leax    ,s
                clra
                lbsr    gfx_xfer
sy_done
                leas    SY_SIZE,s
                rts
sy_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
