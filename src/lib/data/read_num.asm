; READ (実数変数へ 1 値)
;
; data_read_int と同じ流れで、項目の読み取りを num_parse_field (INPUT の数値項目と同じ字句規則) にしたもの。
; data_read_str でストリームの次の値を仮のディスクリプタ (スタック上) に取り、本体を WK_STRBUF に終端 $00 付きで
; 写してから読む。項目全体が 1 つの数でなければ Syntax Error (2) を err_raise_at (行 = WK_DATALINE) へ
; (WK_DATAPTR はその値の先頭に戻す)。桁あふれは Overflow (6) を err_raise (行 = READ の行) へ
; (値は読み終えたものとして WK_DATAPTR は進めたまま)。尽きたときは data_read_str が Out Of Data (4) を出す。
; `1E2`・`1E 2` → 100、`1.1E2#` → 110、
;   `1.2.3`・`--5`・`1E3D`・`&Hff`・`+&H10`・`1.5#!`・`&`・`1e2` は Syntax Error。
; 入口: なし
; 出口: FAC = 値 (num_parse の出口と同じ)、A = 型 (0 単精度 / 1 倍精度)。B, X, Y, CC 破壊。U 保存。誤りは戻らない
; 持ち越し: 読み出し位置 (WK_DATAPTR の元の値) と仮のディスクリプタをスタックに置き、data_read_str
;   (A, B, Y, CC 破壊。X 保存) と num_parse_field (Y, U 保存) をまたぐ

                include "ABI.inc"

                section data_read_num
                export  data_read_num
                import  data_read_str
                import  num_parse_field
                import  err_raise
                import  err_raise_at

data_read_num
                ldx     <WK_DATAPTR
                pshs    x                       ; 3,s = 読み出し位置 (Syntax Error のとき戻す)
                leas    -3,s                    ; 0,s = 仮のディスクリプタ [len][ptr]
                leax    ,s
                lbsr    data_read_str           ; 尽きたら Out Of Data (戻らない)
                ldb     ,s                      ; B = 長さ
                ldx     1,s                     ; X = 本体
                ldy     #WK_STRBUF
                tstb
                beq     rn_copied
rn_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     rn_copy
rn_copied
                clr     ,y                      ; 終端 (長さ 255 でも WK_STRBUF の 256 B に収まる)
                ldx     #WK_STRBUF
                lbsr    num_parse_field         ; Z = 1 成功 (C = 1 なら区切りが残る)
                bne     rn_fail
                bcs     rn_syntax               ; 数の後ろに `,` か `:` が残る → 余り
                leas    5,s
                rts
rn_fail
                cmpa    #ERR_OVERFLOW
                bne     rn_syntax
                leas    5,s                     ; 値は読み終えたまま (WK_DATAPTR は進めたまま)
                lbra    err_raise               ; Overflow In <READ の行>
rn_syntax
                ldx     3,s
                stx     <WK_DATAPTR             ; 読み出し位置をこの値の先頭に戻す
                leas    5,s
                lda     #ERR_SYNTAX
                ldx     <WK_DATALINE
                lbra    err_raise_at            ; Syntax Error In <DATA の行>

                end
