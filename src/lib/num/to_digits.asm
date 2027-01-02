; 実数を有効桁の 10 進の桁列へ
;
; FAC の絶対値を有効 B 桁 (単精度 6、倍精度 16) の 10 進の桁列 d₁…d_B (ASCII、末尾の 0 も含む) と
; 10 進の指数 p (値 ≈ 0.d₁…d_B × 10^p) にする。符号は見ない (FAC_SGN は呼び出し側が見る)。
; 単精度 (B = 6) は FAC_M の上位 3 B、倍精度 (B = 16) は 7 B を使う。参照モデルは
; src/compiler/float/decimal.ts の toDigits (1 文字も違わないこと):
;   単精度: v を 10 万以上にする ×10 の回数 s が 0〜6 で v × 10^s が 100 万未満なら v × 10^s を正確に求め、7 桁へ丸めて
;     から 6 桁へ丸める (どちらも端数 0.5 は上へ)。s が 7 以上なら ×10 を 1 回ずつ 24 ビットへ丸めながら行う。100 万以上なら
;     ÷10 を 1 回ずつ 24 ビットへ丸めながら行う。この 2 つは最後に整数へ丸める (端数 0.5 は上へ)。
;     100 万になったら 10 万にして p を 1 上げる。
;   倍精度: 正確な値 × 10^(16−p) を整数へ丸める (端数 0.5 は上へ)。p は指数から見当を付け、桁数が
;     16 桁にならなければ p を 1 ずらして求め直す。
; 値 0 (FAC_EXP = 0) は桁がすべて '0' で p = 0。
; 入口: FAC、B = 6 か 16
; 出口: WK_NUMBUF+ND_OFS から B 桁、A = p (符号付き)、X = 桁列の先頭 (WK_NUMBUF+ND_OFS)。
;       B, Y, CC 破壊。U 保存。FAC (FAC_EXP、FAC_M) は保存 (中で num_wround が FAC_M を使うので退避して戻す)
; 持ち越し: 作業はすべてスタックの枠 (num_big_mul10・num_big_div10・num_wround は X, Y を保存し、
;   呼び出し側のスタックを触らない)。枠の先頭は Y で指し、下位ルーチンをまたいで持ち越す。

                include "ABI.inc"

                section num_to_digits
                export  num_to_digits
                import  num_big_mul10
                import  num_big_div10
                import  num_wround

ND_OFS          equ     32                      ; 桁列の置き場 (WK_NUMBUF の中のオフセット)

; ---- 単精度の枠 (Y から) ----
sd_w            equ     0                       ; 6B 値の整数部 W (値 = W × 2^s)
sd_t            equ     6                       ; 6B 作業
sd_s            equ     12                      ; 2B s (符号付き)
sd_p            equ     14                      ; 1B ×10 の回数 − ÷10 の回数
sd_one          equ     15                      ; 1B 正確に掛けたら 1 (7 桁を経て丸める)
sd_cnt          equ     16                      ; 1B 数え
sd_stk          equ     17                      ; 1B sd_shr で落ちたビットの印。最後は桁の数え
sd_fac          equ     18                      ; 8B FAC の退避
sd_size         equ     26

; ---- 倍精度の枠 (Y から) ----
dd_buf          equ     0                       ; 44B 多倍長の整数 (右詰め。最下位が dd_buf+43)
DD_BUFLEN       equ     44
dd_start        equ     44                      ; 1B 先頭の位置 (0〜43)
dd_k            equ     45                      ; 1B 10 の指数 k (符号付き)
dd_sh           equ     46                      ; 2B 2 の指数 (符号付き)
dd_p            equ     48                      ; 1B p
dd_try          equ     49                      ; 1B 求め直しの回数
dd_cnt          equ     50                      ; 1B 数え
dd_fac          equ     51                      ; 8B FAC の退避
dd_size         equ     59

num_to_digits
                tst     <FAC_EXP
                bne     nd_nz
; 0: 桁はすべて '0'
                ldx     #WK_NUMBUF+ND_OFS
                lda     #'0'
nd_z
                sta     ,x+
                decb
                bne     nd_z
                ldx     #WK_NUMBUF+ND_OFS
                clra
                rts
nd_nz
                cmpb    #6
                lbne    nd_dbl

; =====================================================================
; 単精度
; =====================================================================
                leas    -sd_size,s
                tfr     s,y
                ldx     #WK_FAC
