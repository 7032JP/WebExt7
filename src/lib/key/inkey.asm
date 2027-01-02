; INKEY$
;
; 方式: IRQ 駆動 (core_irq が $FD01 を読んで WK_KEYBUF に置く)。
; キーバッファは IRQ で扱う。サブシステムの INKEY コマンド ($29)
; で取る方式もあるが、1 回の取得ごとに HALT/解除の手順が要る。
;   なお $FD02 bit0 でキー IRQ をメインへ向けるとサブ側にはキーが届かなくなる
;   ので、サブの INKEY とは併用しない。
; 返す値はキーデータの下位 8 ビット (PF キーの bit8 は捨てる)。
; 1 回読むとバッファを空にする。
; 入口: なし / 出口: D = キーコード (0 = なし)、Z = 1 のとき入力なし (CC 破壊)。X, Y, U 保存

                include "ABI.inc"

                section key_inkey
                export  key_inkey

key_inkey
                pshs    cc
                orcc    #$10                    ; 読み出しと消去を IRQ から守る
                ldb     <WK_KEYBUF
                clr     <WK_KEYBUF
                puls    cc
                clra
                tstb
                rts

                end
