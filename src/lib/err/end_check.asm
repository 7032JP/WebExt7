; プログラム末尾への到達
;
; ON ERROR GOTO を使うプログラムの末尾で、コンパイラが core_end の代わりに呼ぶ。
; エラー 19 (NO Resume) の説明は「エラー処理へ入ったまま RESUME に達せずプログラム末尾へ到達した」だが、7T-BASIC 3.1 は、エラー処理の中でプログラム末尾へ達しても何も表示せずに止まる。
; それに合わせて、処理中かどうかによらず表示せずに core_end へ移る。明示の END はこれを呼ばない。
; 入口: なし / 出口: 戻らない
; 持ち越し: なし

                include "ABI.inc"

                section err_end_check
                export  err_end_check
                import  core_end

err_end_check
                lbra    core_end

                end
