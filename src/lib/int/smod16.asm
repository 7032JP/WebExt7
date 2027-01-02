; 整数剰余 (符号付き 16 ビット、演算子 MOD)
;
; 余りの符号は被除数に従う (-7 MOD 2 = -1、7 MOD -2 = 1、-7 MOD -2 = -1。
; 7T-BASIC 3.1 と同じ)。絶対値を int_udiv16 で割り、余りに被除数の符号を付け直す。
; 除数 0 は Division By Zero (ERR_DIV0) で err_raise へ飛び、戻らない。
; 入口: D = 被除数、X = 除数 / 出口: D = 余り、X, CC 破壊。Y, U 保存
; 持ち越し: 被除数の符号と絶対値はスタックに置き、int_udiv16 (D, X, CC 破壊) をまたぐ。

                include "ABI.inc"

                section int_smod16
                export  int_smod16
                import  int_udiv16
                import  err_raise

int_smod16
                cmpx    #0
                beq     smod_zero
                pshs    d,x                     ; 0,s = 被除数 (2B)、2,s = 除数 (2B)
                lda     ,s                      ; bit7 = 被除数の符号 = 余りの符号
                pshs    a                       ; 0,s = 符号、1,s = 被除数、3,s = 除数
                ldd     1,s
                bpl     smod_abs1
                coma
                comb
                addd    #1
                std     1,s                     ; |被除数|
smod_abs1
                ldd     3,s
                bpl     smod_abs2
                coma
                comb
                addd    #1
                std     3,s                     ; |除数|
smod_abs2
                ldd     1,s
                ldx     3,s
                lbsr    int_udiv16              ; X = |余り|
                tfr     x,d
                tst     ,s
                bpl     smod_done
                coma
                comb
                addd    #1                      ; 被除数の符号を付ける
smod_done
                leas    5,s
                rts
smod_zero
                lda     #ERR_DIV0
                lbra    err_raise               ; 戻らない

                end
