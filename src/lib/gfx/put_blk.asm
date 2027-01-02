; PUT@ 形式 3・4 (配列の点をグラフィック座標の矩形へ)
;
; 配列の要素の先頭から gfx_get_blk と同じバイト数を送る。座標・配列の大きさの扱いは gfx_get_blk と同じ。
; 機能は 0〜4、色は 0〜7 (外は 5)。色の省略は前景色 (形式 4 は不問)。
; 入口: スタックに書いた順で X1、Y1、X2、Y2、機能、色 (−1 省略) を積む (色が 2,s)。X = 配列のヘッダ、
;       B = 要素の大きさ、A = 形式 (3 / 4)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 12,s で捨てる
; 持ち越し: 状態は U が指す枠 (スタック上) に置き、gfx_clip・gfx_xfer・int_mul16 をまたぐ。

                include "ABI.inc"

                section gfx_put_blk
                export  gfx_put_blk
                import  gfx_clip
                import  gfx_xfer
                import  int_mul16
                import  err_raise

PB_FORM         equ     0               ; 1 形式
PB_ESZ          equ     1               ; 1 要素の大きさ
PB_CAP          equ     2               ; 2 配列の大きさ
PB_SRC          equ     4               ; 2 読む位置
PB_LEFT         equ     6               ; 2 残り
PB_LIST         equ     8               ; 128 送る並び (相対 1 から)
PB_SIZE         equ     136
PB_CL           equ     PB_SIZE+4
PB_FN           equ     PB_SIZE+6
PB_Y2           equ     PB_SIZE+8
PB_X2           equ     PB_SIZE+10
PB_Y1           equ     PB_SIZE+12
PB_X1           equ     PB_SIZE+14
PB_FIRST        equ     114             ; 最初のコマンドで送る上限
PB_CONT         equ     120             ; CONTINUE 1 回の上限

gfx_put_blk
                pshs    u
                leas    -PB_SIZE,s
                leau    ,s
                sta     PB_FORM,u
                stb     PB_ESZ,u
                ldb     ,x+
                pshs    b
                ldd     #1
pb_cap
                std     PB_CAP,u
                ldd     ,x++
                pshs    x
                ldx     PB_CAP,u
                lbsr    int_mul16
                puls    x
                dec     ,s
                bne     pb_cap
                leas    1,s
                stx     PB_SRC,u
                pshs    d
                ldb     PB_ESZ,u
                clra
                tfr     d,x
                puls    d
                lbsr    int_mul16
                std     PB_CAP,u
; 枠
                ldd     PB_X1,u
                ldx     PB_Y1,u
                lbsr    gfx_clip
                std     PB_LIST+2,u
                stx     PB_LIST+4,u
                ldd     PB_X2,u
                ldx     PB_Y2,u
                lbsr    gfx_clip
                cmpd    PB_LIST+2,u
                bhs     pb_x_ok
                pshs    d
                ldd     PB_LIST+2,u
                puls    y
                sty     PB_LIST+2,u
pb_x_ok
                std     PB_LIST+6,u
                cmpx    PB_LIST+4,u
                bhs     pb_y_ok
                ldy     PB_LIST+4,u
                stx     PB_LIST+4,u
                tfr     y,x
pb_y_ok
                stx     PB_LIST+8,u
; 必要なバイト数 = 行数 × ((桁 + 7) ÷ 8) (× 3)
                ldd     PB_LIST+6,u
                subd    PB_LIST+2,u
                addd    #8                      ; 桁数 + 7
                lsra
                rorb
                lsra
                rorb
                lsra
                rorb
                pshs    d
                ldd     PB_LIST+8,u
                subd    PB_LIST+4,u
                addd    #1
                puls    x
                lbsr    int_mul16
                pshs    a
                lda     PB_FORM,u
                cmpa    #4
                puls    a
                bne     pb_need
                pshs    d
                aslb
                rola
                addd    ,s++
pb_need
                std     PB_LEFT,u
                cmpd    PB_CAP,u
                bls     pb_cmd
                lda     #ERR_SUBSCRIPT
                lbra    err_raise
pb_cmd
                ldd     PB_FN,u
                cmpd    #4
                lbhi    pb_err
                stb     PB_LIST+11,u            ; F
                ldd     PB_CL,u
                cmpd    #-1
                bne     pb_cl
                ldx     #WK_GFX
                ldb     GFX_FG,x
                bra     pb_cl_set
pb_cl
                cmpd    #7
                lbhi    pb_err
pb_cl_set
                stb     PB_LIST+10,u            ; CL (形式 4 は不問)
                lda     #SCMD_PUTBLK1                    ; PUT BLOCK 1
                ldb     PB_FORM,u
                cmpb    #4
                bne     pb_c1
                lda     #SCMD_PUTBLK2                    ; PUT BLOCK 2
pb_c1
                sta     PB_LIST+1,u
                ldb     #PB_FIRST
                leay    PB_LIST+13,u
                lbsr    pb_fill
                stb     PB_LIST+12,u
                addb    #13
                leax    PB_LIST,u
                clra
                lbsr    gfx_xfer
pb_more
                ldd     PB_LEFT,u
                beq     pb_done
                lda     #SCMD_CONTINUE                    ; CONTINUE
                sta     PB_LIST+1,u
                ldb     #PB_CONT
                leay    PB_LIST+3,u
                lbsr    pb_fill
                stb     PB_LIST+2,u
                addb    #3
                leax    PB_LIST,u
                clra
                lbsr    gfx_xfer
                bra     pb_more
pb_done
                leas    PB_SIZE,s
                puls    u,pc
pb_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; Y へ min(B, 残り) バイトを写し、B = 写した数、PB_LIST+0 = 残りがあれば $80。A, X, Y, CC 破壊
pb_fill
                pshs    b
                ldd     PB_LEFT,u
                tsta
                bne     pb_fill_max
                cmpb    ,s
                bhs     pb_fill_max
                stb     ,s
pb_fill_max
                ldd     PB_LEFT,u
                subb    ,s
                sbca    #0
                std     PB_LEFT,u
                clr     PB_LIST+0,u
                cmpd    #0
                beq     pb_fill_cp
                lda     #$80
                sta     PB_LIST+0,u
pb_fill_cp
                ldb     ,s
                ldx     PB_SRC,u
pb_fill_lp
                lda     ,x+
                sta     ,y+
                decb
                bne     pb_fill_lp
                stx     PB_SRC,u
                puls    b,pc

                end
