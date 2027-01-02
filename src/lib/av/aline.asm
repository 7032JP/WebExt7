; ALINE x0, y0, x1, y1 [, style]
;
;
; サブ CPU のコードが 1 本を描き、論理演算回路を止めて戻る。設定は ALU の値 (WK_AV)。
; 入口: スタック 10,s = x0、8,s = y0、6,s = x1、4,s = y1、2,s = style (省略は −1 = $FFFF)。スタックは呼び手が戻す
;       x は 640 モード 0〜639、320 モード 0〜319、y は 0〜199。外は Illegal Function Call
; 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_aline
                export  av_aline
                import  av_subcall
                import  err_raise

ALINE_ARGS      equ     13              ; 引数: コマンド、色、マスク、スタイル 2、始点 4、終点 4
LINE_BANK_OFF   equ     $08             ; $D41B に書く値 (ビット 3)

av_aline
                ldx     #WK_AV
                ldy     #639
                lda     AV_SUBMON,x
                cmpa    #AV_MON_B
                bne     aline_xmax
                ldy     #319
aline_xmax
                cmpy    10,s
                blo     aline_err
                cmpy    6,s
                blo     aline_err
                ldd     8,s
                cmpd    #199
                bhi     aline_err
                ldd     4,s
                cmpd    #199
                bhi     aline_err
                leas    -ALINE_ARGS,s           ; 以後スタックの引数は ALINE_ARGS だけずれる
                lda     AV_ALUCMD,x
                sta     ,s
                lda     AV_ALUCOL,x
                sta     1,s
                lda     AV_ALUMASK,x
                sta     2,s
                ldd     ALINE_ARGS+2,s
                std     3,s
                ldd     ALINE_ARGS+10,s
                std     5,s
                ldd     ALINE_ARGS+8,s
                std     7,s
                ldd     ALINE_ARGS+6,s
                std     9,s
                ldd     ALINE_ARGS+4,s
                std     11,s
                leay    ,s
                lda     #ALINE_ARGS
                leax    aline_code,pcr
                ldb     #aline_code_end-aline_code
                lbsr    av_subcall
                leas    ALINE_ARGS,s
                rts
aline_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ---- サブ CPU で動くコード (相対 15。引数は直後) ----
aline_code
                ldx     #SUBIO+SUBIO_ALU
                lda     aline_code_end,pcr
                sta     ,x
                lda     aline_code_end+1,pcr
                sta     1,x
                lda     aline_code_end+2,pcr
                sta     2,x
                lda     #LINE_BANK_OFF
                sta     SUBIO_ALUBANK-SUBIO_ALU,x
                leax    SUBIO_LINE-SUBIO_ALU,x
                clra
                clrb
                std     ,x
                ldd     aline_code_end+3,pcr
                std     2,x
                ldd     aline_code_end+5,pcr
                std     4,x
                ldd     aline_code_end+7,pcr
                std     6,x
                ldd     aline_code_end+9,pcr
                std     8,x
                ldd     aline_code_end+11,pcr
                std     10,x
aline_wait
                lda     SUBIO_D430-SUBIO_LINE,x
                bita    #D430_LINE_READY
                beq     aline_wait
                leax    SUBIO_ALU-SUBIO_LINE,x
                clr     ,x
                rts
aline_code_end

                end
