; SCROLL x, y [, page]
;
;
; オフセットは 640 モードで 80 × y + x (14 ビット)、320 モードで 40 × y + x (13 ビット)。OA イネーブルはビット 2 で
; 設計した。対象のページをアクティブにして書き、アクティブを戻す。
; $D008/$D009 は対象がアクティブページのときだけ更新する。VSYNC を待って書く。
; 入口: D = x、X = y、スタック 2,s = page (省略は −1 = アクティブページ)。スタックは呼び手が戻す
;       x は 640 モード 0〜79、320 モード 0〜39、y は 0〜199、page は 0、1 (320 モードは 0)。外は Illegal Function Call
; 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_scroll
                export  av_scroll
                import  av_subcall
                import  err_raise

av_scroll
                pshs    d,x                     ; 0,s = x、2,s = y、6,s = return の次 → page は 6,s
                leas    -5,s                    ; 引数の枠: 0,s = 選択、1,s = オフセット、3,s = 戻す値、4,s = 更新
                                                ; x は 5,s、y は 7,s、page は 11,s
                ldy     #WK_AV
                ldd     7,s
                cmpd    #199
                lbhi    scroll_err
; 1 行のバイト数と x の上限
                lda     AV_SUBMON,y
                cmpa    #AV_MON_B
                beq     scroll_320
                ldd     5,s
                cmpd    #79
                lbhi    scroll_err
                lda     #80
                ldb     8,s
                mul
                addd    5,s
                anda    #$3F
                bra     scroll_ofs
scroll_320
                ldd     5,s
                cmpd    #39
                lbhi    scroll_err
                ldd     11,s
                cmpd    #0
                lbgt    scroll_err
                lda     #40
                ldb     8,s
                mul
                addd    5,s
                anda    #$1F
scroll_ofs
                std     1,s
; 対象のページ (省略はアクティブ)
                ldd     11,s
                cmpd    #-1
                bne     scroll_page
                clrb
                lda     AV_D430,y
                bita    #D430_ACTIVE
                beq     scroll_page0
                incb
scroll_page0
                clra
scroll_page
                cmpd    #1
                lbhi    scroll_err
                pshs    b                       ; 0,s = ページ。以後オフセットは 1 ずれる
                lda     AV_D430,y
                ora     #D430_OAEN
                sta     AV_D430,y
                sta     4,s                     ; 戻す値
                anda    #~D430_ACTIVE
                tstb
                beq     scroll_sel
                ora     #D430_ACTIVE
scroll_sel
                sta     1,s                     ; 選択
                eora    4,s
                anda    #D430_ACTIVE
                sta     5,s                     ; 0 ならアクティブページと同じ
                ldd     2,s
                leax    AV_OFS0,y
                tst     ,s
                beq     scroll_keep
                leax    AV_OFS1,y
scroll_keep
                std     ,x
                leas    1,s
                lda     4,s                     ; 更新の印: アクティブページなら 1
                beq     scroll_active
                clr     4,s
                bra     scroll_send
scroll_active
                lda     #1
                sta     4,s
scroll_send
                leay    ,s
                lda     #5
                leax    scroll_code,pcr
                ldb     #scroll_code_end-scroll_code
                lbsr    av_subcall
                leas    9,s
                rts
scroll_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ---- サブ CPU で動くコード (相対 15。引数は直後: 選択、オフセット 2 B、戻す値、更新の印) ----
scroll_code
                ldx     #SUBIO
scroll_wait
                lda     SUBIO_D430,x
                bita    #D430_VSYNC
                beq     scroll_wait
                lda     scroll_code_end,pcr
                sta     SUBIO_D430,x
                ldd     scroll_code_end+1,pcr
                sta     SUBIO_OFSH,x
                stb     SUBIO_OFSL,x
                tst     scroll_code_end+4,pcr
                beq     scroll_skip
                ldy     #SUBWK_OFS
                std     ,y
scroll_skip
                lda     scroll_code_end+3,pcr
                sta     SUBIO_D430,x
                rts
scroll_code_end

                end