; FAC の退避
                ldb     #8
nd_sv
                lda     ,x+
                sta     sd_fac,y
                leay    1,y
                decb
                bne     nd_sv
                leay    -8,y
                bsr     sd_load                 ; W = FAC の仮数、s = E − 152
                clr     sd_p,y
                clr     sd_one,y
; 0〜6 回の ×10 で 10 万に届くか (届けばその値をそのまま使う)
sd_cnt_l
                lbsr    sd_cls                  ; A = 0 (10 万未満) / 1 / 2 (100 万以上)
                tsta
                bne     sd_cnt_d
                lda     sd_p,y
                cmpa    #6
                beq     sd_step                 ; 7 回以上要る
                leax    sd_w,y
                ldb     #6
                lbsr    num_big_mul10           ; 44 ビットに収まるのであふれない
                inc     sd_p,y
                bra     sd_cnt_l
sd_cnt_d
                cmpa    #2
                beq     sd_div                  ; 100 万以上 (×10 をしていない)
                inc     sd_one,y                ; 正確に掛けた
                leax    sd_w,y
                ldb     #6
                lbsr    num_big_mul10           ; 48 ビットに収まるのであふれない (7 桁へ丸めるため)
                lbra    sd_round
; ×10 を 1 回ずつ 24 ビットへ丸めながら
sd_step
                bsr     sd_load
                clr     sd_p,y
sd_step_l
                lbsr    sd_cls
                tsta
                bne     sd_div
                leax    sd_w,y
                ldb     #6
                lbsr    num_big_mul10
                lbsr    sd_r24
                inc     sd_p,y
                bra     sd_step_l
; 100 万以上なら ÷10 を 1 回ずつ 24 ビットへ丸めながら (W は下位 3 B の 24 ビット)
sd_div
                lbsr    sd_cls
                cmpa    #2
                lbne    sd_round
                lbsr    sd_shl8                 ; W を 8 ビット左へ (商に 25 ビット以上を残す)
                ldd     sd_s,y
                subd    #8
                std     sd_s,y
                leax    sd_w,y
                ldb     #6
                lbsr    num_big_div10
                lbsr    sd_r24
                dec     sd_p,y
                bra     sd_div

; ---- W = FAC の仮数 (24 ビット)、s = FAC_EXP − 128 − 24 ----
sd_load
                clra
                clrb
                std     sd_w,y
                sta     sd_w+2,y
                lda     sd_fac+1,y              ; 退避した FAC_M (枠から読む。FAC_M は num_wround で変わる)
                sta     sd_w+3,y
                ldd     sd_fac+2,y
                std     sd_w+4,y
                ldb     sd_fac,y                ; FAC_EXP
                clra
                subd    #152
                std     sd_s,y
                rts

; ---- W を 8 ビット左へ (W[0] は 0 の前提) ----
sd_shl8
                ldd     sd_w+1,y
                std     sd_w,y
                ldd     sd_w+3,y
                std     sd_w+2,y
                lda     sd_w+5,y
                sta     sd_w+4,y
                clr     sd_w+5,y
                rts

; ---- W を 24 ビットへ丸める: W = 丸めた仮数、s += L − 24 ----
sd_r24
                leax    sd_w,y
                ldb     #6
                lda     #3
                lbsr    num_wround              ; FAC_M[0..2]、D = L
                subd    #24
                addd    sd_s,y
                std     sd_s,y
                clra
                clrb
                std     sd_w,y
                sta     sd_w+2,y
                lda     <FAC_M
                sta     sd_w+3,y
                ldd     <FAC_M+1
                std     sd_w+4,y
                rts

; ---- 値 W × 2^s の整数部の区分: A = 0 (10 万未満)、1、2 (100 万以上) ----
; T = W を −s ビット右へ (s ≥ 0 なら 2)。T の上位 3 B が 0 でなければ 2
sd_cls
                ldd     sd_s,y
                bmi     sc_neg
                lda     #2
                rts
sc_neg
; 先に W のビット数 + s で大まかに分ける (17〜20 ビットのときだけ正確に比べる)
                leax    sd_w,y
                ldb     #48
sc_bl
                lda     ,x+
                bne     sc_bl1
                subb    #8
                bne     sc_bl
                clra                            ; W = 0 (起きない)
                rts
