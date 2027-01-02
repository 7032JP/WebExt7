; INPUT の打ち直し `?Redo From Start`
;
; 打ち込んだ内容が変数の並びと合わないときに表示する。誤りではないので
; エラー処理は通らず、表示して改行したら戻る。呼び出し側 (コンパイラ) が同じ INPUT の先頭
; (プロンプトの表示) へ戻る。key_input_line が Enter で改行済みなので行頭から表示する。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL = 0
; 持ち越し: なし

                include "ABI.inc"

                section err_redo
                export  err_redo
                import  con_print_raw
                import  con_newline

err_redo
                leax    redo_msg,pcr
                ldb     #redo_len
                lbsr    con_print_raw
                lbra    con_newline

redo_msg        fcc     "?Redo From Start"
redo_len        equ     *-redo_msg

                end
