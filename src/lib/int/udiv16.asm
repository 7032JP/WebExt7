; 整数除算 (符号なし 16 ビット ÷ 16 ビット)
;
; 引き戻し法 (16 回のシフトと比較)。0 除算の検出 (Division by zero)
; は呼び出し側 (int_sdiv16 / int_smod16) が行う。ここでは X=0 のとき D=$FFFF、X=元の D を返す。
; 入口: D = 被除数、X = 除数 / 出口: D = 商、X = 余り、CC 破壊。Y, U 保存

                section int_udiv16
                export  int_udiv16

int_udiv16
                pshs    x                       ; 0,s = 除数
                clr     ,-s
                clr     ,-s                     ; 0,s = 余り (2B)、2,s = 除数
                ldx     #16
udiv_loop
                lslb
                rola                            ; C = 被除数の最上位
                rol     1,s
                rol     ,s                      ; 余り = (余り << 1) | C
                pshs    d                       ; 2,s = 余り、4,s = 除数
                ldd     2,s
                subd    4,s
                bcs     udiv_skip
                std     2,s                     ; 余り -= 除数
                puls    d
                orb     #1                      ; 商のビットを立てる
                bra     udiv_next
udiv_skip
                puls    d
udiv_next
                leax    -1,x
                bne     udiv_loop
                ldx     ,s                      ; 余り
                leas    4,s
                rts

                end