sc_bl1
                tsta
                bmi     sc_bl2
                decb
                lsla
                bra     sc_bl1
sc_bl2
                clra                            ; D = W のビット数
                addd    sd_s,y                  ; D = 値のビット数
                cmpd    #16
                bgt     sc_bl3
                clra
                rts
sc_bl3
                cmpd    #21
                blt     sc_exact
                lda     #2
                rts
sc_exact
                ldd     sd_s,y
                coma
                comb
                addd    #1                      ; D = −s
                cmpd    #48
                blo     sc_sh
                clra                            ; 2^48 で割れば 0
                rts
sc_sh
                lbsr    sd_wtot
                lbsr    sd_shr                  ; T を B ビット右へ (粘着は捨てる)
                lda     sd_t,y
                ora     sd_t+1,y
                ora     sd_t+2,y
                beq     sc_low
                lda     #2
                rts
sc_low
                ldd     sd_t+3,y
                cmpd    #$0186                  ; 100000 = $0186A0
                blo     sc_0
                bhi     sc_ge5
                lda     sd_t+5,y
                cmpa    #$A0
                blo     sc_0
sc_ge5
                ldd     sd_t+3,y
                cmpd    #$0F42                  ; 1000000 = $0F4240
                blo     sc_1
                bhi     sc_2
                lda     sd_t+5,y
                cmpa    #$40
                blo     sc_1
sc_2
                lda     #2
                rts
sc_1
                lda     #1
                rts
sc_0
                clra
                rts

; ---- T = W ----
sd_wtot
                pshs    b
                ldd     sd_w,y
                std     sd_t,y
                ldd     sd_w+2,y
                std     sd_t+2,y
                ldd     sd_w+4,y
                std     sd_t+4,y
                puls    b,pc

; ---- T を B ビット (0〜47) 右へ。落ちたビットを sd_stk に残す (1 ビットずらしたときは、落ちたビットが 1 なら sd_stk が 1 増える) ----
sd_shr
                pshs    b
sr_byte
                ldb     ,s
                cmpb    #8
                blo     sr_bit
                subb    #8
                stb     ,s
                lda     sd_t+5,y
                ora     sd_stk,y
                sta     sd_stk,y
                ldd     sd_t+3,y
                std     sd_t+4,y
                ldd     sd_t+1,y
                std     sd_t+2,y
                lda     sd_t,y
                sta     sd_t+1,y
                clr     sd_t,y
                bra     sr_byte
sr_bit
                tst     ,s
                beq     sr_done
                lsr     sd_t,y
                ror     sd_t+1,y
                ror     sd_t+2,y
                ror     sd_t+3,y
                ror     sd_t+4,y
                ror     sd_t+5,y
                bcc     sr_nc
                inc     sd_stk,y
sr_nc
                dec     ,s
                bra     sr_bit
sr_done
                puls    b,pc

; ---- 整数へ丸めて 6 桁に ----
sd_round
                ldd     sd_s,y
                coma
                comb
                addd    #1                      ; D = −s (1 以上)
                decb                            ; 端数の最上位ビットの手前まで
                clr     sd_stk,y
                lbsr    sd_wtot
                lbsr    sd_shr
                ldb     #1
                clr     sd_stk,y
                lbsr    sd_shr                  ; 最後の 1 ビット (落ちたら sd_stk = 1 = 端数 0.5 以上)
                tst     sd_stk,y
                beq     sd_rn_done
                inc     sd_t+5,y
                bne     sd_rn_done
                inc     sd_t+4,y
                bne     sd_rn_done
                inc     sd_t+3,y
sd_rn_done
                tst     sd_one,y
                beq     sd_rn_six
; 7 桁を 6 桁へ: (T + 5) ÷ 10
                ldd     sd_t+4,y
                addd    #5
                std     sd_t+4,y
                bcc     sd_rn_d10
                inc     sd_t+3,y
sd_rn_d10
                leax    sd_t,y
                ldb     #6
                lbsr    num_big_div10
sd_rn_six
                lda     #6
                suba    sd_p,y
                sta     sd_cnt,y                ; sd_cnt = 10 進の指数
                ldd     sd_t+3,y
                cmpd    #$0F42
                blo     sd_dig
                lda     sd_t+5,y
                cmpa    #$40
                blo     sd_dig
                ldd     #$0186                  ; 100 万 → 10 万、指数 + 1
                std     sd_t+3,y
                lda     #$A0
                sta     sd_t+5,y
                inc     sd_cnt,y
