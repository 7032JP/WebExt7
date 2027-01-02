; INSTR
;
; 対象 X$ の n 文字目 (1 起点) から Y$ を探し、見つかった位置を返す (無ければ 0)。
; n が 0 以下と 256 以上は Illegal Function Call (5)。Y$ が空のときは常に n を返す
; (`INSTR(9,"ABC","")` → 9、`INSTR(255,"","")` → 255)。n が残りの長さでは Y$ が収まらない位置なら 0。
; 入口: X = 対象、Y = 探す文字列、D = n (省いた形はコンパイラが 1 を渡す)
; 出口: D = 位置 (0 = 無し)、X, Y, CC 破壊。U 保存
; 持ち越し: なし (下位ルーチンを呼ばない。作業値はスタック)

                include "ABI.inc"

                section str_instr
                export  str_instr
                import  err_raise

str_instr
                tsta
                bne     is_err                  ; n が負か 256 以上
                tstb
                beq     is_err                  ; n = 0
                pshs    y,x,b                   ; 0,s = n、1,s = 対象、3,s = 探す文字列
                ldb     ,y
                beq     is_ret_n                ; 空なら n
                lda     ,x
                suba    ,y
                bcs     is_zero                 ; 対象の方が短い
                inca                            ; A = 最後に試す位置
                cmpa    ,s
                blo     is_zero
                pshs    a                       ; 0,s = 最後、1,s = 位置、2,s = 対象、4,s = 探す文字列
is_loop
                ldx     2,s
                ldx     1,x
                ldb     1,s
                decb
                abx                             ; X = 対象の本体 + (位置 - 1)
                ldy     4,s
                ldb     ,y
                ldy     1,y
is_cmp
                lda     ,x+
                cmpa    ,y+
                bne     is_next
                decb
                bne     is_cmp
                clra
                ldb     1,s                     ; 見つかった位置
                leas    6,s
                rts
is_next
                lda     1,s
                cmpa    ,s
                beq     is_zero1
                inc     1,s
                bra     is_loop
is_zero1
                leas    1,s
is_zero
                leas    5,s
                clra
                clrb
                rts
is_ret_n
                clra
                ldb     ,s
                leas    5,s
                rts
is_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
