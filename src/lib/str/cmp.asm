; 文字列の比較
;
; 先頭から符号なしバイトで比べ、最初に違うバイトで大小を決める。短い方が長い方の先頭部分と
; 一致するときは短い方が小さい (長さの比較)。
; 入口: X, Y = ディスクリプタ / 出口: D = -1 (X$ < Y$)、0 (等しい)、1 (X$ > Y$)。A, B, X, Y, CC 破壊。U 保存
;       呼び出し側は cmpd #0 の後に符号付き分岐で真偽を作る
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section str_cmp
                export  str_cmp

str_cmp
                lda     ,x
                ldb     ,y
                pshs    a,b                     ; 0,s = X$ の長さ、1,s = Y$ の長さ
                ldx     1,x
                ldy     1,y
                cmpa    1,s
                bls     cm_n
                tfr     b,a                     ; A = 短い方の長さ
cm_n
                tsta
                beq     cm_len
cm_loop
                ldb     ,x+
                cmpb    ,y+
                bne     cm_diff
                deca
                bne     cm_loop
cm_len
                lda     ,s
                cmpa    1,s                     ; 長さで決める
                beq     cm_eq
cm_diff
                blo     cm_lt                   ; 直前の比較の C で大小 (符号なし)
                leas    2,s
                ldd     #1
                rts
cm_lt
                leas    2,s
                ldd     #-1
                rts
cm_eq
                leas    2,s
                clra
                clrb
                rts

                end
