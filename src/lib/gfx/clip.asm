; グラフィック座標の範囲の処理 (下位)
;
; 横は符号なしで 640 以上 (負の値は符号なしで 32768 以上) を 639 にする。縦は符号なしで
; 200〜255 を 199 にし、256 以上 (負の値を含む) は err_raise (5)。
; 入口: D = 横、X = 縦 / 出口: D = 横 (0〜639)、X = 縦 (0〜199)。CC 破壊。Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section gfx_clip
                export  gfx_clip
                import  err_raise

gfx_clip
                cmpx    #255
                bhi     clip_err                ; 256 以上と負 → 5
                cmpx    #199
                bls     clip_x
                ldx     #199                    ; 200〜255 → 199
clip_x
                cmpd    #639
                bls     clip_done
                ldd     #639                    ; 640 以上と負 → 639
clip_done
                rts
clip_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
