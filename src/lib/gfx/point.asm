; POINT(X,Y)
;
; 点灯の定義は次のとおり (7T-BASIC 3.1 と同じ):
; 「そのドットの色 (パレットを通す前の色番号) が COLOR の背景色と違う」。前景色・パレット・
; SCREEN の面の指定には依らない。そこで背景色以外の 7 色を指定して 1 ドットの枠を読む。
; 座標は gfx_clip で範囲を処理する (横は 639 へ、縦は 199 へか 5)。
; 入口: D = 横、X = 縦 / 出口: D = −1 (点灯) / 0 (消灯)。A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 送る並びと戻り値の受け皿をスタックに組み、gfx_xfer をまたいで持つ。

                include "ABI.inc"

                section gfx_point
                export  gfx_point
                import  gfx_clip
                import  gfx_xfer

; スタックの配置 (leas -24,s の後)
PO_LIST         equ     0               ; 18 B 送る並び (0 継続、1 コマンド、2〜9 枠、10 N、11〜17 色)
PO_RET          equ     18              ; 5 B 戻り値 (相対 0〜4)
PO_SIZE         equ     24

gfx_point
                lbsr    gfx_clip
                leas    -PO_SIZE,s
                std     2,s                     ; X1
                std     6,s                     ; X2
                stx     4,s                     ; Y1
                stx     8,s                     ; Y2
                clr     0,s
                lda     #SCMD_GETBLK1
                sta     1,s                     ; GET BLOCK 1
                lda     #7
                sta     10,s                    ; 背景色以外の 7 色
                ldx     #WK_GFX
                ldb     GFX_BG,x
                leax    11,s
                clra
po_color
                pshs    b
                cmpa    ,s+
                beq     po_skip                 ; 背景色は除く
                sta     ,x+
po_skip
                inca
                cmpa    #8
                bne     po_color
                leax    ,s
                leay    PO_RET,s
                ldb     #18
                lda     #5
                lbsr    gfx_xfer
                ldb     PO_RET+4,s              ; パターンの第 1 バイト
                leas    PO_SIZE,s
                clra
                lslb                            ; MSB → C
                bcc     po_off
                ldd     #-1
                rts
po_off
                clrb
                rts

                end
