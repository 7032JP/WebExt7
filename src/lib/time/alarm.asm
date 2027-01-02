; TIME "hh:mm:ss" (割込予約時刻) と、予約時刻までの残りの計算
;
; X ≠ 0 なら書式を検査して (time_set と同じ "HH:MM:SS" だけ。外は誤り 5) サブシステムの T1-I に置く。
; T1-I は割込予約時刻の置き場として使うだけで、サブの割込み (TC bit 0) は許可しない。
; 続けて (X = 0 ならこれだけ) READ TIMER で T1 と T1-I を読み、予約時刻までの残り
; (20 ms 単位。0 以下なら 24 時間を足す) をタイマー IRQ の回数に直して WK_ALARM に置く:
;   回数 = 残り × 20000 ÷ 2030 = 残り × 9 + (残り × 173 + 101) ÷ 203   (端数は最近接)
; time_set (時計を合わせた後) と time_ctl (TIME ON) も X = 0 でこれを呼ぶ。
; 入口: X = ディスクリプタ、または 0 / 出口: A, B, X, Y, CC 破壊。U 保存。WK_ALARM 更新
; 持ち越し: パラメータ列 (10 B) は con_subcmd を、32 ビットの作業値 (8 B) は con_sub_release を
;   またいでスタックに持ち越す。WK_ALARM の 4 B は IRQ を止めて書く。

                include "ABI.inc"


                section time_alarm
                export  time_alarm
                import  con_subcmd
                import  con_sub_halt
                import  con_sub_release
                import  err_raise


time_alarm
                cmpx    #0
                beq     ta_recalc
                leas    -10,s                   ; 0,s RS、1,s TC、2〜5,s T1 (使わない)、6〜9,s T1-I
                ldb     ,x
                cmpb    #8
                lbne    ta_err
                ldx     1,x
                lbsr    ta_pair
                lbcs    ta_err
                cmpb    #24
                lbhs    ta_err
                stb     6,s
                lbsr    ta_colon
                lbne    ta_err
                lbsr    ta_pair
                lbcs    ta_err
                cmpb    #60
                lbhs    ta_err
                stb     7,s
                lbsr    ta_colon
                lbne    ta_err
                lbsr    ta_pair
                lbcs    ta_err
                cmpb    #60
                lbhs    ta_err
                stb     8,s
                clr     9,s
                lda     #TIMER_RS_T1I
                sta     ,s
                tfr     s,x
                ldb     #10
                lda     #SCMD_SETTIMER
                lbsr    con_subcmd
                leas    10,s
ta_recalc
                lda     #SCMD_READTIMER
                clrb
                lbsr    con_subcmd
                lbsr    con_sub_halt
                leas    -8,s                    ; 0〜3,s 予約時刻 (20 ms 単位)、4〜7,s 今の時刻
                ldx     #SH_TIMER_T1I
                leay    ,s
                bsr     ta_units
                ldx     #SH_TIMER_T1
                leay    4,s
                bsr     ta_units
                lbsr    con_sub_release
                ldd     2,s                     ; 残り = 予約 - 今
                subd    6,s
                std     2,s
                ldd     ,s
                sbcb    5,s
                sbca    4,s
                std     ,s
                bmi     ta_day                  ; 負 → 翌日
                bne     ta_pos
                ldd     2,s
                bne     ta_pos
ta_day
                ldd     2,s                     ; + 24 時間 (4320000 = $0041EB00)
                addd    #$EB00
                std     2,s
                ldd     ,s
                adcb    #$41
                adca    #0
                std     ,s
ta_pos
                ldd     ,s                      ; 4〜7,s ← 残り
                std     4,s
                ldd     2,s
                std     6,s
                leay    ,s
                ldb     #9
                bsr     ta_mul8                 ; 0〜3,s = 残り × 9
                leay    4,s
                ldb     #173
                bsr     ta_mul8                 ; 4〜7,s = 残り × 173
                ldb     #101
                lbsr    ta_add8
                ldb     #203
                lbsr    ta_div8                 ; 4〜7,s = (残り × 173 + 101) ÷ 203
                ldd     2,s
                addd    6,s
                std     2,s
                ldd     ,s
                adcb    5,s
                adca    4,s
                std     ,s
                pshs    cc
                orcc    #$10                    ; WK_ALARM の 4 B を IRQ と競合させない
                ldd     1,s
                std     <WK_ALARM
                ldd     3,s
                std     <WK_ALARM_LO
                puls    cc
                leas    8,s
                rts
ta_err
                leas    10,s
                lda     #ERR_ILLFUNC
                lbra    err_raise

; X → [時][分][秒][20 ms] を 20 ms 単位の 32 ビット値にして ,Y へ。A, B, CC 破壊。X, Y 保存
ta_units
                clra
                clrb
                std     ,y
                stb     2,y
                ldb     ,x
                stb     3,y                     ; 時
                ldb     #60
                bsr     ta_mul8
                ldb     1,x
                bsr     ta_add8                 ; + 分
                ldb     #60
                bsr     ta_mul8
                ldb     2,x
                bsr     ta_add8                 ; + 秒
                ldb     #50
                bsr     ta_mul8
                ldb     3,x
                bra     ta_add8                 ; + 20 ms

; ,Y の 32 ビット値 (上位が先) × B を ,Y へ (あふれは捨てる)。A, B, CC 破壊。X, Y 保存
ta_mul8
                pshs    b                       ; 1,s 乗数
                clr     ,-s                     ; 0,s 桁上がり
                lda     3,y
                ldb     1,s
                mul
                addb    ,s
                adca    #0
                stb     3,y
                sta     ,s
                lda     2,y
                ldb     1,s
                mul
                addb    ,s
                adca    #0
                stb     2,y
                sta     ,s
                lda     1,y
                ldb     1,s
                mul
                addb    ,s
                adca    #0
                stb     1,y
                sta     ,s
                lda     ,y
                ldb     1,s
                mul
                addb    ,s
                stb     ,y
                leas    2,s
                rts

; ,Y の 32 ビット値 + B (符号なし) を ,Y へ。A, B, CC 破壊。X, Y 保存
ta_add8
                clra
                addd    2,y
                std     2,y
                ldd     ,y
                adcb    #0
                adca    #0
                std     ,y
                rts

; ,Y の 32 ビット値 ÷ B (1〜255、符号なし) の商を ,Y へ (余りは捨てる)。A, B, CC 破壊。X, Y 保存
ta_div8
                pshs    b                       ; 3,s 除数
                clra
                clrb
                pshs    d                       ; 1〜2,s 余り
                lda     #32
                pshs    a                       ; 0,s 残りのビット数
ta_div_loop
                lsl     3,y
                rol     2,y
                rol     1,y
                rol     ,y
                rol     2,s
                rol     1,s
                ldd     1,s
                subb    3,s
                sbca    #0
                bcs     ta_div_next
                std     1,s
                inc     3,y                     ; 商のビット 0 を 1 に (左送りで 0 になっている)
ta_div_next
                dec     ,s
                bne     ta_div_loop
                leas    4,s
                rts

; ,X+ の 2 文字を 10 進 2 桁として B に。数字でなければ C = 1。A, CC 破壊
ta_pair
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ta_bad
                ldb     #10
                mul
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ta_bad
                pshs    a
                addb    ,s+
                andcc   #$FE
                rts
ta_bad
                orcc    #$01
                rts

; ,X+ が `:` なら Z = 1。A, CC 破壊
ta_colon
                lda     ,x+
                cmpa    #':'
                rts

                end
