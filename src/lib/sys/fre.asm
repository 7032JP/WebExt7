; FRE(0) / FRE("")
;
; B = 0: S − (LIBBSS の末尾) (イメージ・BSS・ヒープ・LIBBSS の後ろからスタックまでの空き)。
; B = 1: str_compact の後の WK_HEAPEND − WK_HEAPTOP。
; 入口: B = 0 数値 / 1 文字列 / 出口: D = 空きバイト数 (符号なし)。CC 破壊。X, Y, U 保存
; 持ち越し: なし

                include "ABI.inc"

                section sys_fre
                export  sys_fre
                import  str_compact

sys_fre
                tstb
                bne     fre_str
                ldd     <WK_LIBBSS
                addd    #LIBBSS_SIZE
                pshs    d
                tfr     s,d
                subd    ,s++
                rts
fre_str
                lbsr    str_compact             ; X, Y 保存
                ldd     <WK_HEAPEND
                subd    <WK_HEAPTOP
                rts

                end
