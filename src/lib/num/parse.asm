; 文字列 → 実数 (VAL／INPUT／READ の数の読み取り)
;
; X から B 文字の範囲の先頭から数を 1 つ読み、FAC に置く。参照モデルは
; src/compiler/float/decimal.ts の parseNumber／decimalToFlt (1 ビットも違わないこと)。字句:
;   数   := `-` [`+`] 10 進 (`-` の直後の `&` だけは 8 進・16 進。`-+&` は 0) | `+` 10 進 (`+` の後の `-`・`+`・`&` は読まずに 0)
;           | `&` 8 進・16 進 | 10 進     (`--5`、`+-5`、`-+-5`、`- +5` は 0)
;   10 進 := 桁* [`.` 桁*] [(`E`|`D`) [`+`|`-`] 桁*] [`#`|`!`|`%`]   (英字は大文字だけ)
;   仮数と指数の桁の間と前の空白 (文字コード 32 だけ) は読み飛ばす (`1 2` → 12、` 12` → 12、`- 5` → −5、`1E- 2` → .01)。
;   `E` は空白の後でも読むが、`D` と型宣言子は仮数に空白があると読まない (`1 E2` → 100、`1 D2` → 1)。
;   `E` と指数の符号の間の空白は読まない (`1E - 2` → 1)。
;   `&H` の後は 16 進の桁 (0〜9、A〜F)、`&` の後の 1 文字が `H` 以外ならその 1 文字を飛ばして 8 進の桁。65535 を超えたら桁あふれ
; 型: 指数があれば `E` は単精度、`D` は倍精度。無ければ `#` は倍精度、`!` は単精度、どちらも無ければ有効桁
;   (最初の 0 でない桁から、仮数の最後の桁か最初の空白まで) が 8 桁以上なら倍精度、それ以外は単精度。`&` の形は単精度。
; 値: 仮数の桁を M に積む (単精度は M×10+桁 が 2^32 未満、倍精度は 2^64 未満の間。あふれた後の整数部の桁は指数 +1、
;   小数部の桁は捨てる)。指数 x = 指数部 + あふれた整数部の桁数 − 積んだ小数部の桁数。127 を超えたら桁あふれ、−128 未満なら 0
;   (指数部は 1000 以上になったら積むのをやめる。`1E257` は Overflow、`1E-999` → 0)。
;   単精度: M に 10 を |x| 回掛けるか割り、1 回ごとに 24 ビットへ丸める (x = 0 なら丸めず M のまま。型は単精度で、格納や
;           単精度の表示で丸まる。`A#=VAL("1 2 3 4 5 6 7 8 9")` は 123456789)。2^-127 未満は 0。
;   倍精度: M × 10^x を 56 ビットへ正しく丸める。2^-128 未満は 0。丸めはどちらも最近接 (端数 0.5 は上へ)。
; 入口: X = 本体の先頭、B = 長さ (0〜255)
; 出口: 読めたら Z = 1、C = 0、FAC (FAC_SGN を含む)、A = 型 (0 単精度 / 1 倍精度)、X = 読み終えた位置
;       (符号だけ・`.` だけ・`&H` だけも 0 として読めたことにする)。
;       数として 1 文字も読めなければ Z = 0、C = 0、FAC = 0、A = 0、X = 入口の X。
;       桁あふれ (上限 約 1.7E38 を超える、`&` の形が 65535 を超える) は C = 1、A = ERR_OVERFLOW (err_raise は
;       呼ばない。呼び出し側 str_val_num・num_parse_field が扱う)。
;       B, Y, CC 破壊。U 保存
; 持ち越し: 作業はスタックの枠 (Y で指す。U は入口で積んで出口で戻す)。num_big_mul10・num_big_div10・num_wround は X, Y を保存し、
;   呼び出し側のスタックを触らない。

                include "ABI.inc"

                section num_parse
                export  num_parse
                import  num_big_mul10
                import  num_big_div10
                import  num_wround

