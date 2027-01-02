; DATE$=
;
; 書式は 8 文字の "YY/MM/DD" だけを受け付ける:
;   年・月・日は 2 桁の数字。区切り (3 文字目と 6 文字目) はどの文字でもよく、保持するときは `/` にする。
;   月は 1〜12、日は 1〜その月の日数 (2 月は年が 4 で割り切れれば 29、そうでなければ 28)。
;   外れたら Illegal Function Call (5) で、WK_DATE は変えない。
; 入口: X = ディスクリプタ / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 年と月をスタックに置き、ds_pair をまたいで持ち越す。

                include "ABI.inc"

                section time_date_set
                export  time_date_set
                import  err_raise

time_date_set
                ldb     ,x
                cmpb    #8
                bne     ds_err
                ldx     1,x                     ; 本体
                pshs    x
                bsr     ds_pair                 ; 年
                bcs     ds_err_x
                pshs    b                       ; 0,s 年、1,s 本体
                leax    1,x                     ; 区切り
                bsr     ds_pair                 ; 月
                bcs     ds_err_y
                tstb
                beq     ds_err_y
                cmpb    #12
                bhi     ds_err_y
                pshs    b                       ; 0,s 月、1,s 年、2,s 本体
                leax    1,x
                bsr     ds_pair                 ; 日
                bcs     ds_err_m
                tstb
                beq     ds_err_m
                leay    ds_days,pcr
                lda     ,s
                lda     a,y                     ; その月の日数 (表は 1 始まり)
                cmpa    #28
                bne     ds_cmp
                pshs    a
                lda     2,s                     ; 年
                anda    #3
                puls    a
                bne     ds_cmp
                inca                            ; 4 で割り切れる年の 2 月は 29
ds_cmp
                pshs    a
                cmpb    ,s+
                bhi     ds_err_m
                leas    2,s
                puls    x                       ; 本体
                ldy     #WK_DATE
                ldd     ,x                      ; 年
                std     ,y
                ldd     3,x                     ; 月
                std     3,y
                ldd     6,x                     ; 日
                std     6,y
                lda     #'/'
                sta     2,y
                sta     5,y
                rts
ds_err_m
                leas    1,s
ds_err_y
                leas    1,s
ds_err_x
                leas    2,s
ds_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ,X+ の 2 文字を 10 進 2 桁として B に。数字でなければ C = 1。A, CC 破壊
ds_pair
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ds_bad
                ldb     #10
                mul
                lda     ,x+
                suba    #'0'
                cmpa    #10
                bhs     ds_bad
                pshs    a
                addb    ,s+
                andcc   #$FE
                rts
ds_bad
                orcc    #$01
                rts

ds_days
                fcb     0,31,28,31,30,31,30,31,31,30,31,30,31

                end
