; 整数比較 (符号付き 16 ビット)
;
; CC の N/Z/V/C を D - X の結果で返す (CMPD と同じ)。呼び出し側は BEQ/BLT/BGT 等で分岐する
; (符号付きは BLT/BGE/BGT/BLE、符号なしは BLO/BHS/BHI/BLS)。
; 入口: D, X / 出口: CC のみ変化。D, X, Y, U 保存

                section int_cmp16
                export  int_cmp16

int_cmp16
                pshs    x
                cmpd    ,s++
                rts

                end