sd_dig
; 10^5〜10^0 を引ける回数を数えて 6 桁にする
                pshs    u
                leau    sd_pow,pcr
                ldx     #WK_NUMBUF+ND_OFS
                ldb     #6
                stb     sd_stk,y                ; 桁の数え (落ちたビットの印はもう使わない)
sd_dig_l
                lda     #'0'-1
                pshs    a
sd_dig_s
                inc     ,s
                ldd     sd_t+4,y
                subd    1,u
                std     sd_t+4,y
                lda     sd_t+3,y
                sbca    ,u
                sta     sd_t+3,y
                bcc     sd_dig_s
                ldd     sd_t+4,y
                addd    1,u
                std     sd_t+4,y
                lda     sd_t+3,y
                adca    ,u
                sta     sd_t+3,y
                puls    a
                sta     ,x+
                leau    3,u
                dec     sd_stk,y
                bne     sd_dig_l
                puls    u
; FAC を戻す
                ldx     #WK_FAC
                ldb     #8
sd_rs
                lda     sd_fac,y
                sta     ,x+
                leay    1,y
                decb
                bne     sd_rs
                leay    -8,y
                lda     sd_cnt,y
                ldx     #WK_NUMBUF+ND_OFS
                leas    sd_size,s
                rts

; =====================================================================
; 倍精度
; =====================================================================
nd_dbl
                leas    -dd_size,s
                tfr     s,y
                ldx     #WK_FAC
                ldb     #8
dd_sv
                lda     ,x+
                sta     dd_fac,y
                leay    1,y
                decb
                bne     dd_sv
                leay    -8,y
; p の見当: floor((E − 129) × 77 / 256) + 1
; (E − 129) × 77 を符号付きで: |x| × 77 を求めて符号を戻す (上位バイトが 256 で割った床)
                ldb     dd_fac,y
                clra
                subd    #129
                bpl     dp_pos
                coma
                comb
                addd    #1                      ; D = |x| (128 以下)
                lda     #77
                mul
                coma
                comb
                addd    #1
                bra     dp_mul
dp_pos
                lda     #77
                mul
dp_mul
                inca                            ; 上位バイト (算術的に 256 で割った値) + 1
                sta     dd_p,y
                clr     dd_try,y
dd_again
                lbsr    dd_scale                ; dd_buf = round(v × 10^(16−p))
; 結果が 10^15 以上 10^16 未満か
                lbsr    dd_cmp16                ; A = 0 (10^15 未満) / 1 / 2 (10^16 以上)
                cmpa    #1
                beq     dd_ok
                inc     dd_try,y
                ldb     dd_try,y
                cmpb    #4
                bhs     dd_ok                   ; (起きない。念のため止める)
                cmpa    #2
                beq     dd_up
                dec     dd_p,y
                bra     dd_again
dd_up
                inc     dd_p,y
                bra     dd_again
dd_ok
; 下位 8 B から 10^15〜10^0 を引ける回数を数えて 16 桁にする
                pshs    u
                leau    dd_pow,pcr
                ldx     #WK_NUMBUF+ND_OFS
                lda     #16
                sta     dd_cnt,y
dd_dig_l
                lda     #'0'-1
                sta     ,x
dd_dig_s
                inc     ,x
                pshs    x
                leax    dd_buf+DD_BUFLEN,y
                leau    8,u
                ldb     #8
                andcc   #$FE
dd_sub
                lda     ,-x
                sbca    ,-u
                sta     ,x
                decb
                bne     dd_sub
                puls    x
                bcc     dd_dig_s
                pshs    x
                leax    dd_buf+DD_BUFLEN,y
                leau    8,u
                ldb     #8
                andcc   #$FE
dd_add
                lda     ,-x
                adca    ,-u
                sta     ,x
                decb
                bne     dd_add
                puls    x
                leax    1,x
                leau    8,u
                dec     dd_cnt,y
                bne     dd_dig_l
                puls    u
                ldx     #WK_FAC
                ldb     #8
dd_rs
                lda     dd_fac,y
                sta     ,x+
                leay    1,y
                decb
                bne     dd_rs
                leay    -8,y
                lda     dd_p,y
                ldx     #WK_NUMBUF+ND_OFS
                leas    dd_size,s
                rts

