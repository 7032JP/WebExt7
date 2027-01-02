; COLOR=(パレット,カラー)
;
; パレット番号・カラーコードとも 0〜7 で、外は err_raise (5)。写しを WK_PALETTE に置く。
; パレット 0 は写しだけを書き、レジスタは書かない (画面の地は黒のまま)。
; 入口: D = パレット番号、X = カラーコード / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section gfx_palette
                export  gfx_palette
                import  err_raise

gfx_palette
                cmpd    #7
                bhi     pal_err
                cmpx    #7
                bhi     pal_err
                pshs    b                       ; 0,s = パレット番号
                tfr     x,d                     ; B = カラーコード
                puls    a                       ; A = パレット番号
                ldx     #WK_PALETTE
                stb     a,x
                tsta
                beq     pal_done                ; パレット 0 はレジスタを書かない
                ldx     #IO_PALETTE
                stb     a,x
pal_done
                rts
pal_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
