; 整数除算 (符号付き 16 ビット、演算子 \)
;
; 商は 0 方向へ切り捨てる (-7\2 = -3、7\-2 = -3、-7\-2 = 3。7T-BASIC 3.1 と同じ)。
; 絶対値を int_udiv16 で割り、符号 (被除数と除数の排他的論理和) を商に付け直す。
; -32768\-1 は 16 ビットに収まらないので $8000 (= -32768) のまま返す (7T-BASIC 3.1 も -32768 を表示する)。
; 除数 0 は Division By Zero (ERR_DIV0) で err_raise へ飛び、戻らない。
; 入口: D = 被除数、X = 除数 / 出口: D = 商、X, CC 破壊。Y, U 保存
; 持ち越し: 結果の符号と絶対値はスタックに置き、int_udiv16 (D, X, CC 破壊) をまたぐ。

                include "ABI.inc"

                section int_sdiv16
                export  int_sdiv16
                import  int_udiv16
                import  err_raise

int_sdiv16
                cmpx    #0
                beq     sdiv_zero
                pshs    d,x                     ; 0,s = 被除数 (2B)、2,s = 除数 (2B)
                lda     ,s
                eora    2,s                     ; bit7 = 商の符号
                pshs    a                       ; 0,s = 符号、1,s = 被除数、3,s = 除数
                ldd     1,s
                bpl     sdiv_abs1
                coma
                comb
                addd    #1
                std     1,s                     ; |被除数|
sdiv_abs1
                ldd     3,s
                bpl     sdiv_abs2
                coma
                comb
                addd    #1
                std     3,s                     ; |除数|
sdiv_abs2
                ldd     1,s
                ldx     3,s
                lbsr    int_udiv16              ; D = |商|
                tst     ,s
                bpl     sdiv_done
                coma
                comb
                addd    #1                      ; 符号を付ける
sdiv_done
                leas    5,s
                rts
sdiv_zero
                lda     #ERR_DIV0
                lbra    err_raise               ; 戻らない

                end
