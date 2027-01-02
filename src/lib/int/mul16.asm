; 整数乗算 (16 ビット × 16 ビット → 下位 16 ビット)
;
; 2 の補数なので符号付き・符号なしとも下位 16 ビットは同じ。
; 桁あふれ検出 (Overflow エラー) はここでは行わない (検出付きは int_smul16)。
; 入口: D = 被乗数、X = 乗数 / 出口: D = 積 (下位 16 ビット)、CC 破壊。X, Y, U 保存

                section int_mul16
                export  int_mul16

int_mul16
                pshs    d,x                     ; 0,s=ah 1,s=al 2,s=bh 3,s=bl
                lda     1,s
                ldb     3,s
                mul                             ; al*bl
                pshs    d                       ; 0,s=hi 1,s=lo (元の引数は +2)
                lda     2,s                     ; ah
                ldb     5,s                     ; bl
                mul
                addb    ,s                      ; (ah*bl) の下位を上位バイトへ
                stb     ,s
                lda     3,s                     ; al
                ldb     4,s                     ; bh
                mul
                addb    ,s
                stb     ,s
                puls    d
                leas    2,s                     ; D の退避分を捨てる
                puls    x,pc

                end
