; SCREEN 書き込み面,表示面
;
; マスクのビット 0 / 1 / 2 は青 / 赤 / 緑の面 (例: SCREEN 1,7 で描いた色 7 は青の面
; だけに載る)。写しを WK_GFX の GFX_WMASK / GFX_DMASK に置き、$FD37 に反転して書く。
; 入口: D = 書き込み面 (−1 省略)、X = 表示面 (−1 省略) / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section gfx_screen
                export  gfx_screen
                import  err_raise

gfx_screen
                ldy     #WK_GFX
                cmpd    #-1
                bne     scr_w
                ldb     GFX_WMASK,y
                clra
scr_w
                cmpd    #7
                bhi     scr_err
                pshs    b                       ; 0,s = 書き込み面
                tfr     x,d
                cmpd    #-1
                bne     scr_d
                ldb     GFX_DMASK,y
                clra
scr_d
                cmpd    #7
                bhi     scr_err
                stb     GFX_DMASK,y
                puls    a
                sta     GFX_WMASK,y
                lslb
                lslb
                lslb
                lslb
                pshs    b
                ora     ,s+                     ; 上位 = 表示面、下位 = 書き込み面
                coma
                anda    #$77                    ; 1 = 切り離す / 表示しない
                sta     IO_MULTIPAGE
                rts
scr_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
