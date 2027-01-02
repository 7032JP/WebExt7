; INTERVAL n (割込みの間隔)
;
; 秒数 n (1〜65535) をタイマー IRQ の回数に直して WK_INTVLOAD と WK_INTVCNT に置く (計数は最初から):
;   回数 = n × 10^6 ÷ 2030 = n × 492 + (n × 124 + 101) ÷ 203   (端数は最近接)
; n = 0 は Illegal Function Call (5)。
; 入口: D = 秒数 (符号なし 16 ビット。
;   実数からの切り捨てと負数・65536 以上の誤り 5 は呼び出し側で行う)
; 出口: A, B, X, Y, CC 破壊。U 保存。WK_INTVLOAD / WK_INTVCNT 更新
; 持ち越し: 32 ビットの作業値 (8 B) をスタックに置く。乗除算の下請け (ti_v_*) は time_alarm の下請け
;   (ta_mul8・ta_add8・ta_div8) と同じ処理。

                include "ABI.inc"


                section time_interval
                export  time_interval
                import  err_raise

time_interval
                cmpd    #0
                bne     tv_ok
                lda     #ERR_ILLFUNC
                lbra    err_raise
tv_ok
                leas    -8,s                    ; 0〜3,s = n × 492、4〜7,s = (n × 124 + 101) ÷ 203
                std     2,s
                std     6,s
                clra
                clrb
                std     ,s
                std     4,s
                leay    ,s
                ldb     #123
                bsr     ti_v_mul8
                ldb     #4
                bsr     ti_v_mul8               ; × 492
                leay    4,s
                ldb     #124
                bsr     ti_v_mul8
                ldb     #101
                bsr     ti_v_add8
                ldb     #203
                bsr     ti_v_div8
                ldd     2,s
                addd    6,s
                std     2,s
                ldd     ,s
                adcb    5,s
                adca    4,s
                std     ,s
                pshs    cc
                orcc    #$10                    ; 4 B ずつを IRQ と競合させない
                ldd     1,s
                std     <WK_INTVLOAD
                std     <WK_INTVCNT
                ldd     3,s
                std     <WK_INTVLOAD_LO
                std     <WK_INTVCNT_LO
                puls    cc
                leas    8,s
                rts

; ,Y の 32 ビット値 (上位が先) × B を ,Y へ (あふれは捨てる)。A, B, CC 破壊。X, Y 保存
ti_v_mul8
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
ti_v_add8
                clra
                addd    2,y
                std     2,y
                ldd     ,y
                adcb    #0
                adca    #0
                std     ,y
                rts

; ,Y の 32 ビット値 ÷ B (1〜255、符号なし) の商を ,Y へ (余りは捨てる)。A, B, CC 破壊。X, Y 保存
ti_v_div8
                pshs    b                       ; 3,s 除数
                clra
                clrb
                pshs    d                       ; 1〜2,s 余り
                lda     #32
                pshs    a                       ; 0,s 残りのビット数
ti_v_div_loop
                lsl     3,y
                rol     2,y
                rol     1,y
                rol     ,y
                rol     2,s
                rol     1,s
                ldd     1,s
                subb    3,s
                sbca    #0
                bcs     ti_v_div_next
                std     1,s
                inc     3,y                     ; 商のビット 0 を 1 に (左送りで 0 になっている)
ti_v_div_next
                dec     ,s
                bne     ti_v_div_loop
                leas    4,s
                rts

                end