; 枠 (Y から)
np_end          equ     0                       ; 2B 範囲の終わり (最後の文字の次)
np_start        equ     2                       ; 2B 入口の X
np_ms           equ     4                       ; 2B 仮数の先頭
np_me           equ     6                       ; 2B 仮数の終わり
np_pos          equ     8                       ; 2B 読み終えた位置
np_neg          equ     10                      ; 1B 負なら $FF
np_type         equ     11                      ; 1B 0 単精度 / 1 倍精度
np_any          equ     12                      ; 1B 仮数に桁か `.` があれば 1
np_sig          equ     13                      ; 1B 有効桁 (8 で止める)
np_ex           equ     14                      ; 2B 指数部 (符号付き)
np_full         equ     16                      ; 1B 積むのをやめたら 1
np_frac         equ     17                      ; 1B 小数部に入ったら 1
np_cnt          equ     18                      ; 1B 数え
np_ok           equ     19                      ; 1B 読めたら 1
np_s            equ     20                      ; 2B 2 の指数 (符号付き)
np_e            equ     22                      ; 2B FAC_EXP の候補
np_m            equ     24                      ; 9B 仮数 M (np_m+1〜+8 の 8 B。np_m は 0)
np_t            equ     33                      ; 9B 試しに積む
np_w            equ     42                      ; 10B 単精度の段の作業
np_bb           equ     52                      ; 48B 倍精度の作業 (右詰め)
NP_BBLEN        equ     48
np_bst          equ     100                     ; 1B np_bb の先頭の位置
np_x            equ     101                     ; 1B 指数 x (−128〜127)
np_xw           equ     102                     ; 2B 指数 x を求める途中 (符号付き)
np_sp           equ     104                     ; 1B 仮数に空白があれば 0 でない
np_size         equ     105

num_parse
                pshs    u
                leas    -np_size,s
                tfr     s,y
                stx     np_start,y
                abx
                stx     np_end,y
                ldx     np_start,y
                clra
                clrb
                std     np_neg,y                ; np_neg, np_type
                std     np_any,y                ; np_any, np_sig
                std     np_ex,y
                std     np_full,y               ; np_full, np_frac
                sta     np_ok,y
                sta     np_sp,y
; 先頭の `-` (1 個まで。続く `+` も 1 個まで)
                bsr     np_peek
                cmpa    #'-'
                bne     np_nm
                com     np_neg,y
                inc     np_ok,y
                leax    1,x
                bsr     np_peek
                cmpa    #'+'
                bne     np_amp
                leax    1,x
                bsr     np_peek
                cmpa    #'&'
                lbeq    np_zero_ok
                lbra    np_dec
np_nm
                cmpa    #'+'
                bne     np_amp
                inc     np_ok,y
                leax    1,x
                bsr     np_peek
                cmpa    #'-'
                lbeq    np_zero_ok
                cmpa    #'+'
                lbeq    np_zero_ok
                cmpa    #'&'
                lbeq    np_zero_ok
                lbra    np_dec
np_amp
                cmpa    #'&'
                lbne    np_dec
                lbra    np_and

; X の文字 (範囲の外なら 0)。出口: A。X 保存。CC 破壊
np_peek
                cmpx    np_end,y
                bhs     np_pk0
                lda     ,x
                rts
np_pk0
                clra
                rts

; A が '0'〜'9' なら C = 0 で A = 値、そうでなければ C = 1
np_isdig
                suba    #'0'
                blo     np_isd_n
                cmpa    #10
                bhs     np_isd_n2
                andcc   #$FE
                rts
np_isd_n2
                orcc    #$01
                rts
np_isd_n
                orcc    #$01
                rts

; ---- `&` の形 ----
np_and
                inc     np_ok,y
                leax    1,x
                clra
                clrb
                std     np_t,y                  ; 値 (16 ビット)
                bsr     np_peek
                cmpa    #'H'
                bne     np_oct
                leax    1,x