; ---- dd_buf = floor((floor(v × 2 × 10^k) + 1) / 2)、k = 16 − p ----
; v × 2 × 10^k = M × 2^(E − 128 − 55) × 10^k (M は 56 ビットの仮数)
dd_scale
                leax    dd_buf,y
                ldb     #DD_BUFLEN
dsc_clr
                clr     ,x+
                decb
                bne     dsc_clr
                ldd     dd_fac+1,y
                std     dd_buf+DD_BUFLEN-7,y
                ldd     dd_fac+3,y
                std     dd_buf+DD_BUFLEN-5,y
                ldd     dd_fac+5,y
                std     dd_buf+DD_BUFLEN-3,y
                lda     dd_fac+7,y
                sta     dd_buf+DD_BUFLEN-1,y
                lda     #DD_BUFLEN-7
                sta     dd_start,y
                lda     #16
                suba    dd_p,y
                sta     dd_k,y
                ldb     dd_fac,y
                clra
                subd    #128+55
                std     dd_sh,y                 ; E − 183 (符号付き。−182〜72)
                tst     dd_k,y
                bmi     dsc_kneg
; k ≥ 0: ×10 を k 回 → 2^sh
                lda     dd_k,y
                sta     dd_cnt,y
dsc_ml
                tst     dd_cnt,y
                beq     dsc_m_done
                lbsr    dd_mul10
                dec     dd_cnt,y
                bra     dsc_ml
dsc_m_done
                lbsr    dd_shift
                bra     dsc_half
; k < 0: 2^sh → ÷10 を −k 回
dsc_kneg
                lbsr    dd_shift
                lda     dd_k,y
                nega
                sta     dd_cnt,y
dsc_dl
                lda     dd_start,y
                ldb     #DD_BUFLEN
                pshs    a
                subb    ,s+                     ; B = 長さ
                leax    dd_buf,y
                lda     dd_start,y
                leax    a,x
                lbsr    num_big_div10
                dec     dd_cnt,y
                bne     dsc_dl
; (T + 1) / 2
dsc_half
                leax    dd_buf+DD_BUFLEN,y
                ldb     #DD_BUFLEN
                orcc    #$01
dsc_inc
                lda     ,-x
                adca    #0
                sta     ,x
                decb
                bne     dsc_inc
                lbsr    dd_shr1
                rts

; ---- dd_buf を 10 倍 (先頭を必要なら 1 つ前へ) ----
dd_mul10
                leax    dd_buf,y
                lda     dd_start,y
                leax    a,x
                ldb     #DD_BUFLEN
                pshs    a
                subb    ,s+
                lbsr    num_big_mul10
                tsta
                beq     dm_r
                sta     ,-x
                dec     dd_start,y
dm_r
                rts

; ---- dd_buf を 2^sh 倍 (sh < 0 なら切り捨てで右へ) ----
dd_shift
                ldd     dd_sh,y
                bmi     ds_right
ds_lbyte
                cmpb    #8
                blo     ds_lbit
                pshs    b
                lbsr    dd_shl8
                puls    b
                subb    #8
                bra     ds_lbyte
ds_lbit
                tstb
                beq     ds_r
                pshs    b
                lbsr    dd_shl1
                puls    b
                decb
                bra     ds_lbit
ds_right
                coma
                comb
                addd    #1                      ; B = 右へずらすビット数 (182 以下)
ds_rbyte
                cmpb    #8
                blo     ds_rbit
                pshs    b
                lbsr    dd_shr8
                puls    b
                subb    #8
                bra     ds_rbyte
ds_rbit
                tstb
                beq     ds_r
                pshs    b
                lbsr    dd_shr1
                puls    b
                decb
                bra     ds_rbit
ds_r
                rts

; ---- dd_buf を 8 ビット左へ (先頭を 1 つ前へ) ----
dd_shl8
                leax    dd_buf,y
                lda     dd_start,y
                leax    a,x                     ; X = 先頭
                ldb     #DD_BUFLEN
                pshs    a
                subb    ,s+                     ; B = 長さ
dl8_l
                lda     ,x
                sta     -1,x
                leax    1,x
                decb
                bne     dl8_l
                clr     -1,x
                dec     dd_start,y
                rts

