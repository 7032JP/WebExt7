; LINE INPUT
;
; key_input_line で 1 行を読み (行末の空白は key_input_line が切り落とす。TAB は 8 桁刻みの空白)、
; 行全体をそのまま (引用符も区切りも特別扱いせずに) 変数 X へ入れる。プロンプトはコンパイラが先に出す
; (`?` は付けない)。変数を先に空にしてから確保するので、古い本体はコンパクションで回収できる。
; 入口: X = 変数のディスクリプタ / 出口: X 保存、A, B, Y, CC 破壊。U 保存。WK_COL = 0
; 持ち越し: X (変数) をスタックに置き、key_input_line (X, Y 破壊) をまたぐ。長さ B は key_input_line の
;   出口から str_alloc の入口まで (clr だけを挟む) 持ち越す。

                include "ABI.inc"

                section str_line_input
                export  str_line_input
                import  key_input_line
                import  str_alloc

str_line_input
                pshs    x
                lbsr    key_input_line          ; B = 長さ
                ldx     ,s
                clr     ,x
                clr     1,x
                clr     2,x
                lbsr    str_alloc               ; X = 変数、Y = 本体
                ldb     ,x
                beq     sli_done
                ldx     #WK_INBUF
sli_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     sli_copy
sli_done
                puls    x,pc

                end
