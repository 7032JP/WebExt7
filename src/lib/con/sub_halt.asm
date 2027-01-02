; サブ CPU HALT (共有 RAM アクセスの前処理)
;
;
; READY 待ちは上限付き (サブが長いコマンド実行中でも永久に止まらないため)。
; 上限を超えたら HALT 要求へ進む (HALT は命令境界で受理される)。
; 入口: なし / 出口: A, B, CC 破壊。X, Y, U 保存。呼び出し後は共有 RAM を読み書きしてよい
;
; 呼び出し側は転送元のポインタを X に持ったまま呼ぶので、X はこのルーチンで退避し、
;   「A, B, CC 以外は壊さない」契約にする (con_sub_wait、con_sub_cancel も同じ)。

                include "ABI.inc"

                section con_sub_halt
                export  con_sub_halt

SUB_READY_LIMIT equ     20000           ; READY 待ちの上限 (ループ回数)
SUB_HALT_SETTLE equ     32              ; HALT 受理確認後の空転回数

con_sub_halt
                pshs    x                       ; 呼び出し側のポインタを守る (上記)
                ldx     #SUB_READY_LIMIT
halt_ready
                lda     IO_SUBCTRL
                bpl     halt_req                ; bit7 = 0 → READY
                leax    -1,x
                bne     halt_ready
halt_req
                lda     #SUBCTRL_HALT
                sta     IO_SUBCTRL              ; HALT 要求
halt_ack
                lda     IO_SUBCTRL
                bpl     halt_ack                ; bit7 = 1 で受理 (BUSY/HALT アクノリッジ)
                ldb     #SUB_HALT_SETTLE
halt_settle
                decb
                bne     halt_settle
                puls    x,pc

                end
