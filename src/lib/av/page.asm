; PAGE active, display
;
;
; サブ CPU のコードが $D430 ビット 2 の VSYNC を待って書く。320 モードでは Illegal Function Call。
; 入口: D = アクティブ、X = ディスプレイ (0、1) / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_page
                export  av_page
                import  av_subcall
                import  err_raise

av_page
                cmpd    #1
                bhi     page_err
                cmpx    #1
                bhi     page_err
                ldy     #WK_AV
                lda     AV_SUBMON,y
                cmpa    #AV_MON_B
                beq     page_err
                lda     AV_D430,y
                anda    #~(D430_ACTIVE|D430_DISPLAY)
                tstb
                beq     page_a0
                ora     #D430_ACTIVE
page_a0
                cmpx    #0
                beq     page_d0
                ora     #D430_DISPLAY
page_d0
                sta     AV_D430,y
                pshs    a
                leay    ,s
                lda     #1
                leax    page_code,pcr
                ldb     #page_code_end-page_code
                lbsr    av_subcall
                puls    a,pc
page_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ---- サブ CPU で動くコード (相対 15。引数は直後) ----
page_code
                ldx     #SUBIO
page_wait
                lda     SUBIO_D430,x
                bita    #D430_VSYNC
                beq     page_wait
                lda     page_code_end,pcr
                sta     SUBIO_D430,x
                rts
page_code_end

                end
