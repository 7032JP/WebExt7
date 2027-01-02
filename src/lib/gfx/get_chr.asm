; GET@ 形式 1・2 (キャラクタ座標の矩形の文字を配列へ)
;
; 受け取ったバイトを配列の要素の先頭から順に詰める (ヘッダは付けない)。座標は桁 0〜WK_WIDTH−1、
; 行 0〜WK_LINES−1 で外は 5。始点と終点は小さい方を始点にそろえる。必要なバイト数 (形式 1 は
; 桁数×行数、形式 2 はその 2 倍) が配列の大きさを超えれば err_raise (9)。
; 入口: スタックに書いた順で X1、Y1、X2、Y2 を積む (Y2 が 2,s)。X = 配列のヘッダ ([dims:1][size:2]…)、
;       B = 要素の大きさ、A = 形式 (1 / 2)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 8,s で捨てる
; 持ち越し: 状態は U が指す枠 (スタック上) に置き、gfx_xfer・int_mul16 をまたぐ。U は入口で積んで戻す。

                include "ABI.inc"

                section gfx_get_chr
                export  gfx_get_chr
                import  gfx_xfer
                import  int_mul16
                import  err_raise

GC_FORM         equ     0               ; 1 形式
GC_ESZ          equ     1               ; 1 要素の大きさ
GC_CAP          equ     2               ; 2 配列の大きさ (バイト)
GC_DST          equ     4               ; 2 書き込み位置
GC_LEFT         equ     6               ; 2 残りのバイト数
GC_LIST         equ     8               ; 6 送る並び
GC_RET          equ     14              ; 128 戻り値
GC_SIZE         equ     142
GC_Y2           equ     GC_SIZE+4
GC_X2           equ     GC_SIZE+6
GC_Y1           equ     GC_SIZE+8
GC_X1           equ     GC_SIZE+10

gfx_get_chr
                pshs    u
                leas    -GC_SIZE,s
                leau    ,s
                sta     GC_FORM,u
                stb     GC_ESZ,u
; 配列の大きさ = Π size × 要素の大きさ、要素の先頭
                ldb     ,x+                     ; dims
                pshs    b
                ldd     #1
gc_cap
                std     GC_CAP,u
                ldd     ,x++
                pshs    x
                ldx     GC_CAP,u
                lbsr    int_mul16               ; D = 積
                puls    x
                dec     ,s
                bne     gc_cap
                leas    1,s
                stx     GC_DST,u
                pshs    d
                ldb     GC_ESZ,u
                clra
                tfr     d,x
                puls    d
                lbsr    int_mul16
                std     GC_CAP,u
; 座標 (キャラクタ座標。小さい方を始点に)
                ldd     GC_X1,u
                ldx     GC_X2,u
                lbsr    gc_rng_w
                stb     GC_LIST+2,u
                tfr     x,d
                stb     GC_LIST+4,u
                ldd     GC_Y1,u
                ldx     GC_Y2,u
                lbsr    gc_rng_h
                stb     GC_LIST+3,u
                tfr     x,d
                stb     GC_LIST+5,u
; 必要なバイト数
                ldb     GC_LIST+4,u
                subb    GC_LIST+2,u
                incb                            ; 桁数
                lda     GC_LIST+5,u
                suba    GC_LIST+3,u
                inca                            ; 行数
                mul
                pshs    a
                lda     GC_FORM,u
                cmpa    #2
                puls    a
                bne     gc_need
                aslb                            ; 形式 2 は 2 倍
                rola
gc_need
                std     GC_LEFT,u
                cmpd    GC_CAP,u
                bls     gc_send
                lda     #ERR_SUBSCRIPT
                lbra    err_raise
gc_send
                clr     GC_LIST+0,u
                lda     #SCMD_GETCB1                    ; GET Character BLOCK 1
                ldb     GC_FORM,u
                cmpb    #2
                bne     gc_cmd
                lda     #SCMD_GETCB2                    ; GET Character BLOCK 2
gc_cmd
                sta     GC_LIST+1,u
                leax    GC_LIST,u
                ldb     #6
                lbsr    gc_xfer
                leax    GC_RET+4,u
                ldb     GC_RET+3,u
gc_more
                lbsr    gc_copy
                tst     GC_RET+1,u
                bpl     gc_done                 ; 継続フラグ 0
                clr     GC_LIST+0,u
                lda     #SCMD_CONTINUE                    ; CONTINUE
                sta     GC_LIST+1,u
                leax    GC_LIST,u
                ldb     #2
                lbsr    gc_xfer
                leax    GC_RET+5,u
                ldb     GC_RET+4,u
                bra     gc_more
gc_done
                leas    GC_SIZE,s
                puls    u,pc

; X、B を送り、戻り値 128 B を GC_RET へ
gc_xfer
                leay    GC_RET,u
                lda     #128
                lbra    gfx_xfer
; X から B バイトを GC_DST へ写す (GC_LEFT を超える分は捨てる)。A, B, X, Y, CC 破壊
gc_copy
                ldy     GC_DST,u
                tstb
                beq     gc_copy_done
gc_copy_lp
                pshs    b
                ldd     GC_LEFT,u
                puls    b
                beq     gc_copy_done            ; (puls は CC を変えない)
                lda     ,x+
                sta     ,y+
                pshs    b
                ldd     GC_LEFT,u
                subd    #1
                std     GC_LEFT,u
                puls    b
                decb
                bne     gc_copy_lp
gc_copy_done
                sty     GC_DST,u
                rts
; D、X = 桁の 2 つ (0〜WK_WIDTH−1) → B = 小さい方、X = 大きい方 (外は 5)
gc_rng_w
                pshs    d
                ldb     <WK_WIDTH
                bra     gc_rng
gc_rng_h
                pshs    d
                ldb     <WK_LINES
gc_rng
                clra
                pshs    d                       ; 0,s = 上限 (1 つ外)、2,s = 1 つ目
                ldd     2,s
                cmpd    ,s
                bhs     gc_rng_err
                cmpx    ,s
                bhs     gc_rng_err
                leas    2,s
                leas    2,s                     ; (1 つ目は D のまま)
                pshs    x
                cmpd    ,s++
                bls     gc_rng_ok
                exg     d,x
gc_rng_ok
                rts
gc_rng_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
