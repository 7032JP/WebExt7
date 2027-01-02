; ALU op, color, mask
;
;
; 値を WK_AV に置くだけで、描かない。論理演算回路を立てたままサブモニタへ戻すと VRAM の読み出しが壊れるので、
; ALINE が 1 本ごとに立てて落とす。
; op は 0 PSET、2 OR、3 AND、4 XOR、5 NOT、6 タイルペイント。color は 0〜7、mask は 0〜255。
; 入口: スタック 6,s = op、4,s = color、2,s = mask。外は Illegal Function Call。スタックは呼び手が戻す
; 出口: A, B, X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_alu
                export  av_alu
                import  err_raise

ALU_EST         equ     $80             ; 論理演算回路の有効 ($D410 ビット 7)

av_alu
                ldd     6,s
                cmpd    #6
                bhi     alu_err
                cmpb    #1
                beq     alu_err
                ldd     4,s
                cmpd    #7
                bhi     alu_err
                ldd     2,s
                cmpd    #255
                bhi     alu_err
                ldx     #WK_AV
                lda     7,s
                ora     #ALU_EST
                sta     AV_ALUCMD,x
                lda     5,s
                sta     AV_ALUCOL,x
                lda     3,s
                sta     AV_ALUMASK,x
                rts
alu_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
