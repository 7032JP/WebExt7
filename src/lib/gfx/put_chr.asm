; PUT@ 形式 1・2 (配列の文字をキャラクタ座標の矩形へ)
;
; 配列の要素の先頭から 桁数×行数 (形式 2 はその 2 倍) バイトを送る。座標の扱いと配列の大きさの検査
; (9) は gfx_get_chr と同じ。色は 0〜7 (外は 5)。文字の色は色の指定によらず COLOR の前景色にする
; (PUT@(0,2)-(1,2),Q%,2 も ,5 も白、COLOR 3 の後の PUT@ は色 3。7T-BASIC 3.51 は 7T-BASIC 3.1 の動作に合わせる)。
; 入口: スタックに書いた順で X1、Y1、X2、Y2、色 (−1 省略) を積む (色が 2,s)。X = 配列のヘッダ、
;       B = 要素の大きさ、A = 形式 (1 / 2)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 10,s で捨てる
; 持ち越し: 状態は U が指す枠 (スタック上) に置き、gfx_xfer・int_mul16 をまたぐ。U は入口で積んで戻す。

                include "ABI.inc"

                section gfx_put_chr
                export  gfx_put_chr
                import  gfx_xfer
                import  int_mul16
                import  err_raise

PC_FORM         equ     0               ; 1 形式
PC_ESZ          equ     1               ; 1 要素の大きさ
PC_CAP          equ     2               ; 2 配列の大きさ
PC_SRC          equ     4               ; 2 読む位置
PC_LEFT         equ     6               ; 2 残りのバイト数
PC_LIST         equ     8               ; 128 送る並び (相対 1 から)
PC_SIZE         equ     136
PC_CL           equ     PC_SIZE+4
PC_Y2           equ     PC_SIZE+6
PC_X2           equ     PC_SIZE+8
PC_Y1           equ     PC_SIZE+10
PC_X1           equ     PC_SIZE+12
PC_FIRST        equ     119             ; 最初のコマンドで送る上限
PC_CONT         equ     120             ; CONTINUE 1 回の上限

gfx_put_chr
                pshs    u
                leas    -PC_SIZE,s
                leau    ,s
                sta     PC_FORM,u
                stb     PC_ESZ,u
                ldb     ,x+                     ; dims
                pshs    b
                ldd     #1
pc_cap
                std     PC_CAP,u
                ldd     ,x++
                pshs    x
                ldx     PC_CAP,u
                lbsr    int_mul16
                puls    x
                dec     ,s
                bne     pc_cap
                leas    1,s
                stx     PC_SRC,u
                pshs    d
                ldb     PC_ESZ,u
                clra
                tfr     d,x
                puls    d
                lbsr    int_mul16
                std     PC_CAP,u
                ldd     PC_X1,u
                ldx     PC_X2,u
                lbsr    pc_rng_w
                stb     PC_LIST+2,u
                tfr     x,d
                stb     PC_LIST+4,u
                ldd     PC_Y1,u
                ldx     PC_Y2,u
                lbsr    pc_rng_h
                stb     PC_LIST+3,u
                tfr     x,d
                stb     PC_LIST+5,u
                ldb     PC_LIST+4,u
                subb    PC_LIST+2,u
                incb
                lda     PC_LIST+5,u
                suba    PC_LIST+3,u
                inca
                mul
                pshs    a
                lda     PC_FORM,u
                cmpa    #2
                puls    a
                bne     pc_need
                aslb
                rola
pc_need
                std     PC_LEFT,u
                cmpd    PC_CAP,u
                bls     pc_color
                lda     #ERR_SUBSCRIPT
                lbra    err_raise
pc_color
                ldd     PC_CL,u                 ; 色は範囲だけ確かめて使わない (先頭の説明)
                cmpd    #-1
                beq     pc_cl
                cmpd    #7
                lbhi    pc_rng_err
pc_cl
                ldx     #WK_GFX
                ldb     GFX_FG,x
pc_cl_set
                stb     PC_LIST+6,u             ; at (形式 2 は不問)
                lda     #SCMD_PUTCB1                    ; PUT Character BLOCK 1
                ldb     PC_FORM,u
                cmpb    #2
                bne     pc_cmd
                lda     #SCMD_PUTCB2                    ; PUT Character BLOCK 2
pc_cmd
                sta     PC_LIST+1,u
                ldb     #PC_FIRST
                leay    PC_LIST+8,u             ; データの置き場
                lbsr    pc_fill                 ; B = 今回の数、PC_LIST+0 = 継続フラグ
                stb     PC_LIST+7,u
                addb    #8
                leax    PC_LIST,u
                clra
                lbsr    gfx_xfer
pc_more
                ldd     PC_LEFT,u
                beq     pc_done
                lda     #SCMD_CONTINUE                    ; CONTINUE
                sta     PC_LIST+1,u
                ldb     #PC_CONT
                leay    PC_LIST+3,u
                lbsr    pc_fill
                stb     PC_LIST+2,u
                addb    #3
                leax    PC_LIST,u
                clra
                lbsr    gfx_xfer
                bra     pc_more
pc_done
                leas    PC_SIZE,s
                puls    u,pc

; Y へ min(B, 残り) バイトを写し、B = 写した数、PC_LIST+0 = 残りがあれば $80。A, X, Y, CC 破壊
pc_fill
                pshs    b
                ldd     PC_LEFT,u
                tsta
                bne     pc_fill_max
                cmpb    ,s
                bhs     pc_fill_max
                stb     ,s                      ; 残りの方が少ない
pc_fill_max
                ldd     PC_LEFT,u
                subb    ,s
                sbca    #0
                std     PC_LEFT,u
                clr     PC_LIST+0,u
                cmpd    #0
                beq     pc_fill_cp
                lda     #$80
                sta     PC_LIST+0,u
pc_fill_cp
                ldb     ,s
                ldx     PC_SRC,u
pc_fill_lp
                lda     ,x+
                sta     ,y+
                decb
                bne     pc_fill_lp
                stx     PC_SRC,u
                puls    b,pc
pc_rng_w
                pshs    d
                ldb     <WK_WIDTH
                bra     pc_rng
pc_rng_h
                pshs    d
                ldb     <WK_LINES
pc_rng
                clra
                pshs    d
                ldd     2,s
                cmpd    ,s
                bhs     pc_rng_err
                cmpx    ,s
                bhs     pc_rng_err
                leas    4,s
                pshs    x
                cmpd    ,s++
                bls     pc_rng_ok
                exg     d,x
pc_rng_ok
                rts
pc_rng_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