np_hex_l
                bsr     np_peek
                suba    #'0'
                blo     np_and_v
                cmpa    #9
                bls     np_hex_d
                suba    #'A'-'0'
                blo     np_and_v
                cmpa    #5
                bhi     np_and_v
                adda    #10
np_hex_d
                ldb     np_t,y
                cmpb    #$0F
                lbhi    np_ovf                  ; ×16 で 65535 を超える
                pshs    a
                ldd     np_t,y
                lslb
                rola
                lslb
                rola
                lslb
                rola
                lslb
                rola
                orb     ,s+
                std     np_t,y
                leax    1,x
                bra     np_hex_l
np_oct
                cmpx    np_end,y
                bhs     np_oct_l
                leax    1,x                     ; `&` の次の 1 文字を飛ばす
np_oct_l
                bsr     np_peek
                suba    #'0'
                blo     np_and_v
                cmpa    #7
                bhi     np_and_v
                ldb     np_t,y
                cmpb    #$1F
                lbhi    np_ovf                  ; ×8 で 65535 を超える
                pshs    a
                ldd     np_t,y
                lslb
                rola
                lslb
                rola
                lslb
                rola
                orb     ,s+
                std     np_t,y
                leax    1,x
                bra     np_oct_l
np_and_v
                stx     np_pos,y
                ldd     np_t,y
                lbeq    np_zero_ok
                leax    np_t,y
                ldb     #2
                lda     #3
                lbsr    num_wround              ; D = ビット数
                addd    #128
                stb     <FAC_EXP
                clr     np_type,y
                lbra    np_done_sgn

; ---- 10 進 ----
np_dec
                stx     np_ms,y
                bsr     np_skp
np_int_l
                lbsr    np_peek
                lbsr    np_isdig
                bcs     np_int_e
                inc     np_any,y
                bsr     np_sigc
                leax    1,x
                bsr     np_skp
                bra     np_int_l
np_int_e
                lbsr    np_peek
                cmpa    #'.'
                bne     np_mant_e
                inc     np_any,y
                leax    1,x
                bsr     np_skp
np_frac_l
                lbsr    np_peek
                lbsr    np_isdig
                bcs     np_mant_e
                bsr     np_sigc
                leax    1,x
                bsr     np_skp
                bra     np_frac_l

; 仮数の中の空白を飛ばす
np_skp
                lbsr    np_peek
                cmpa    #' '
                bne     np_skp_r
                inc     np_sp,y
                leax    1,x
                bra     np_skp
np_skp_r
                rts

; 有効桁を数える (A = 桁の値。最初の 0 でない桁から。8 で止める。空白より後ろは数えない)
np_sigc
                tst     np_sp,y
                bne     np_sc_r
                tst     np_sig,y
                bne     np_sc1
                tsta
                beq     np_sc_r
np_sc1
                lda     np_sig,y
                cmpa    #8
                bhs     np_sc_r
                inc     np_sig,y
np_sc_r
                rts

np_mant_e
                stx     np_me,y
                tst     np_any,y
                lbeq    np_noread
                lda     np_sig,y
                cmpa    #8
                blo     np_t1
                inc     np_type,y               ; 8 桁以上は倍精度
np_t1
                lbsr    np_peek
                cmpa    #'E'
                beq     np_expo
                tst     np_sp,y
                lbne    np_conv                 ; 空白の後の `D` と型宣言子は読まない
                cmpa    #'D'
                beq     np_expo
                bsr     np_sfx
                lbra    np_conv
np_expo
                clr     np_type,y
                cmpa    #'E'
                beq     np_ex1
                inc     np_type,y
np_ex1
                leax    1,x
                clr     np_cnt,y                ; 負なら 1
                lbsr    np_peek
                cmpa    #'+'
                beq     np_ex_s
                cmpa    #'-'
                bne     np_ex_l
                inc     np_cnt,y
np_ex_s
                leax    1,x
