; READ (文字列変数へ 1 値)
;
; DATA ストリームを WK_DATAPTR から読み、
; 行番号タグは WK_DATALINE に写して読み飛ばし、値タグに達したら X のディスクリプタに
; [len][ptr] を設定する。本体は定数領域をそのまま指す (複製しない。ヒープ外なのでコンパクションは触らない)。
; WK_DATAPTR は値の次へ進める。
; 終わり ($00) に達したら Out Of Data (4) を err_raise へ (WK_DATAPTR は進めない。次の READ も同じ誤り)。
; 入口: X = 変数のディスクリプタ / 出口: X 保存 (ディスクリプタに値を設定済み)。A, B, Y, CC 破壊。U 保存。
;       尽きたときは戻らない
; 持ち越し: X (ディスクリプタ) をスタックに置く。err_raise へは戻らない分岐で渡す

                include "ABI.inc"

                section data_read_str
                export  data_read_str
                import  err_raise

data_read_str
                pshs    x
                ldx     <WK_DATAPTR
rs_next
                lda     ,x+
                cmpa    #DATA_TAG_ITEM
                beq     rs_item
                cmpa    #DATA_TAG_LINE
                bne     rs_out                  ; $00 (終わり) → Out Of Data
                ldd     ,x++
                std     <WK_DATALINE            ; この行の DATA を読んでいる
                bra     rs_next
rs_item
                ldb     ,x+                     ; B = 長さ、X = 本体
                puls    y                       ; Y = ディスクリプタ
                stb     ,y
                stx     1,y
                abx                             ; 次の値 (または次のタグ) へ
                stx     <WK_DATAPTR
                tfr     y,x
                rts
rs_out
                lda     #ERR_DATA
                lbra    err_raise

                end