; ---- dd_buf を 8 ビット右へ (最下位を捨てる) ----
dd_shr8
                leax    dd_buf+DD_BUFLEN-1,y
                ldb     #DD_BUFLEN-1
dr8_l
                lda     ,-x
                sta     1,x
                decb
                bne     dr8_l
                clr     ,x
                lda     dd_start,y
                cmpa    #DD_BUFLEN-1
                bhs     dr8_r
                inc     dd_start,y
dr8_r
                rts

; ---- dd_buf を 1 ビット左へ (あふれる前に先頭を 1 つ前へ) ----
dd_shl1
                leax    dd_buf,y
                lda     dd_start,y
                leax    a,x
                tst     ,x
                bpl     dl1_go
                dec     dd_start,y              ; 最上位ビットが 1 なら 1 バイト広げる (前のバイトは 0)
dl1_go
                leax    dd_buf+DD_BUFLEN,y
                ldb     #DD_BUFLEN
                andcc   #$FE
dl1_l
                rol     ,-x
                decb
                bne     dl1_l
                rts

; ---- dd_buf を 1 ビット右へ (切り捨て) ----
dd_shr1
                leax    dd_buf,y
                ldb     #DD_BUFLEN
                andcc   #$FE
dr1_l
                ror     ,x+
                decb
                bne     dr1_l
                rts

; ---- dd_buf の値の区分: A = 0 (10^15 未満)、1、2 (10^16 以上) ----
dd_cmp16
                pshs    u
                leax    dd_buf,y
                ldb     #DD_BUFLEN-8
dc_hi
                tst     ,x+
                bne     dc_2
                decb
                bne     dc_hi
                leau    dd_c16,pcr
                bsr     dd_cmp8
                bhs     dc_2
                leax    dd_buf+DD_BUFLEN-8,y
                leau    dd_c15,pcr
                bsr     dd_cmp8
                blo     dc_0
                lda     #1
                puls    u,pc
dc_2
                lda     #2
                puls    u,pc
dc_0
                clra
                puls    u,pc

; [X] (8 B) と [U] (8 B) を符号なしで比べて CC (C = 1 なら [X] が小さい)。X は進める。U は保存
dd_cmp8
                pshs    u
                ldb     #8
dc8_l
                lda     ,x+
                cmpa    ,u+
                bne     dc8_r
                decb
                bne     dc8_l
dc8_r
                puls    u,pc

sd_pow          fcb     $01,$86,$A0,$00,$27,$10,$00,$03,$E8,$00,$00,$64,$00,$00,$0A,$00,$00,$01
dd_pow          fcb     $00,$03,$8D,$7E,$A4,$C6,$80,$00 ; 10^15
                fcb     $00,$00,$5A,$F3,$10,$7A,$40,$00 ; 10^14
                fcb     $00,$00,$09,$18,$4E,$72,$A0,$00 ; 10^13
                fcb     $00,$00,$00,$E8,$D4,$A5,$10,$00 ; 10^12
                fcb     $00,$00,$00,$17,$48,$76,$E8,$00 ; 10^11
                fcb     $00,$00,$00,$02,$54,$0B,$E4,$00 ; 10^10
                fcb     $00,$00,$00,$00,$3B,$9A,$CA,$00 ; 10^9
                fcb     $00,$00,$00,$00,$05,$F5,$E1,$00 ; 10^8
                fcb     $00,$00,$00,$00,$00,$98,$96,$80 ; 10^7
                fcb     $00,$00,$00,$00,$00,$0F,$42,$40 ; 10^6
                fcb     $00,$00,$00,$00,$00,$01,$86,$A0 ; 10^5
                fcb     $00,$00,$00,$00,$00,$00,$27,$10 ; 10^4
                fcb     $00,$00,$00,$00,$00,$00,$03,$E8 ; 10^3
                fcb     $00,$00,$00,$00,$00,$00,$00,$64 ; 10^2
                fcb     $00,$00,$00,$00,$00,$00,$00,$0A ; 10^1
                fcb     $00,$00,$00,$00,$00,$00,$00,$01 ; 10^0
dd_c16          fcb     $00,$23,$86,$F2,$6F,$C1,$00,$00 ; 10^16
dd_c15          fcb     $00,$03,$8D,$7E,$A4,$C6,$80,$00 ; 10^15

                end
