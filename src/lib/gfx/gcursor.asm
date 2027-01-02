; GCURSOR (X,Y),(変数,変数)…
;
; コマンドの間だけキーの IRQ をサブへ戻し ($FD02 bit0 = 0)、終わったらメインへ戻す。
; $FD02 は書き込み専用なので、写し WK_IRQMASK の bit0 だけを変えて写しと $FD02 の両方へ書く
; (タイマー IRQ の許可などの他のビットは保つ)。
; 初期座標は gfx_clip で範囲を処理する。色は 0〜7 (外は 5)。
; 入口: スタックに書いた順で X、Y、色 (−1 省略) を積む (色が 2,s)。B = 組の数
; 出口: X = 読んだ座標の並び (WK_STRBUF。各 [X:2][Y:2]、組の数だけ)。A, B, Y, CC 破壊。U 保存。
;       引数は呼び出し側が leas 6,s で捨てる
; 持ち越し: 送る並びと戻り値の受け皿をスタックに組み、gfx_clip・gfx_xfer をまたいで持つ。

                include "ABI.inc"

                section gfx_gcursor
                export  gfx_gcursor
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

; スタックの配置 (leas -8,s の後)
GU_LIST         equ     0               ; 8 B 送る並び (0 継続、1 コマンド、2 CL、3 N、4〜5 X、6〜7 Y)
GU_CL           equ     10
GU_Y            equ     12
GU_X            equ     14

gfx_gcursor
                tstb
                lbeq    gu_syn
                cmpb    #10
                lbhi    gu_syn
                leas    -8,s
                stb     3,s
                ldd     GU_X,s
                ldx     GU_Y,s
                lbsr    gfx_clip
                std     4,s
                stx     6,s
                clr     0,s
                lda     #SCMD_GCURSOR
                sta     1,s                     ; GRAPHIC CURSOR
                ldd     GU_CL,s
                cmpd    #-1
                bne     gu_cl
                ldx     #WK_GFX
                ldb     GFX_FG,x
                bra     gu_cl_set
gu_cl
                cmpd    #7
                bhi     gu_err
gu_cl_set
                stb     2,s
                pshs    cc
                orcc    #$10                    ; 写しと $FD02 を IRQ から守って書き換える
                lda     <WK_IRQMASK
                anda    #$FF-IRQMASK_KEY
                sta     <WK_IRQMASK
                sta     IO_IRQMASK              ; キーの IRQ をサブへ (他のビットは写しのまま)
                puls    cc
                leas    -44,s                   ; 戻り値の受け皿 (相対 0〜42)
                ldb     47,s                    ; N
                lda     #4
                mul
                addb    #3
                tfr     b,a                     ; 受け取るバイト数 = 3 + 4N
                leax    44,s
                leay    ,s
                ldb     #8
                lbsr    gfx_xfer
                ldb     47,s
                lda     #4
                mul                             ; 写すバイト数
                leax    3,s
                ldy     #WK_STRBUF
gu_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     gu_copy
                leas    44,s
                pshs    cc
                orcc    #$10
                lda     <WK_IRQMASK
                ora     #IRQMASK_KEY
                sta     <WK_IRQMASK
                sta     IO_IRQMASK              ; キーの IRQ をメインへ戻す
                puls    cc
                leas    8,s
                ldx     #WK_STRBUF
                rts
gu_syn
                lda     #ERR_SYNTAX
                lbra    err_raise
gu_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
