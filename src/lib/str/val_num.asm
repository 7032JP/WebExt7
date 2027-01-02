; VAL (実数)
;
; 文字列の先頭から num_parse で数を 1 つ読む (桁の前と間の空白は num_parse が読み飛ばす。後ろの文字は無視)。読めなければ 0。
; 結果の型は num_parse と同じ (8 桁以上・`D` 指数・`#` は倍精度。`VAL("3.14159265")` は
; ` 3.14159265`、`VAL("12345678!")` は単精度)。桁あふれ (`VAL("1E99")`、`VAL("&HFFFFF")`) は Overflow (6)。
; 入口: X = ディスクリプタ
; 出口: FAC、A = 型 (0 単精度 / 1 倍精度)。B, X, Y, CC 破壊。U 保存
; 持ち越し: なし (本体の位置と長さを num_parse に渡すだけ。num_parse は確保をしないので本体は動かない)

                include "ABI.inc"

                section str_val_num
                export  str_val_num
                import  num_parse
                import  err_raise

str_val_num
                ldb     ,x
                ldx     1,x
                lbsr    num_parse               ; C = 1 なら桁あふれ
                bcs     vn_ovf
                rts
vn_ovf
                lda     #ERR_OVERFLOW
                lbra    err_raise

                end
