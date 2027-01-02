; PRINT USING の文字列欄
;
; con_using_scan で次の欄まで進め (欄の前の文字はそのまま出す。末尾に達したら先頭へ戻る)、値を当てる:
;   `!`   幅 1。先頭の 1 文字 (空の値は空白 1 個)
;   `& &` 幅は 2 個の `&` と間の空白の合計。値が長ければ切り、短ければ右を空白で埋める
;   `@`   値の全体
; 数値欄に当たったら Type Mismatch (13) (`PRINT USING "##";"AB"` は誤り 13)。
; 入口: X = 値のディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: 値のディスクリプタのアドレス・幅・出す長さをスタックに置き、con_using_scan・con_print_raw・
;   con_print_spc (A, B, X, Y 破壊) をまたぐ。値の本体は出力の直前にディスクリプタから読む。

                include "ABI.inc"

                section con_using_str
                export  con_using_str
                import  con_using_scan
                import  con_print_raw
                import  con_print_spc
                import  err_raise

us_pos          equ     WK_USING+1              ; 1B 書式内の位置 (con_using_scan と同じ)

con_using_str
                pshs    x                       ; 0,s = 値
                clrb
                lbsr    con_using_scan          ; A = 種類、WK_USING = 欄の先頭
                cmpa    #4
                beq     ust_type
                cmpa    #3
                beq     ust_at
                ldb     #1                      ; `!` は幅 1
                cmpa    #1
                beq     ust_w
                ldx     #WK_USINGFMT            ; `& &`: 閉じる `&` までを数える
                ldx     1,x
                ldb     <us_pos
                abx
                leax    1,x
                ldb     #2
ust_amp
                lda     ,x+
                cmpa    #'&'
                beq     ust_w
                incb
                bra     ust_amp
ust_w
                pshs    b                       ; 0,s = 幅、1,s = 値
                addb    <us_pos
                stb     <us_pos                 ; 欄の次へ
                ldx     1,s
                ldb     ,x
                cmpb    ,s
                bls     ust_n
                ldb     ,s                      ; 幅で切る
ust_n
                pshs    b                       ; 0,s = 出す長さ、1,s = 幅、2,s = 値
                tstb
                beq     ust_pad
                ldx     2,s
                ldx     1,x
                lbsr    con_print_raw
ust_pad
                ldb     1,s
                subb    ,s
                lbsr    con_print_spc           ; 右を空白で埋める (0 個なら何もしない)
                leas    4,s
                rts
ust_at
                inc     <us_pos
                puls    x
                ldb     ,x
                beq     ust_r
                ldx     1,x
                lbra    con_print_raw
ust_r
                rts
ust_type
                lda     #ERR_TYPE
                lbra    err_raise

                end
