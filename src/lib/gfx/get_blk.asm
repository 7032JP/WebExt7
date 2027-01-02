; GET@ 形式 3・4 (グラフィック座標の矩形の点を配列へ)
;
; 受け取ったバイトを配列の要素の先頭から順に詰める (ヘッダは付けない)。
; 座標は gfx_clip で範囲を処理し、小さい方を始点にそろえる。必要なバイト数は
; 行数 × ((桁 + 7) ÷ 8) (形式 4 はその 3 倍)。配列が小さければ err_raise (9) (gfx_get_chr と同じ方針)。
; 色は 0〜7 (外は 5)。
; 入口: スタックに書いた順で X1、Y1、X2、Y2、色の数 (0〜8。0 は省略) を積む (色の数が 2,s)。
;       Y = 色の並び (各 2 B)、X = 配列のヘッダ、B = 要素の大きさ、A = 形式 (3 / 4)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 10,s で捨てる
; 持ち越し: 状態は U が指す枠 (スタック上) に置き、gfx_clip・gfx_xfer・int_mul16 をまたぐ。

                include "ABI.inc"

                section gfx_get_blk
                export  gfx_get_blk
                import  gfx_clip
                import  gfx_xfer
                import  int_mul16
                import  err_raise

GB_FORM         equ     0               ; 1 形式
GB_ESZ          equ     1               ; 1 要素の大きさ
GB_CAP          equ     2               ; 2 配列の大きさ
GB_DST          equ     4               ; 2 書き込み位置
GB_LEFT         equ     6               ; 2 残り
GB_CLR          equ     8               ; 2 色の並び
GB_LIST         equ     10              ; 20 送る並び (0 継続、1 コマンド、2〜9 枠、10 N、11〜 色)
GB_RET          equ     30              ; 128 戻り値
GB_SIZE         equ     158
GB_NC           equ     GB_SIZE+4
GB_Y2           equ     GB_SIZE+6
GB_X2           equ     GB_SIZE+8
GB_Y1           equ     GB_SIZE+10
GB_X1           equ     GB_SIZE+12

gfx_get_blk
                pshs    u
                leas    -GB_SIZE,s
                leau    ,s
                sta     GB_FORM,u
                stb     GB_ESZ,u
                sty     GB_CLR,u
                ldb     ,x+
                pshs    b
                ldd     #1
gb_cap
                std     GB_CAP,u
                ldd     ,x++
                pshs    x
                ldx     GB_CAP,u
                lbsr    int_mul16
                puls    x
                dec     ,s
                bne     gb_cap
                leas    1,s
                stx     GB_DST,u
                pshs    d
                ldb     GB_ESZ,u
                clra
                tfr     d,x
                puls    d
                lbsr    int_mul16
                std     GB_CAP,u
; 枠
                ldd     GB_X1,u
                ldx     GB_Y1,u
                lbsr    gfx_clip
                std     GB_LIST+2,u
                stx     GB_LIST+4,u
                ldd     GB_X2,u
                ldx     GB_Y2,u
                lbsr    gfx_clip
                cmpd    GB_LIST+2,u
                bhs     gb_x_ok
                pshs    d
                ldd     GB_LIST+2,u
                puls    y
                sty     GB_LIST+2,u
gb_x_ok
                std     GB_LIST+6,u
                cmpx    GB_LIST+4,u
                bhs     gb_y_ok
                ldy     GB_LIST+4,u
                stx     GB_LIST+4,u
                tfr     y,x
gb_y_ok
                stx     GB_LIST+8,u
; 必要なバイト数 = 行数 × ((桁 + 7) ÷ 8) (× 3)
                ldd     GB_LIST+6,u
                subd    GB_LIST+2,u
                addd    #8                      ; 桁数 + 7
                lsra
                rorb
                lsra
                rorb
                lsra
                rorb
                pshs    d
                ldd     GB_LIST+8,u
                subd    GB_LIST+4,u
                addd    #1
                puls    x
                lbsr    int_mul16
                pshs    a
                lda     GB_FORM,u
                cmpa    #4
                puls    a
                bne     gb_need
                pshs    d
                aslb
                rola
                addd    ,s++
gb_need
                std     GB_LEFT,u
                cmpd    GB_CAP,u
                bls     gb_cmd
                lda     #ERR_SUBSCRIPT
                lbra    err_raise
gb_cmd
                clr     GB_LIST+0,u
                lda     GB_FORM,u
                cmpa    #4
                bne     gb_one
                lda     #SCMD_GETBLK2                    ; GET BLOCK 2
                sta     GB_LIST+1,u
                ldb     #10
                bra     gb_send
gb_one
                lda     #SCMD_GETBLK1                    ; GET BLOCK 1
                sta     GB_LIST+1,u
                leax    GB_LIST+11,u
                ldb     GB_NC+1,u
                beq     gb_bg
                stb     GB_LIST+10,u
                ldy     GB_CLR,u
gb_clist
                pshs    b
                ldd     ,y++
                cmpd    #7
                bhi     gb_err
                stb     ,x+
                puls    b
                decb
                bne     gb_clist
                bra     gb_clen
gb_bg
                lda     #7                      ; 省略: 背景色以外の 7 色
                sta     GB_LIST+10,u
                ldy     #WK_GFX
                ldb     GFX_BG,y
                clra
gb_bglp
                pshs    b
                cmpa    ,s+
                beq     gb_bgskip
                sta     ,x+
gb_bgskip
                inca
                cmpa    #8
                bne     gb_bglp
gb_clen
                ldb     GB_LIST+10,u
                addb    #11
gb_send
                leax    GB_LIST,u
                lbsr    gb_xfer
                leax    GB_RET+4,u
                ldb     GB_RET+3,u
gb_more
                lbsr    gb_copy
                tst     GB_RET+1,u
                bpl     gb_done
                clr     GB_LIST+0,u
                lda     #SCMD_CONTINUE
                sta     GB_LIST+1,u
                leax    GB_LIST,u
                ldb     #2
                lbsr    gb_xfer
                leax    GB_RET+5,u
                ldb     GB_RET+4,u
                bra     gb_more
gb_done
                leas    GB_SIZE,s
                puls    u,pc
gb_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

gb_xfer
                leay    GB_RET,u
                lda     #128
                lbra    gfx_xfer
; X から B バイトを GB_DST へ (GB_LEFT を超える分は捨てる)
gb_copy
                ldy     GB_DST,u
                tstb
                beq     gb_copy_done
gb_copy_lp
                pshs    b
                ldd     GB_LEFT,u
                puls    b
                beq     gb_copy_done
                lda     ,x+
                sta     ,y+
                pshs    b
                ldd     GB_LEFT,u
                subd    #1
                std     GB_LEFT,u
                puls    b
                decb
                bne     gb_copy_lp
gb_copy_done
                sty     GB_DST,u
                rts

                end
