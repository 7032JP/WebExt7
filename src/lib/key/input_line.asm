; INPUT / LINE INPUT の 1 行入力
;
; キーは key_wait (IRQ 経由の WK_KEYBUF) で 1 文字ずつ取り、画面へエコーする。
;   - $0D (Enter): 行末の空白を切り落としてから終端 $00 を置き、改行して確定 (行頭・行中の空白は残す。空白だけなら長さ 0)
;   - $08 (BS): 1 文字消す (BS、空白、BS を送って画面からも消す。空なら何もしない)
;   - $09 (TAB): 画面の桁位置 1・9・17… (WK_COL が 8 の倍数) まで空白を詰める。既に桁位置に居るときは
;     次の桁位置まで (最低 1 個)。詰めた空白は行の一部。254 文字の打ち止めは同じ
;   - $20 以上: バッファへ入れてエコー。WK_INBUF_MAX (254) 文字で打ち止め (それ以上は捨てる)
;   - その他の制御コード ($00〜$1F) は捨てる
; 入口: なし / 出口: X = WK_INBUF (先頭)、B = 長さ (0〜254)、A = 0、Y, CC 破壊。U 保存。
;       バッファの長さ+1 バイト目は $00。WK_COL 更新 (確定後は 0)、WK_ROW 更新 (BS で前の行へ
;       戻ったときは 1 行戻す。行頭から戻る桁は WK_WIDTH − 1)
; 持ち越し: X (書込み位置) を key_wait (X, Y, U 保存) をまたいで持ち越す。con_print_raw は
;   X を壊すので、呼ぶ前にスタックへ退避する。con_newline の前は長さだけを退避する。BS のときの行と桁はスタックに置く。

                include "ABI.inc"

                section key_input_line
                export  key_input_line
                import  key_wait
                import  con_print_raw
                import  con_newline

key_input_line
                ldx     #WK_INBUF
kil_loop
                lbsr    key_wait                ; B = キーコード (1〜255)、A = 0
                cmpb    #ORD_CR
                beq     kil_enter
                cmpb    #ORD_BS
                beq     kil_bs
                cmpb    #$09
                beq     kil_tab                 ; TAB
                cmpb    #$20
                blo     kil_loop                ; その他の制御コードは捨てる
                cmpx    #WK_INBUF+WK_INBUF_MAX
                bhs     kil_loop                ; 254 文字で打ち止め
                stb     ,x+
                pshs    x
                leax    -1,x                    ; 今入れた文字をエコー
                ldb     #1
                lbsr    con_print_raw
                puls    x
                bra     kil_loop
kil_tab
                cmpx    #WK_INBUF+WK_INBUF_MAX
                bhs     kil_loop                ; 254 文字で打ち止め
                ldb     #$20
                stb     ,x+
                pshs    x
                leax    -1,x
                ldb     #1
                lbsr    con_print_raw           ; 空白をエコー (WK_COL が進む)
                puls    x
                ldb     <WK_COL
                andb    #7
                bne     kil_tab                 ; 次の桁位置まで
                bra     kil_loop
kil_bs
                cmpx    #WK_INBUF
                beq     kil_loop                ; 空なら何もしない
                leax    -1,x
                pshs    x
                ldb     <WK_COL
                lda     <WK_ROW
                pshs    a,b                     ; 0,s = 消す前の行、1,s = 消す前の桁
                leax    kil_bs_seq,pcr
                ldb     #kil_bs_seq_len
                lbsr    con_print_raw           ; BS、空白、BS (桁と行は下で直す)
                puls    a,b
                tstb
                bne     kil_bs_col
                ldb     <WK_WIDTH               ; 行頭から戻ると前の行の末尾 (バッファは連続)
                tsta
                beq     kil_bs_col
                deca                            ; 前の行
kil_bs_col
                decb
                stb     <WK_COL
                sta     <WK_ROW
                puls    x
                bra     kil_loop
kil_enter
                cmpx    #WK_INBUF
                beq     kil_term
                lda     -1,x
                cmpa    #$20
                bne     kil_term
                leax    -1,x                    ; 行末の空白を切り落とす
                bra     kil_enter
kil_term
                clr     ,x                      ; 終端
                tfr     x,d
                subd    #WK_INBUF               ; B = 長さ (A = 0)
                pshs    b
                lbsr    con_newline             ; Enter のエコー (行を閉じる)
                puls    b
                clra
                ldx     #WK_INBUF
                rts

kil_bs_seq      fcb     ORD_BS,$20,ORD_BS
kil_bs_seq_len  equ     *-kil_bs_seq

                end