np_ex_l
                lbsr    np_peek
                cmpa    #' '
                beq     np_ex_n
                lbsr    np_isdig
                bcs     np_ex_e
                tfr     a,b
                sex
                pshs    d                       ; 桁の値
                ldd     np_ex,y
                cmpd    #1000
                bhs     np_ex_k                 ; これ以上は結果が変わらない
                lslb
                rola
                std     np_ex,y                 ; × 2
                lslb
                rola
                lslb
                rola                            ; × 8
                addd    np_ex,y
                addd    ,s
                std     np_ex,y
np_ex_k
                leas    2,s
np_ex_n
                leax    1,x
                bra     np_ex_l
np_ex_e
                tst     np_cnt,y
                beq     np_ex_p
                clra
                clrb
                subd    np_ex,y
                std     np_ex,y
np_ex_p
                lbsr    np_peek
                cmpa    #'#'
                beq     np_ex_sx
                cmpa    #'!'
                beq     np_ex_sx
                cmpa    #'%'
                bne     np_conv
np_ex_sx
                leax    1,x                     ; 指数の後の型宣言子は読むだけ (型は変えない)
                bra     np_conv

; 仮数の後の型宣言子 (A = 文字)
np_sfx
                cmpa    #'#'
                bne     np_sfx1
                lda     #1
                sta     np_type,y
                leax    1,x
                rts
np_sfx1
                cmpa    #'!'
                bne     np_sfx2
                clr     np_type,y
                leax    1,x
                rts
np_sfx2
                cmpa    #'%'
                bne     np_sfx_r
                leax    1,x
np_sfx_r
                rts

; ---- 仮数を積む (2 回目の走査) ----
np_conv
                stx     np_pos,y
                inc     np_ok,y
                leax    np_m,y
                ldb     #18
np_cz
                clr     ,x+                     ; np_m、np_t を 0
                decb
                bne     np_cz
                ldd     np_ex,y
                std     np_xw,y
                ldx     np_ms,y
np_acc_l
                cmpx    np_me,y
                lbhs    np_acc_e
                lda     ,x+
                cmpa    #' '
                beq     np_acc_l
                cmpa    #'.'
                bne     np_acc_d
                inc     np_frac,y
                bra     np_acc_l
np_acc_d
                suba    #'0'
                tst     np_full,y
                bne     np_acc_full
; 試しに T = M × 10 + 桁
                pshs    x,a
                leax    np_m,y
                leau    np_t,y                  ; U は枠の外で戻す
                ldb     #9
np_acc_cp
                lda     ,x+
                sta     ,u+
                decb
                bne     np_acc_cp
                puls    a
                pshs    a
                leax    np_t,y
                ldb     #9
                lbsr    num_big_mul10
                puls    a
                adda    np_t+8,y
                sta     np_t+8,y
                bcc     np_acc_ck
                leax    np_t+8,y
np_acc_c
                inc     ,-x
                beq     np_acc_c
np_acc_ck
; 上限: 単精度は T の上位 5 B、倍精度は上位 1 B が 0
                ldb     #1
                tst     np_type,y
                bne     np_acc_ck1
                ldb     #5
np_acc_ck1
                leax    np_t,y
np_acc_ck2
                tst     ,x+
                bne     np_acc_over
                decb
                bne     np_acc_ck2
                leax    np_t,y
                leau    np_m,y
                ldb     #9
np_acc_cp2
                lda     ,x+
                sta     ,u+
                decb
                bne     np_acc_cp2
                puls    x
                tst     np_frac,y
                lbeq    np_acc_l
                ldd     np_xw,y
                subd    #1                      ; 積んだ小数部の桁
                std     np_xw,y
                lbra    np_acc_l
np_acc_over
                puls    x
                inc     np_full,y
np_acc_full
                tst     np_frac,y
                lbne    np_acc_l
                ldd     np_xw,y
                addd    #1                      ; あふれた整数部の桁
                std     np_xw,y
                lbra    np_acc_l
