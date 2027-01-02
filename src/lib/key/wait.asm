; キー入力待ち (INPUT$(1) 相当)
;
; key_inkey が 0 以外を返すまで待つ。待ちの間は何もしない (割り込みで WK_KEYBUF が更新される)。
; 入口: なし / 出口: D = キーコード (1〜255)、CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section key_wait
                export  key_wait
                import  key_inkey

key_wait
                lbsr    key_inkey
                beq     key_wait
                rts

                end
