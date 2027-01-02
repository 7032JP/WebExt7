; RETURN 行番号
;
; 生成コードは `RETURN 行番号` を `leax l_n,pcr` → `lbsr time_retline` にする。
; スタック (入口): 0,s = この呼び出しの戻り先 (捨てる)、2,s = サブルーチンの戻り先、4,s = その下の語。
; 2,s と 4,s が同じ値なら割込みルーチンの枠 (time_evpoll が目印 ep_back を積み、jsr でも ep_back を積む)。
;   そのときは 0〜5,s と、その下の time_evpoll の戻り先 (6,s) も捨て、EV_RUNNING を落として飛ぶ。
; そうでなければ通常の GOSUB の枠 (lbsr の戻り先 1 語) を捨てて飛ぶ。
; GOSUB の枠が無い (S が STACK_INIT − 2 以上 = 戻り先 1 語しか積まれていない) ときは Return Without Gosub (3)。
; 入口: X = 飛び先 / 出口: 戻らない。A, B, Y, CC 破壊。U 保存
; 持ち越し: なし

                include "ABI.inc"

                section time_retline
                export  time_retline
                import  err_raise

time_retline
                leay    ,s
                cmpy    #STACK_INIT-2
                bhs     rl_err                  ; 自分の戻り先しか無い
                ldd     2,s
                cmpd    4,s
                bne     rl_gosub
                leas    8,s                     ; 戻り先・ep_back・目印・time_evpoll の戻り先
                pshs    cc
                orcc    #$10
                lda     <WK_EVENT
                anda    #$FF-EV_RUNNING
                sta     <WK_EVENT
                puls    cc
                jmp     ,x
rl_gosub
                leas    4,s                     ; 戻り先・サブルーチンの戻り先
                jmp     ,x
rl_err
                lda     #ERR_RETURN
                lbra    err_raise

                end
