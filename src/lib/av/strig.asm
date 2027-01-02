; STRIG(n,t)
;
; 入口: D = 番号 (1、2)、X = トリガ (1、2。外は Illegal Function Call) / 出口: D = 1 か 0。X, CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_strig
                export  av_strig
                import  av_joy
                import  err_raise

JOY_TRIG_1      equ     $10
JOY_TRIG_2      equ     $20

av_strig
                leax    -1,x
                cmpx    #1
                bhi     strig_err
                pshs    x
                lbsr    av_joy
                puls    x
                lda     #JOY_TRIG_1
                cmpx    #0
                beq     strig_bit
                lda     #JOY_TRIG_2
strig_bit
                pshs    a
                andb    ,s+
                bne     strig_off               ; 負論理: 0 で押されている
                ldd     #1
                rts
strig_off
                clra
                clrb
                rts
strig_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
