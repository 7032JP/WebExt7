; PRINT USING の下位: 書式を次の欄まで進める
;
; WK_USING (書式内の位置。WK_USINGFMT の本体の先頭からのオフセット。上位バイトは常に 0) から、
; 書式制御文字に当たらない文字をそのまま出しながら進み、欄の先頭で止まる。`_` の次の 1 文字は
; ただの文字として出す (書式の最後の `_` は `_` のまま出す)。
; 欄の先頭とみなす並び:
;   `!` / `@` / `&` (空白 0 個以上の後にもう 1 つ `&` がある) / `#` / `**` / `\\` (¥¥) /
;   `+` の後に `#`・`**`・`\\`・`.#` / `.` の後に `#` (小数欄)。
;   ひとつだけの `&`・`*`・`\`・`+` はただの文字。
; 書式の末尾に達したとき:
;   B = 0 (値を当てる欄を探す): 先頭へ戻って続ける。書式全体を見ても欄が無ければ、そこまでの文字を
;     出したうえで Illegal Function Call (5) (`PRINT USING "A";1` は `A` を出して誤り 5、
;     `PRINT USING "";1` も誤り 5)。
;   B = 1 (con_using_end): 末尾で止まる。
; 書式の本体はヒープにあることがあるが、ここでは確保をしないので本体は動かない。
; 入口: B = 0 または 1 / 出口: A = 欄の種類 (0 = 末尾 (B = 1 のときだけ)、1 = `!`、2 = `& &`、3 = `@`、
;       4 = 数値)、WK_USING = 欄の先頭。B, X, Y, CC 破壊。U 保存。WK_COL 更新
; 持ち越し: 種類の判定はスタック上のフラグだけを使う。文字の出力 (con_print_raw: A, B, X, Y 破壊) の後は
;   位置を WK_USING から、本体を WK_USINGFMT から読み直す。

                include "ABI.inc"

                section con_using_scan
                export  con_using_scan
                import  con_print_raw
                import  err_raise

us_pos          equ     WK_USING+1              ; 1B 位置 (下位バイト)

con_using_scan
                pshs    b                       ; 1,s = モード
                clra
                tst     <us_pos
                bne     usc_nw
                inca                            ; 先頭から始める → 一巡済みと同じ
usc_nw
                pshs    a                       ; 0,s = 一巡したら 1
usc_loop
                ldx     #WK_USINGFMT
                ldb     <us_pos
                cmpb    ,x
                blo     usc_in
                tst     1,s
                bne     usc_end                 ; con_using_end は末尾で止まる
                tst     ,s
                bne     usc_err                 ; 一巡しても欄が無い
                inc     ,s
                clr     <us_pos                 ; 先頭へ戻る
                bra     usc_loop
usc_in
                bsr     usc_kind                ; A = 種類、X = 文字の位置
                tsta
                bne     usc_found
                lda     ,x
                cmpa    #'_'
                bne     usc_lit
                ldb     <us_pos
                incb
                ldy     #WK_USINGFMT
                cmpb    ,y
                bhs     usc_lit                 ; 最後の `_` はそのまま
                inc     <us_pos
                leax    1,x                     ; 次の 1 文字をただの文字として出す
usc_lit
                inc     <us_pos
                ldb     #1
                lbsr    con_print_raw
                bra     usc_loop
usc_found
                leas    2,s
                rts
usc_end
                clra
                leas    2,s
                rts
usc_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; 位置 us_pos の文字が欄の先頭かを調べる
; 出口: A = 種類 (0 = ただの文字)、X = その文字の位置。B, Y, CC 破壊
usc_kind
                ldy     #WK_USINGFMT
                ldx     1,y
                ldb     <us_pos
                abx                             ; X = 文字の位置
                lda     ,y
                suba    <us_pos                 ; A = 残りの文字数 (1 以上)
                pshs    a                       ; 0,s = 残り
                lda     ,x
                cmpa    #'!'
                beq     usk_1
                cmpa    #'@'
                beq     usk_3
                cmpa    #'#'
                beq     usk_4
                cmpa    #'&'
                beq     usk_amp
                cmpa    #'+'
                beq     usk_plus
                cmpa    #'.'
                beq     usk_dot
                tfr     x,y
                bsr     usk_pair                ; `**` / `\\`
                bra     usk_ret
usk_plus
                leay    1,x
                dec     ,s
                beq     usk_0
                lda     ,y
                cmpa    #'#'
                beq     usk_4
                cmpa    #'.'
                bne     usk_plus_p
                ldb     ,s
                cmpb    #2                      ; `+.#` (`"+.##"` は数値欄)
                blo     usk_0
                lda     1,y
                cmpa    #'#'
                beq     usk_4
                bra     usk_0
usk_plus_p
                bsr     usk_pair
                bra     usk_ret
usk_dot
                ldb     ,s
                cmpb    #2
                blo     usk_0
                lda     1,x
                cmpa    #'#'
                beq     usk_4
                bra     usk_0
usk_amp
                leay    1,x
usk_amp_l
                dec     ,s
                beq     usk_0                   ; 閉じる `&` が無い → ただの文字
                lda     ,y+
                cmpa    #'&'
                beq     usk_2
                cmpa    #$20
                beq     usk_amp_l
usk_0
                clra
                bra     usk_ret
usk_1
                lda     #1
                bra     usk_ret
usk_2
                lda     #2
                bra     usk_ret
usk_3
                lda     #3
                bra     usk_ret
usk_4
                lda     #4
usk_ret
                leas    1,s
                rts

; Y の位置から `**` か `\\` (¥¥、$5C $5C) が始まるか。残りの文字数は 2,s (戻り先の上)
; 出口: A = 4 (始まる) / 0。B, CC 破壊。X, Y 保存
usk_pair
                ldb     2,s
                cmpb    #2
                blo     usk_pair_0
                lda     ,y
                cmpa    #'*'
                beq     usk_pair_c
                cmpa    #$5C                    ; ¥
                bne     usk_pair_0
usk_pair_c
                cmpa    1,y
                bne     usk_pair_0
                lda     #4
                rts
usk_pair_0
                clra
                rts

                end
