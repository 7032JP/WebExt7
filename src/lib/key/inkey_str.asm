; INKEY$
;
; key_inkey (IRQ が置いた WK_KEYBUF を読んで消す) の結果を長さ 0 か 1 の一時文字列にする。
; PF キーの割り当て (LB_PFKEY) への展開は、core_irq がキーデータの bit8 (PF キー) を WK_KEYBUF へ
; 写さないため未対応。
; 入口: なし / 出口: X = 一時スロット。A, B, Y, CC 破壊。U 保存
; 持ち越し: キーコードをスタックに置き、str_tmp_push・str_alloc をまたぐ。

                include "ABI.inc"

                section key_inkey_str
                export  key_inkey_str
                import  key_inkey
                import  str_tmp_push
                import  str_alloc

key_inkey_str
                lbsr    key_inkey               ; B = コード (0 = なし)。X, Y 保存
                pshs    b
                lbsr    str_tmp_push            ; X = スロット (len 0)
                puls    b
                tstb
                beq     iks_done
                pshs    b
                ldb     #1
                lbsr    str_alloc               ; X 保存、Y = 本体
                puls    b
                stb     ,y
iks_done
                rts

                end
