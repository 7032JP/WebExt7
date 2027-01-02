; END
;
; コンパイル済みバイナリには直接モードが無いので、END は停止ループになる。
; 停止手段はリセットだけ。割り込みは許可したままにする:
; キーバッファが更新されるだけでなく、PLAY のバックグラウンド演奏 (タイマー IRQ の
; WK_HOOK_SND) が END の後も続く。
; ここで ORCC / SYNC / CWAI を使わないこと。
; 入口: なし / 出口: 戻らない

                section core_end
                export  core_end

core_end
                bra     core_end

                end
