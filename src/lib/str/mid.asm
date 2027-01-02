; MID$ 関数
;
; m 文字目 (1 起点) から n 文字を一時スロットに作る。n を省いた形はコンパイラが Y=255 を渡す。
; m が 1〜255 の外 (0、256) と n が 0〜255 の外 (256) は Illegal Function Call (5)。
; m が長さを超えると長さ 0、n が残りより長ければ残り全部 (`MID$("ABCDE",3)` → `CDE`)。
; 入口: X = ディスクリプタ、D = m、Y = n / 出口: X = 一時スロット、A, B, Y, CC 破壊。U 保存
; 持ち越し: 元のディスクリプタのアドレス・m・取り出す長さをスタックに置き、str_tmp_push・str_alloc
;   (コンパクションあり) をまたぐ。本体のアドレスは確保の後に読み直す。

                include "ABI.inc"

                section str_mid
                export  str_mid
                import  str_tmp_push
                import  str_alloc
                import  err_raise

str_mid
                tsta
                bne     mi_err                  ; m が 256 以上か負
                tstb
                beq     mi_err                  ; m = 0
                cmpy    #255
                bhi     mi_err                  ; n が 256 以上か負 (符号なしで比べる)
                pshs    x,b                     ; 0,s = m、1,s = 元
                tfr     y,d
                pshs    b                       ; 0,s = n、1,s = m、2,s = 元
                ldb     ,x                      ; 長さ
                subb    1,s                     ; 長さ - m
                bcs     mi_zero                 ; m > 長さ → 長さ 0
                incb                            ; 残り = 長さ - m + 1
                cmpb    ,s
                bhs     mi_go                   ; 残り ≧ n → n 文字
                stb     ,s                      ; 残りだけ
                bra     mi_go
mi_zero
                clr     ,s
mi_go
                lbsr    str_tmp_push
                ldb     ,s
                lbsr    str_alloc               ; X = スロット、Y = 本体
                ldb     ,s
                beq     mi_done
                pshs    x                       ; 0,s = スロット、2,s = 長さ、3,s = m、4,s = 元
                ldx     4,s
                ldx     1,x                     ; 元の本体 (読み直し)
                ldb     3,s
                decb
                abx                             ; + (m - 1)
                ldb     2,s
mi_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     mi_copy
                puls    x
mi_done
                leas    4,s
                rts
mi_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
