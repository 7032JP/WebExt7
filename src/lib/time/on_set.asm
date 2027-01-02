; ON INTERVAL GOSUB / ON TIME GOSUB / ON KEY(n) GOSUB
;
; 割込みルーチンの飛び先 (実行時アドレス。コンパイラが leax l_n,pcr で求める) を LIBBSS の LB_EVENT に置く。
; 呼び出すのは time_evpoll (文の切れ目)。LB_EVENT の内訳は time_ctl のヘッダ (EVT_INTV 0、EVT_TIME 2、
; EVT_KEY 4 + 2 × (n − 1))。2 B を書く間に割り込まれても time_irq は LB_EVENT を読まないので IRQ は止めない。
; 入口: A = 対象 (0 TIME、1 INTERVAL、2 + n KEY(n)、n = 1〜10)、X = 飛び先
; 出口: A, B, Y, CC 破壊。X, U 保存。範囲外は Illegal Function Call (5)
; 持ち越し: なし

                include "ABI.inc"

                section time_on_set
                export  time_on_set
                import  err_raise


time_on_set
                ldy     <WK_LIBBSS
                leay    LB_EVENT,y
                tsta
                bne     os_not_time
                stx     EVT_TIME,y
                rts
os_not_time
                cmpa    #1
                bne     os_key
                stx     EVT_INTV,y
                rts
os_key
                cmpa    #3
                blo     os_err
                cmpa    #12
                bhi     os_err
                suba    #3
                lsla                            ; 2 × (n − 1)
                leay    a,y
                stx     EVT_KEY,y
                rts
os_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
