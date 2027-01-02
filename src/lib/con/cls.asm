; CLS
;
; 地の色は COLOR の背景色、以後の文字の色は COLOR の前景色 (WK_GFX の GFX_BG / GFX_FG。
; COLOR 6,2:CLS で画面の地が色 2、続く PRINT の文字は色 6)。ERASE 2 は文字の色も決めるので、ERASE と
; 違って SF オーダを別に送らずに済む (PUT を送らないので、7T-BASIC 3.1 と同じく CLS の直後はカーソルを描かない)。
; 消した後のバッファアドレスはスクロール領域の左上なので WK_ROW = GFX_CTOP にする
; (CONSOLE 10,5 の後の CLS で CSRLIN は 10)。WK_COL は変えない (LOCATE 3,2:PRINT "AB";
; の後の CLS:PRINT CSRLIN;POS(0) は「 10  9」。POS は CLS で戻らない)。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。WK_ROW
; 持ち越し: 送る並びをスタックに組み、con_subcmd をまたいで持つ。

                include "ABI.inc"

                section con_cls
                export  con_cls
                import  con_subcmd


con_cls
                ldx     #WK_GFX
                lda     GFX_CTOP,x
                sta     <WK_ROW
                leas    -3,s
                clr     ,s                      ; W 全画面
                lda     GFX_BG,x
                sta     1,s                     ; BC 背景色
                lda     GFX_FG,x
                sta     2,s                     ; FC 文字色
                leax    ,s
                ldb     #3
                lda     #SCMD_ERASE2
                lbsr    con_subcmd
                leas    3,s
                rts

                end
