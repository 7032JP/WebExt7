; STR$ (整数)
;
; PRINT と同じ書式 (正と 0 は先頭に空白、負は `-`、続けて 10 進の桁) で、末尾の空白は付けない
; (`STR$(42)` → ` 42`)。WK_STRBUF に組み立てて str_copy_buf で一時スロットへ写す。
; 入口: D = 値 / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存。WK_TMP、WK_STRBUF を使う
; 持ち越し: 書込み位置 Y を int_udiv16 (Y 保存) をまたいで持ち越す。桁数は WK_TMP (int_udiv16 は
;   DP ワークを触らない)。値と桁はスタック。str_tmp_push・str_copy_buf の前に WK_STRBUF の長さを置く。

                include "ABI.inc"

                section str_str_int
                export  str_str_int
                import  int_udiv16
                import  str_tmp_push
                import  str_copy_buf

si_cnt          equ     WK_TMP                  ; 1B 桁数

str_str_int
                pshs    d                       ; 0,s = 値
                ldy     #WK_STRBUF+1
                lda     #$20
                tst     ,s
                bpl     si_sign
                lda     #'-'
si_sign
                sta     ,y+
                ldd     ,s
                bpl     si_abs
                coma
                comb
                addd    #1                      ; |値| (-32768 は $8000 のまま符号なし)
si_abs
                clr     <si_cnt
si_loop
                ldx     #10
                lbsr    int_udiv16              ; D = 商、X = 余り
                exg     d,x
                addb    #'0'
                pshs    b                       ; 下位桁から積む
                inc     <si_cnt
                tfr     x,d
                cmpd    #0
                bne     si_loop
                ldb     <si_cnt
si_pop
                puls    a
                sta     ,y+
                decb
                bne     si_pop
                leas    2,s
                tfr     y,d
                subd    #WK_STRBUF+1            ; B = 長さ
                ldx     #WK_STRBUF
                stb     ,x
                lbsr    str_tmp_push            ; X = スロット
                lbra    str_copy_buf            ; X 保存で戻る

                end
