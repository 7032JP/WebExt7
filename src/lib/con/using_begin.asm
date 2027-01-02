; PRINT USING の開始
;
; 書式を WK_USINGFMT へ代入し (str_assign。書式が一時スロットなら所有権を移し、変数なら本体を複製、
; 定数なら共有する。WK_USINGFMT はブロックの back になり得るので、項目の式の評価中にコンパクションが
; 起きても書式の本体の位置が追われる)、WK_USING を先頭 (0) にする。
; 書式を先に走査し、`#` (間の `,` は数えずに続きとみなす) が 25 個以上並ぶ所があれば Illegal Function
; Call (5)。空の書式も 5。
; 入口: X = 書式のディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし (str_assign の後は WK_USINGFMT から読み直す)

                include "ABI.inc"

                section con_using_begin
                export  con_using_begin
                import  str_assign
                import  err_raise

con_using_begin
                ldb     ,x
                beq     ub_err                  ; 空の書式
                tfr     x,y
                ldx     #WK_USINGFMT
                lbsr    str_assign              ; WK_USINGFMT = 書式
                clra
                clrb
                std     <WK_USING
                ldx     #WK_USINGFMT
                ldb     ,x                      ; B = 長さ
                ldx     1,x
                clra                            ; A = 続いている `#` の数
ub_loop
                tstb
                beq     ub_ok
                pshs    a
                lda     ,x+
                cmpa    #'#'
                beq     ub_hash
                cmpa    #','
                beq     ub_keep
                puls    a
                clra                            ; 別の文字で途切れる
                bra     ub_next
ub_keep
                puls    a
                bra     ub_next
ub_hash
                puls    a
                inca
                cmpa    #25
                bhs     ub_err
ub_next
                decb
                bra     ub_loop
ub_ok
                rts
ub_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
