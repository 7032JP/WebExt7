; KEY 番号,"文字列"
;
; 番号は 1〜10 で、外は err_raise (5)。16 文字目以降は送らない (1 回のコマンドの上限 15 文字)。
; サブシステムへ定義を送り、写しを LIBBSS の LB_PFKEY + (番号 − 1) × 16 に [長さ:1][文字:15] で置く
; (INKEY$ の展開に使う)。機能キー行の表示はサブシステムが定義から描く
; (CONSOLE の第 3 引数。con_console)。表示中なら con_pfrow で描き直す。
; 入口: D = 番号、X = 文字列のディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 送る並びをスタックに組み、con_subcmd をまたいで持つ。

                include "ABI.inc"

                section con_keydef
                export  con_keydef
                import  con_subcmd
                import  con_pfrow
                import  err_raise

KD_MAX          equ     15

con_keydef
                cmpd    #1
                blt     kd_err
                cmpd    #10
                bgt     kd_err
                leas    -18,s                   ; 0 NO、1 N、2〜16 文字列
                stb     ,s
                lda     ,x                      ; 長さ
                cmpa    #KD_MAX
                bls     kd_len
                lda     #KD_MAX
kd_len
                sta     1,s
                ldy     1,x                     ; 本体
                leax    2,s
                tsta
                beq     kd_copied
kd_copy
                ldb     ,y+
                stb     ,x+
                deca
                bne     kd_copy
kd_copied
                ldb     ,s                      ; 写し: LB_PFKEY + (番号 − 1) × 16
                decb
                lda     #16
                mul
                addd    #LB_PFKEY
                addd    <WK_LIBBSS
                tfr     d,y
                leax    1,s
                ldb     #KD_MAX+1               ; [長さ][文字 15] をそのまま写す
kd_save
                lda     ,x+
                sta     ,y+
                decb
                bne     kd_save
                ldb     1,s
                addb    #2                      ; 送るバイト数 = 2 + N
                leax    ,s
                lda     #SCMD_DEFPF                    ; Define String of PF
                lbsr    con_subcmd
                leas    18,s
                ldx     #WK_GFX
                tst     GFX_PFROW,x
                beq     kd_done
                ldb     #1
                lbra    con_pfrow               ; 表示中なら描き直す
kd_done
                rts
kd_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
