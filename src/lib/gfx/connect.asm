; CONNECT (折れ線)
;
; 色は COLOR の前景色、機能は PSET。各点を gfx_clip で範囲を処理する。31 点目以降は 30 点目の
; 位置に順に上書きするので、送るのは最初の 29 点と最後の点になる。最後の点を直前の点にする。
; 入口: X = 点の並び (各点 [横:2][縦:2]、書いた順)、B = 点の数 (2〜255)
; 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 読む位置は Y に持ったまま、残りの数と点の番号と送る並びはスタックに置いて、gfx_clip (Y 保存) をまたぐ。

                include "ABI.inc"

                section gfx_connect
                export  gfx_connect
                import  gfx_clip
                import  gfx_xfer

; スタックの配置 (leas -128,s の後)
CN_LIST         equ     0               ; 125 B 送る並び (相対 1 から。0 継続、1 コマンド、2 CL、3 F、4 N、5〜 点)
CN_IDX          equ     125             ; 1 B 次に置く点の番号 (0〜29)
CN_LEFT         equ     126             ; 1 B 残りの点の数
CN_SIZE         equ     128

gfx_connect
                tfr     x,y
                leas    -CN_SIZE,s
                stb     CN_LEFT,s
                cmpb    #30
                bls     cn_n
                ldb     #30
cn_n
                stb     4,s                     ; N = 点の数 (30 で頭打ち)
                clr     CN_IDX,s
cn_loop
                ldd     ,y++
                ldx     ,y++
                lbsr    gfx_clip                ; D = 横、X = 縦 (Y 保存)
                pshs    d,x
                ldb     CN_IDX+4,s
                lda     #4
                mul
                addd    #5
                leax    4,s
                leax    d,x                     ; 点の置き場
                puls    d
                std     ,x
                puls    d
                std     2,x
                ldb     CN_IDX,s
                cmpb    #29
                bhs     cn_keep                 ; 30 点目からは進めない (31 点目以降は同じ位置に上書き)
                incb
                stb     CN_IDX,s
cn_keep
                dec     CN_LEFT,s
                bne     cn_loop
                ldy     #WK_GFX
                ldd     2,x                     ; 最後の点 (X = 最後に置いた場所)
                std     GFX_LASTY,y
                ldd     ,x
                std     GFX_LASTX,y
                clr     0,s
                lda     #SCMD_CHAIN
                sta     1,s                     ; CHAIN
                lda     GFX_FG,y
                sta     2,s                     ; CL
                clr     3,s                     ; F = PSET
                ldb     4,s
                lda     #4
                mul
                addb    #5                      ; 送るバイト数 = 5 + 4N (125 以下)
                leax    ,s
                clra
                lbsr    gfx_xfer
                leas    CN_SIZE,s
                rts

                end
