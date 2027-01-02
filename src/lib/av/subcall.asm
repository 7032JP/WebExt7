; サブ CPU に小さなコードを実行させる (下位)
;
;
; 共有 RAM の相対 1 から、頭 14 バイト (継続フラグ、TEST、パスワード欄、JMSR $D38F、END) に続けて、
; サブ側のコードと引数を送る。サブ側のコードは相対 15 (サブ側 $D38F) で動き、RTS で戻る。
; サブ側のコードは PC 相対の分岐だけを使い、引数は自分の直後を PC 相対で読む。
; 入口: X = サブ側のコード、B = コードのバイト数、Y = 引数、A = 引数のバイト数 (0 なら Y は不問)。
;       コードと引数を合わせて 112 バイトまで
; 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section av_subcall
                export  av_subcall
                import  gfx_xfer

SUBCALL_HEAD    equ     14              ; 頭のバイト数 (相対 1〜14)
SUBCALL_MAX     equ     SUBCALL_HEAD+112

av_subcall
                leas    -SUBCALL_MAX,s  ; 送る並びを組み立てる枠
                pshs    a,b,x,y         ; 0,s = 引数の数、1,s = コードの数、2,s = コード、4,s = 引数
                leax    subcall_head,pcr
                leay    6,s             ; Y = 枠の先頭
                ldb     #SUBCALL_HEAD
sc_head
                lda     ,x+
                sta     ,y+
                decb
                bne     sc_head
                ldx     2,s
                ldb     1,s
sc_code
                lda     ,x+
                sta     ,y+
                decb
                bne     sc_code
                ldb     ,s
                beq     sc_send
                ldx     4,s
sc_args
                lda     ,x+
                sta     ,y+
                decb
                bne     sc_args
sc_send
                lda     ,s
                adda    1,s
                adda    #SUBCALL_HEAD
                tfr     a,b             ; B = 送るバイト数
                clra                    ; 戻り値なし
                leax    6,s
                lbsr    gfx_xfer
                leas    SUBCALL_MAX+6,s
                rts

subcall_head
                fcb     0               ; 相対 1: 継続フラグ
                fcb     $3F             ; 相対 2: TEST
                fcb     0,0,0,0,0,0,0,0 ; 相対 3〜10: パスワード欄 (FM-7 以後は不要)
                fcb     $93             ; 相対 11: JMSR
                fdb     $D38F           ; 相対 12〜13: 相対 15 のサブ側アドレス
                fcb     $90             ; 相対 14: END

                end