np_acc_e
; M = 0 なら 0
                leax    np_m+1,y
                ldb     #8
np_mz
                tst     ,x+
                bne     np_mnz
                decb
                bne     np_mz
                lbra    np_zero_t
np_mnz
                ldd     np_xw,y
                cmpd    #127
                lbgt    np_ovf
                cmpd    #-128
                lblt    np_zero_t
                stb     np_x,y
                tst     np_type,y
                lbne    np_dbl

; =====================================================================
; 単精度: 1 回ごとに 24 ビットへ丸める
; =====================================================================
                leax    np_w,y
                clr     ,x+
                clr     ,x+
                leau    np_m+1,y
                ldb     #8
np_s_cp
                lda     ,u+
                sta     ,x+
                decb
                bne     np_s_cp
                clra
                clrb
                std     np_s,y                  ; 値 = W × 2^s
                lda     np_x,y
                bne     np_s_step
; x = 0: 丸めない (型は単精度のまま、値は M。倍精度の場所では M が見える)
                lbra    np_dbl
np_s_step
                tst     np_x,y
                bmi     np_s_div
np_s_mul
                leax    np_w,y
                ldb     #10
                lbsr    num_big_mul10
                bsr     np_s_r24
                lbcs    np_ovf
                dec     np_x,y
                bne     np_s_mul
                lbra    np_s_done
np_s_div
; W を 8 ビットずつ左へ (W[1] が 0 でなくなるまで。W[0] は 0 のまま。商に 25 ビット以上を残す)
                tst     np_w+1,y
                bne     np_s_dv
                leax    np_w,y
                ldb     #9
np_s_sh
                lda     1,x
                sta     ,x+
                decb
                bne     np_s_sh
                clr     ,x
                ldd     np_s,y
                subd    #8
                std     np_s,y
                bra     np_s_div
np_s_dv
                leax    np_w,y
                ldb     #10
                lbsr    num_big_div10
                bsr     np_s_r24
                lda     np_e+1,y
                ldb     np_e,y
                bne     np_s_dz                 ; 上位が 0 でない = 負 (2^-128 未満)
                cmpa    #2
                blo     np_s_dz
                inc     np_x,y
                bne     np_s_div
                bra     np_s_done
np_s_dz
                lbra    np_zero_t

; W を 24 ビットへ丸める: np_e = L + s + 128、W = 丸めた仮数 (下位 3 B)、s = np_e − 152
; 出口: C = 1 なら np_e が 255 を超えた
np_s_r24
                leax    np_w,y
                ldb     #10
                lda     #3
                lbsr    num_wround
                addd    np_s,y
                addd    #128
                std     np_e,y
                subd    #152
                std     np_s,y
                leax    np_w,y
                ldb     #7
np_s_r_z
                clr     ,x+
                decb
                bne     np_s_r_z
                lda     <FAC_M
                sta     ,x+
                ldd     <FAC_M+1
                std     ,x
                ldd     np_e,y
                cmpd    #255
                bgt     np_s_r_ov
                andcc   #$FE
                rts
np_s_r_ov
                orcc    #$01
                rts

np_s_done
                ldd     np_e,y
                cmpd    #255
                lbgt    np_ovf
                cmpd    #2
                lblt    np_zero_t
                stb     <FAC_EXP
                lbra    np_done_sgn

; =====================================================================
; 倍精度: M × 10^x を正しく丸める
; =====================================================================
np_dbl
                leax    np_bb,y
                ldb     #NP_BBLEN
np_d_clr
                clr     ,x+
                decb
                bne     np_d_clr
                lda     np_x,y
                lbmi    np_d_neg
