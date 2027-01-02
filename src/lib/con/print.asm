; PRINT (文字列)
;
; 文字列引数はディスクリプタ [len:1][ptr:2] へのポインタを X で受ける。
; 改行は行わない (`;` 付きの PRINT 相当)。改行は con_newline。
; 行末の折返し: 項目が行末までに収まらないときは項目ごと次の行の
; 先頭から表示する (WK_COL + 長さ > WK_WIDTH なら先に改行)。1 行の桁数を超える長い項目だけは
; その場から折り返す (改行しない)。
; 入口: X = ディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: X (ディスクリプタ) を con_newline をまたいで持ち越す (con_newline は X を壊すので
;   スタックへ退避する)。

                include "ABI.inc"

                section con_print
                export  con_print
                import  con_print_raw
                import  con_newline

con_print
                ldb     ,x                      ; len
                cmpb    <WK_WIDTH
                bhi     cp_put                  ; 1 行より長い項目はその場から折り返す
                addb    <WK_COL
                bcs     cp_nl                   ; (念のため。和が 8 ビットを超えたら改行する)
                cmpb    <WK_WIDTH
                bls     cp_put                  ; 行末までに収まる
cp_nl
                pshs    x
                lbsr    con_newline             ; 収まらない → 項目ごと次の行へ
                puls    x
cp_put
                ldb     ,x                      ; len
                ldx     1,x                     ; ptr
                lbra    con_print_raw

                end
