; 文の切れ目での割込みルーチンの呼び出し
;
; 生成コードは文の切れ目で `tst <WK_EVENT` が 0 でないときだけこれを呼ぶ。
; 割込みルーチンの実行中 (EV_RUNNING) なら何もしない (割込みは入れ子にならない)。
; 保留の調べる順は INTERVAL → TIME。状態が ON の保留だけを呼び (STOP の保留は残す)、
; 保留のビットを落として EV_RUNNING を立て、LB_EVENT の飛び先へ GOSUB と同じ形 (jsr) で入る。
; 飛び先が未設定 (0) なら保留を捨てて戻る。ルーチンの RETURN (rts) で ep_back に戻り、EV_RUNNING を
; 落として呼び出し元 (文の切れ目) へ戻る。
; スタックの形 (割込みルーチンの中): 0,s = ep_back (jsr の戻り先)、2,s = ep_back (目印)、
;   4,s = time_evpoll の戻り先。目印は time_retline (RETURN 行番号) が割込みルーチンの枠を見分けるのに使う。
; KEY(n) の保留 (EV_KEY) は立てる処理が無い。立っていたら捨てる。
; WK_EVENT の書き換えは IRQ を止めて行う (time_irq が同じバイトにビットを立てるため)。
; 入口: なし / 出口: A, B, X, Y, CC 破壊 (割込みルーチンを呼んだときはそのルーチンが壊すものも)。U 保存
; 持ち越し: なし (呼び出しの前後で値を持たない)

                include "ABI.inc"

                section time_evpoll
                export  time_evpoll


time_evpoll
                lda     <WK_EVENT
                bmi     ep_ret                  ; 実行中
                ldy     <WK_LIBBSS
                leay    LB_EVENT,y
                bita    #EV_INTERVAL
                beq     ep_time
                ldb     <WK_EVMODE
                andb    #$03
                cmpb    #EVM_ON
                bne     ep_time
                ldx     EVT_INTV,y
                ldb     #EV_INTERVAL
                bra     ep_go
ep_time
                bita    #EV_TIME
                beq     ep_key
                ldb     <WK_EVMODE
                andb    #$0C
                cmpb    #EVM_ON*4
                bne     ep_key
                ldx     EVT_TIME,y
                ldb     #EV_TIME
                bra     ep_go
ep_key
                bita    #EV_KEY
                beq     ep_ret
                ldb     #EV_KEY
                ldx     #0                      ; 捨てる
ep_go
                pshs    cc
                orcc    #$10
                comb
                andb    <WK_EVENT               ; 保留のビットを落とす
                cmpx    #0
                bne     ep_call
                stb     <WK_EVENT               ; 飛び先が無い → 捨てるだけ
                puls    cc,pc
ep_call
                orb     #EV_RUNNING
                stb     <WK_EVENT
                puls    cc
                leay    ep_back,pcr
                pshs    y                       ; 目印 (time_retline 用)
                jsr     ,x                      ; 割込みルーチン (RETURN = rts で ep_back へ)
ep_back
                leas    2,s                     ; 目印を捨てる
                pshs    cc
                orcc    #$10
                lda     <WK_EVENT
                anda    #$FF-EV_RUNNING
                sta     <WK_EVENT
                puls    cc
ep_ret
                rts

                end