; x ≥ 0
                cmpa    #40
                lbhs    np_ovf                  ; M ≥ 1 なので 10^40 以上は上限を超える
                ldd     np_m+1,y
                std     np_bb+NP_BBLEN-8,y
                ldd     np_m+3,y
                std     np_bb+NP_BBLEN-6,y
                ldd     np_m+5,y
                std     np_bb+NP_BBLEN-4,y
                ldd     np_m+7,y
                std     np_bb+NP_BBLEN-2,y
                lda     #NP_BBLEN-8
                sta     np_bst,y
np_d_ml
                tst     np_x,y
                beq     np_d_round0
                leax    np_bb,y
                lda     np_bst,y
                leax    a,x
                ldb     #NP_BBLEN
                pshs    a
                subb    ,s+
                lbsr    num_big_mul10
                tsta
                beq     np_d_m1
                sta     ,-x
                dec     np_bst,y
np_d_m1
                dec     np_x,y
                bra     np_d_ml
np_d_round0
                clra
                clrb
                std     np_s,y
                bra     np_d_round
; x < 0: M を t バイト左へ (t = −x × 27 / 64 + 9) → ÷10 を −x 回
np_d_neg
                nega
                cmpa    #58
                lbhs    np_zero_t               ; M < 2^64 なので 10^−58 倍は 2^-128 未満
                sta     np_cnt,y
                ldb     #27
                mul
                lslb
                rola
                lslb
                rola                            ; A = −x × 27 / 64
                adda    #9
                pshs    a                       ; t
                ldb     #NP_BBLEN-8
                subb    ,s
                stb     np_bst,y                ; M の置き場 = 48 − 8 − t
                leax    np_bb,y
                abx
                ldd     np_m+1,y
                std     ,x
                ldd     np_m+3,y
                std     2,x
                ldd     np_m+5,y
                std     4,x
                ldd     np_m+7,y
                std     6,x
                puls    b
                clra
                lslb
                rola
                lslb
                rola
                lslb
                rola                            ; D = 8t
                coma
                comb
                addd    #1
                std     np_s,y                  ; 値 = BB × 2^(−8t)
np_d_dl
                leax    np_bb,y
                lda     np_bst,y
                leax    a,x
                ldb     #NP_BBLEN
                pshs    a
                subb    ,s+
                lbsr    num_big_div10
                dec     np_cnt,y
                bne     np_d_dl
np_d_round
                leax    np_bb,y
                lda     np_bst,y
                leax    a,x
                ldb     #NP_BBLEN
                pshs    a
                subb    ,s+
                lda     #7
                lbsr    num_wround              ; D = ビット数
                addd    np_s,y
                addd    #128
                cmpd    #255
                lbgt    np_ovf
                cmpd    #1
                lblt    np_zero_t
                stb     <FAC_EXP
                bra     np_done_sgn

; ---- 結果 ----
np_zero_ok
                stx     np_pos,y
np_zero_t
                clr     <FAC_EXP
                ldx     #FAC_M
                ldb     #7
np_zl
                clr     ,x+
                decb
                bne     np_zl
                clr     <FAC_SGN
                bra     np_ret
np_done_sgn
                lda     np_neg,y
                anda    #$80
                sta     <FAC_SGN
np_ret
                lda     np_type,y
                ldx     np_pos,y
                andcc   #$FE                    ; C = 0
                orcc    #$04                    ; Z = 1 (読めた)
                leas    np_size,s
                puls    u,pc
np_noread
                tst     np_ok,y                 ; 符号だけでも 0 として読めた
                beq     np_nr
                stx     np_pos,y
                bra     np_zero_t
np_nr
                clr     <FAC_EXP
                ldx     #FAC_M
                ldb     #7
np_nrl
                clr     ,x+
                decb
                bne     np_nrl
                clr     <FAC_SGN
                clra
                ldx     np_start,y
                andcc   #$FA                    ; Z = 0、C = 0
                leas    np_size,s
                puls    u,pc
np_ovf
                lda     #ERR_OVERFLOW
                ldx     np_pos,y
                andcc   #$FB
                orcc    #$01                    ; C = 1
                leas    np_size,s
                puls    u,pc

                end
