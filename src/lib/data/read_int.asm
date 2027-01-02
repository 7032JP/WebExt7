; READ (整数変数へ 1 値)
;
; data_read_str でストリームの次の値を仮のディスクリプタ (スタック上) に取り、本体を WK_STRBUF に
; 終端 $00 付きで写してから int_parse_field (INPUT の数値項目と同じ字句規則) で読む。
; 項目全体が 1 つの整数でなければ誤り: 読めない綴り・空の値・区切り (`,` `:`) が残る → Syntax Error (2) を
; err_raise_at (行 = WK_DATALINE) へ。このとき WK_DATAPTR はその値の先頭に戻す (次の READ が
; 同じ値をもう一度読む)。範囲外 (32767 超、-32768 未満) は Overflow (6) を err_raise (行 = READ の行) へ。
; このとき値は読み終えたものとして WK_DATAPTR は進めたままにする。
; 尽きたときは data_read_str が Out Of Data (4) を出す。
; 入口: なし / 出口: D = 値。A, B, X, Y, CC 破壊。U 保存。WK_TMP を使う (int_parse_field)。誤りは戻らない
; 持ち越し: 読み出し位置 (WK_DATAPTR の元の値) と仮のディスクリプタをスタックに置き、data_read_str
;   (A, B, Y, CC 破壊。X 保存) と int_parse_field (Y, U 保存) をまたぐ

                include "ABI.inc"

                section data_read_int
                export  data_read_int
                import  data_read_str
                import  int_parse_field
                import  err_raise
                import  err_raise_at

data_read_int
                ldx     <WK_DATAPTR
                pshs    x                       ; 3,s = 読み出し位置 (Syntax Error のとき戻す)
                leas    -3,s                    ; 0,s = 仮のディスクリプタ [len][ptr]
                leax    ,s
                lbsr    data_read_str           ; 尽きたら Out Of Data (戻らない)
                ldb     ,s                      ; B = 長さ
                ldx     1,s                     ; X = 本体
                ldy     #WK_STRBUF
                tstb
                beq     ri_copied
ri_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     ri_copy
ri_copied
                clr     ,y                      ; 終端 (長さ 255 でも WK_STRBUF の 256 B に収まる)
                ldx     #WK_STRBUF
                lbsr    int_parse_field         ; Z = 1 成功 (D = 値、C = 1 なら区切りが残る)
                bne     ri_fail
                bcs     ri_syntax               ; 数の後ろに `,` か `:` が残る → 余り
                leas    5,s
                rts
ri_fail
                cmpa    #ERR_OVERFLOW
                bne     ri_syntax
                leas    5,s                     ; 値は読み終えたまま (WK_DATAPTR は進めたまま)
                lbra    err_raise               ; Overflow In <READ の行>
ri_syntax
                ldx     3,s
                stx     <WK_DATAPTR             ; 読み出し位置をこの値の先頭に戻す
                leas    5,s
                lda     #ERR_SYNTAX
                ldx     <WK_DATALINE
                lbra    err_raise_at            ; Syntax Error In <DATA の行>

                end
