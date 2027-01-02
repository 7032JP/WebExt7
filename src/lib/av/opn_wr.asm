; OPN のレジスタへの書き込み (下位)
;
;
; ステータス (コマンド $04) のビット 7 が落ちるのを待ち、アドレスラッチ ($03)、データ ($02) の順に書く。
; 各コマンドの後に $00 を書く。snd_irq が同じチップの PSG 側を $FD0D/$FD0E で書くので、ラッチの途中に
; 割り込まれないよう IRQ を止める。BUSY 待ちは上限付き (con_sub_halt と同じ方針)。
; 入口: A = レジスタ番号、B = データ / 出口: CC のほかは保存 (A, B, X, Y, U)
; 持ち越し: なし

                include "ABI.inc"

                section av_opn_wr
                export  av_opn_wr

OPN_BUSY_LIMIT  equ     2000            ; BUSY 待ちの上限 (ループ回数)
OPN_CMD_STATUS  equ     $04             ; ステータス読み出し
OPN_CMD_LATCH   equ     $03             ; アドレスラッチ
OPN_CMD_WRITE   equ     $02             ; データ書き込み

av_opn_wr
                pshs    cc,a,x          ; 1,s = レジスタ番号
                orcc    #$10
                ldx     #OPN_BUSY_LIMIT
wr_busy
                lda     #OPN_CMD_STATUS
                sta     IO_OPN_CMD
                lda     IO_OPN_DATA
                clr     IO_OPN_CMD
                tsta
                bpl     wr_ready
                leax    -1,x
                bne     wr_busy
wr_ready
                lda     1,s
                sta     IO_OPN_DATA
                lda     #OPN_CMD_LATCH
                sta     IO_OPN_CMD
                clr     IO_OPN_CMD
                stb     IO_OPN_DATA
                lda     #OPN_CMD_WRITE
                sta     IO_OPN_CMD
                clr     IO_OPN_CMD
                puls    cc,a,x,pc

                end
