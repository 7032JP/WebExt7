; PRINT USING の終わり
;
; 最後の値の後ろの、次の欄 (または書式の末尾) までの文字をそのまま出す (書式の先頭へは戻らない。
; `"<#> ";1;2;3` → `<1> <2> <3> `、`"<#>[#]";1` → `<1>[`)。
; その後 WK_USINGFMT を空にして書式のブロックを手放し (次のコンパクションで回収)、B = 0 なら改行する。
; 入口: B = 0 で改行、1 で改行しない (行末の `;`) / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: B をスタックに置き、con_using_scan (A, B, X, Y 破壊) をまたぐ。

                include "ABI.inc"

                section con_using_end
                export  con_using_end
                import  con_using_scan
                import  con_newline

con_using_end
                pshs    b
                ldb     #1
                lbsr    con_using_scan          ; 次の欄か末尾まで出す
                ldx     #WK_USINGFMT
                clr     ,x
                clr     1,x
                clr     2,x
                puls    b
                tstb
                bne     uen_r
                lbra    con_newline
uen_r
                rts

                end
