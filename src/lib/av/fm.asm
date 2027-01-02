; FM ch, block, fnum, key
;
;
; 上位 (R164 + ch) を先に、下位 (R160 + ch) を後に書き、R40 でキーを操作する。音色は FMREG で書く。
; 入口: スタック 8,s = ch (0〜2)、6,s = block (0〜7)、4,s = fnum (0〜2047)、2,s = key (0、1)。
;       外は Illegal Function Call。スタックは呼び手が戻す
; 出口: A, B, CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_fm
                export  av_fm
                import  av_opn_wr
                import  err_raise

OPN_R_FNUM_LO   equ     $A0
OPN_R_FNUM_HI   equ     $A4
OPN_R_KEY       equ     $28
KEY_ALL_SLOTS   equ     $F0

av_fm
                ldd     8,s
                cmpd    #2
                bhi     fm_err
                ldd     6,s
                cmpd    #7
                bhi     fm_err
                ldd     4,s
                cmpd    #2047
                bhi     fm_err
                ldd     2,s
                cmpd    #1
                bhi     fm_err
; 上位: ブロック × 8 + fnum の上位 3 ビット
                ldb     7,s
                aslb
                aslb
                aslb
                orb     4,s
                lda     9,s
                adda    #OPN_R_FNUM_HI
                lbsr    av_opn_wr
                ldb     5,s
                lda     9,s
                adda    #OPN_R_FNUM_LO
                lbsr    av_opn_wr
; キー
                ldb     9,s
                tst     3,s
                beq     fm_key
                orb     #KEY_ALL_SLOTS
fm_key
                lda     #OPN_R_KEY
                lbra    av_opn_wr
fm_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
