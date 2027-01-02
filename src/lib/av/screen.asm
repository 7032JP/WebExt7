; SCREEN@ mode
;
;
; mode 0 は 640×200 8 色 2 画面、mode 1 は 320×200 4096 色。サブの再起動を待って con_init をやり直し
; (固定の時間だけ待ってから、上限付きで BUSY の解除を待つ)、ページとオフセットの写しと表示位置を初めに戻す。
; 入口: D = mode (0、1。外は Illegal Function Call) / 出口: A, B, X, Y, CC 破壊 (I は呼ばれたときのまま)。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_screen
                export  av_screen
                import  con_init
                import  err_raise

SUB_BOOT_DELAY  equ     4096            ; リセットが効くまでの待ち (ループ回数)
SUB_BOOT_LIMIT  equ     65000           ; 再起動の BUSY 待ちの上限 (ループ回数)

av_screen
                cmpd    #1
                bhi     screen_err
                pshs    cc,b
                orcc    #$10
                tstb
                bne     screen_320
                clr     IO_SUBMODE
                lda     #SUBBANK_A
                sta     IO_SUBBANK
                bra     screen_boot
screen_320
                lda     #SUBMODE_320
                sta     IO_SUBMODE
                lda     #SUBBANK_B
                sta     IO_SUBBANK
screen_boot
                ldx     #SUB_BOOT_DELAY
screen_delay
                leax    -1,x
                bne     screen_delay
                ldx     #SUB_BOOT_LIMIT
screen_wait
                lda     IO_SUBCTRL
                bpl     screen_ready
                leax    -1,x
                bne     screen_wait
screen_ready
                lbsr    con_init
                ldx     #WK_AV
                clr     AV_D430,x
                clr     AV_OFS0,x
                clr     AV_OFS0+1,x
                clr     AV_OFS1,x
                clr     AV_OFS1+1,x
                lda     #AV_MON_A
                tst     1,s
                beq     screen_mon
                lda     #AV_MON_B
screen_mon
                sta     AV_SUBMON,x
; 表示の状態を con_init の INIT の値に戻す
                clr     <WK_COL
                clr     <WK_ROW
                lda     #CON_WIDTH
                sta     <WK_WIDTH
                lda     #CON_LINES
                sta     <WK_LINES
                ldx     #WK_GFX
                clr     GFX_CTOP,x
                sta     GFX_CLINES,x
; TTL パレットの写しを書き直す
                ldx     #WK_PALETTE
                ldy     #IO_PALETTE
                ldb     #8
screen_pal
                lda     ,x+
                sta     ,y+
                decb
                bne     screen_pal
                puls    cc,b,pc
screen_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
