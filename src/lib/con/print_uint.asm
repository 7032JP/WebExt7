; PRINT (符号なし 16 ビット整数を 10 進で)
;
; 桁だけを出す。先頭の空白・末尾の空白は
; con_print_int が付ける。
; 行末の折返し判断もしない (PRINT は con_print_int を使う。ここは err_raise の行番号表示用)。
; 入口: D = 値 / 出口: A, B, X, Y, CC 破壊。U 保存。WK_TMP を一時に使う。WK_COL、WK_ROW 更新 (con_print_raw)
; 持ち越し: WK_TMP (桁数) を int_udiv16 と con_print_raw をまたいで持ち越す (int_udiv16 は DP ワークを
;   触らない。con_print_raw は WK_TMP を触らない)。
;   桁はスタックに積み、X は con_print_raw の直前に設定し直す。

                include "ABI.inc"

                section con_print_uint
                export  con_print_uint
                import  int_udiv16
                import  con_print_raw

con_print_uint
                clr     <WK_TMP                 ; 桁数
puint_loop
                ldx     #10
                lbsr    int_udiv16              ; D = D/10, X = 余り
                exg     d,x                     ; D = 余り, X = 商
                addb    #'0'
                pshs    b                       ; 下位桁から積む (0,s が最上位になる)
                inc     <WK_TMP
                tfr     x,d
                cmpd    #0
                bne     puint_loop
                leax    ,s
                ldb     <WK_TMP
                lbsr    con_print_raw
                ldb     <WK_TMP
                leas    b,s
                rts

                end
