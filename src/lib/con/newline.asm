; PRINT の改行
;
; 40 文字目を置いた直後 (WK_COL = 0 に折り返した状態) でも CR をそのまま送る。サブシステムの
; バッファアドレスは既に次の行の先頭にあるので、画面には空行が 1 行できる。
; 行の追跡: WK_ROW を 1 行進める。スクロール領域の最下行 (WK_GFX の GFX_CTOP + GFX_CLINES − 1)
; では進めない (領域が 1 行スクロールする)。画面の最終行 (WK_LINES − 1) を
; 超えない。CR の 1 バイト分で con_print_raw が折り返しを数えることがあるので、呼ぶ前の WK_ROW に
; 戻してから 1 行だけ進める。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL = 0、WK_ROW 更新
; 持ち越し: 呼ぶ前の WK_ROW をスタックに置き、con_print_raw をまたぐ。

                include "ABI.inc"

                section con_newline
                export  con_newline
                import  con_print_raw

con_newline
                ldb     <WK_ROW
                pshs    b
                leax    nl_data,pcr
                ldb     #1
                lbsr    con_print_raw
                clr     <WK_COL                 ; CR 分の加算を取り消し、行頭にする
                puls    b
                stb     <WK_ROW
                ldy     #WK_GFX
                lda     GFX_CTOP,y
                adda    GFX_CLINES,y
                deca                            ; 領域の最下行
                cmpa    <WK_ROW
                beq     nl_done
                incb
                cmpb    <WK_LINES
                bhs     nl_done
                stb     <WK_ROW
nl_done
                rts

nl_data
                fcb     ORD_CR

                end
