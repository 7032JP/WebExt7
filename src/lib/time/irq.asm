; time 群の下位: タイマー IRQ ごとの INTERVAL と TIME の計数
;
; core_irq がタイマー IRQ のたびに WK_HOOK_TIME 経由で呼ぶ。触るのは DP $C0〜$FF だけ。
;   INTERVAL: 状態が OFF でなく再設定値 WK_INTVLOAD が 0 でなければ WK_INTVCNT を 1 減らし、0 になったら
;             WK_INTVLOAD を積み直して EV_INTERVAL を立てる (ON のときも STOP のときも立てる。
;             STOP は呼び出しを保留するだけ。time_evpoll が ON のときだけ呼ぶ)。
;   TIME:     状態が OFF でなければ WK_ALARM を 1 減らし、0 になったら 24 時間分 (TI_DAY) を積み直して
;             EV_TIME を立てる。
; 計数が 0 のまま OFF 以外になっていたら (設定直後) 積み直すだけで立てない。
; 入口: IRQ (core_irq から) / 出口: A, B, CC 破壊。X, Y, U 保存。RTI はしない
; 持ち越し: なし

                include "ABI.inc"


                section time_irq
                export  time_irq

TI_DAY_HI       equ     $0289                   ; 24 時間 = 4320000 × 20000 ÷ 2030 = 42561576 回 ($02897028)
TI_DAY_LO       equ     $7028

time_irq
                lda     <WK_EVMODE
                anda    #$03                    ; INTERVAL の状態
                beq     ti_time
                ldd     <WK_INTVLOAD
                bne     ti_intv
                ldd     <WK_INTVLOAD_LO
                beq     ti_time                 ; 間隔が未設定
ti_intv
                ldd     <WK_INTVCNT
                bne     ti_intv_dec
                ldd     <WK_INTVCNT_LO
                bne     ti_intv_dec
                bsr     ti_intv_load            ; 計数 0 (設定直後) → 積み直すだけ
                bra     ti_time
ti_intv_dec
                ldd     <WK_INTVCNT_LO
                subd    #1
                std     <WK_INTVCNT_LO
                ldd     <WK_INTVCNT
                sbcb    #0
                sbca    #0
                std     <WK_INTVCNT
                bne     ti_time
                ldd     <WK_INTVCNT_LO
                bne     ti_time
                bsr     ti_intv_load
                lda     <WK_EVENT
                ora     #EV_INTERVAL
                sta     <WK_EVENT
ti_time
                lda     <WK_EVMODE
                anda    #$0C                    ; TIME の状態
                beq     ti_done
                ldd     <WK_ALARM
                bne     ti_alarm_dec
                ldd     <WK_ALARM_LO
                bne     ti_alarm_dec
                bsr     ti_day_load
                bra     ti_done
ti_alarm_dec
                ldd     <WK_ALARM_LO
                subd    #1
                std     <WK_ALARM_LO
                ldd     <WK_ALARM
                sbcb    #0
                sbca    #0
                std     <WK_ALARM
                bne     ti_done
                ldd     <WK_ALARM_LO
                bne     ti_done
                bsr     ti_day_load
                lda     <WK_EVENT
                ora     #EV_TIME
                sta     <WK_EVENT
ti_done
                rts

ti_intv_load
                ldd     <WK_INTVLOAD
                std     <WK_INTVCNT
                ldd     <WK_INTVLOAD_LO
                std     <WK_INTVCNT_LO
                rts

ti_day_load
                ldd     #TI_DAY_HI
                std     <WK_ALARM
                ldd     #TI_DAY_LO
                std     <WK_ALARM_LO
                rts

                end
