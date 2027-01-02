; KEY LIST
;
; 割り当てはサブシステムから読む (起動時の既定の割り当ても出る)。一覧の前に改行を 1 つ出す。
; 割り当て文字列の制御コードは文字として出す (CR はそのコードの文字になる) ので、その間だけオーダ動作を止める。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL、WK_ROW
; 持ち越し: キーの番号と 1 行の組立をスタックに置き、gfx_xfer・con_subcmd・con_print_raw・con_newline をまたぐ。

                include "ABI.inc"

                section con_keylist
                export  con_keylist
                import  con_print_raw
                import  con_newline
                import  con_subcmd
                import  gfx_xfer

KL_COL          equ     9               ; 割り当て文字列を出す桁
; スタックの配置 (leas -KL_SIZE,s の後)
KL_NO           equ     0               ; 1 B キーの番号 (1〜10)
KL_CF           equ     1               ; 1 B 送る CF
KL_SND          equ     2               ; 3 B 送る並び (0 継続、1 コマンド、2 NO)
KL_BUF          equ     5               ; 9 B 行の頭 ("PF10" + 空白)
KL_RET          equ     14              ; 20 B 戻り値 (相対 0〜19)
KL_SIZE         equ     34

con_keylist
                lbsr    con_newline
                leas    -KL_SIZE,s
                lda     #1
                sta     KL_NO,s
kl_loop
                clr     KL_SND,s
                lda     #SCMD_GETPF
                sta     KL_SND+1,s
                lda     KL_NO,s
                sta     KL_SND+2,s
                leax    KL_SND,s
                leay    KL_RET,s
                ldb     #3
                lda     #20
                lbsr    gfx_xfer
                leax    KL_BUF,s
                ldd     #$5046                  ; "PF"
                std     ,x++
                lda     KL_NO,s
                cmpa    #10
                blo     kl_one
                ldd     #$3130                  ; "10"
                std     ,x++
                ldb     #4
                bra     kl_pad
kl_one
                adda    #'0'
                sta     ,x+
                ldb     #3
kl_pad
                tst     KL_RET+4,s
                beq     kl_head                 ; 割り当てが無ければ PF<番号> だけ
                lda     #' '
kl_pad_l
                cmpb    #KL_COL
                bhs     kl_head
                sta     ,x+
                incb
                bra     kl_pad_l
kl_head
                leax    KL_BUF,s
                lbsr    con_print_raw
                tst     KL_RET+4,s
                beq     kl_next
                ldb     #CF_CURSOR|CF_AUTOLF
                bsr     kl_cf
                leax    KL_RET+5,s
                ldb     KL_RET+4,s
                lbsr    con_print_raw
                ldb     #CF_CURSOR|CF_ORDER|CF_AUTOLF
                bsr     kl_cf
kl_next
                lbsr    con_newline
                inc     KL_NO,s
                lda     KL_NO,s
                cmpa    #10
                bls     kl_loop
                leas    KL_SIZE,s
                rts

; CF を送る (B = CF)。枠は呼び出し側の S の 2 バイト上
kl_cf
                stb     KL_CF+2,s
                leax    KL_CF+2,s
                ldb     #1
                lda     #SCMD_CONCTRL
                lbra    con_subcmd

                end
