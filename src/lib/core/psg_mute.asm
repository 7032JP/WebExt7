; PSG 全レジスタ初期化・消音
;
;
; R0〜R13 を 0 にし、R7 (ミキサ) だけ $3F (トーン A/B/C とノイズ A/B/C をすべて禁止) にする。
; R8〜R10 (音量) = 0 で無音。AV の OPN は #target fm77av の初期化 で扱う。
; 入口: なし / 出口: A, B, CC 破壊。X, Y, U 保存

                include "ABI.inc"

                section core_psg_mute
                export  core_psg_mute

core_psg_mute
                clra                            ; A = レジスタ番号 0
psg_loop
                sta     IO_PSG_DATA             ; レジスタ番号をデータレジスタへ
                ldb     #$03
                stb     IO_PSG_CMD              ; レジスタ指定
                clr     IO_PSG_CMD              ; 終了
                clrb
                cmpa    #7
                bne     psg_value
                ldb     #$3F                    ; R7: 全チャネル禁止
psg_value
                stb     IO_PSG_DATA
                ldb     #$02
                stb     IO_PSG_CMD              ; 書込み
                clr     IO_PSG_CMD              ; 終了
                inca
                cmpa    #14
                bne     psg_loop
                rts

                end
