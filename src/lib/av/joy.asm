; ジョイスティックの読み取り (下位)
;
;
; R15 に $2F (1 番) か $5F (2 番) を書き、R14 をジョイスティックリードコマンド ($09) で読む。
; R15 を書いてから R14 を読むまでの待ちは入れない。
; 入口: D = 番号 (1、2。外は Illegal Function Call) / 出口: B = R14 (負論理。ビット 0〜3 前後左右、4・5 トリガ)。
;       A, CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_joy
                export  av_joy
                import  av_opn_wr
                import  err_raise

OPN_R_JOYDIR    equ     15
OPN_R_JOYDATA   equ     14
OPN_CMD_LATCH   equ     $03
OPN_CMD_JOY     equ     $09
JOY_SEL_1       equ     $2F
JOY_SEL_2       equ     $5F

av_joy
                subd    #1
                cmpd    #1
                bhi     joy_err
                tstb
                bne     joy_two
                ldb     #JOY_SEL_1
                bra     joy_sel
joy_two
                ldb     #JOY_SEL_2
joy_sel
                lda     #OPN_R_JOYDIR
                lbsr    av_opn_wr
                pshs    cc
                orcc    #$10
                lda     #OPN_R_JOYDATA
                sta     IO_OPN_DATA
                lda     #OPN_CMD_LATCH
                sta     IO_OPN_CMD
                clr     IO_OPN_CMD
                lda     #OPN_CMD_JOY
                sta     IO_OPN_CMD
                ldb     IO_OPN_DATA
                clr     IO_OPN_CMD
                puls    cc,pc
joy_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
