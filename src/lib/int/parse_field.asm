; INPUT の数値項目の読取り (符号付き 10 進整数 1 つ)
;
; key_input_line が作ったバッファ (終端 $00) の X の位置から、前後の空白を飛ばして
; 符号付き 10 進整数を 1 つ読む。区切りは `,` と `:`。
; 規則:
;   - `+5`、`-6`、` 00012 ` を受け付ける。符号だけ (`-`) は 0 として受け付ける
;   - `1 2`、`12abc`、`1;2`、空の項目は形式の誤り (呼び出し側が err_redo で打ち直させる)
;   - 32767 を超える・-32768 より小さい値は範囲外 (7T-BASIC 3.1 は Overflow エラーにする)
; 入口: X = 読取り位置 (WK_INBUF 内)
; 出口: 成功は Z = 1、D = 値、X = 区切りの次 (C = 1。項目が続く) または終端 $00 の位置 (C = 0。項目は終わり)。
;       失敗は Z = 0、A = 0 (形式の誤り) または A = ERR_OVERFLOW (範囲外)、B, X 不定。
;       Y, U 保存。WK_TMP を一時に使う (他のルーチンは呼ばない)
; 呼び出し側の判定: 最後の項目は C = 0 を、途中の項目は C = 1 を要求する (項目の過不足は打ち直し)
; 持ち越し: なし (下位ルーチンを呼ばない)

                include "ABI.inc"

                section int_parse_field
                export  int_parse_field

pf_val          equ     WK_TMP                  ; 2B 絶対値
pf_neg          equ     WK_TMP+2                ; 1B 負なら 1
pf_ndig         equ     WK_TMP+3                ; 1B 符号と桁の文字数
pf_ovf          equ     WK_TMP+4                ; 1B 桁あふれなら 1
pf_sep          equ     WK_TMP+5                ; 1B 区切りで終わったら 1

int_parse_field
                clra
                clrb
                std     <pf_val
                std     <pf_neg                 ; pf_neg, pf_ndig = 0
                std     <pf_ovf                 ; pf_ovf, pf_sep = 0
                lbsr    pf_skip
                cmpa    #'+'
                beq     pf_sign
                cmpa    #'-'
                bne     pf_digits
                inc     <pf_neg
pf_sign
                leax    1,x
                inc     <pf_ndig                ; 符号だけでも 0 として受け付ける (7T-BASIC 3.1 と同じ)
pf_digits
                lda     ,x
                suba    #'0'
                blo     pf_dend
                cmpa    #9
                bhi     pf_dend
                leax    1,x
                inc     <pf_ndig
                pshs    a                       ; 0,s = 桁の値
                ldd     <pf_val
                cmpd    #3276
                bls     pf_mul
                inc     <pf_ovf                 ; ×10 で 32768 を超える → あふれ (桁は読み飛ばす)
                puls    a
                bra     pf_digits
pf_mul
                lslb
                rola                            ; ×2
                lslb
                rola                            ; ×4
                addd    <pf_val                 ; ×5
                lslb
                rola                            ; ×10
                addb    ,s+
                adca    #0                      ; + 桁
                std     <pf_val
                bra     pf_digits
pf_dend
                tst     <pf_ndig
                beq     pf_fail                 ; 符号も桁も無い
                lbsr    pf_skip
                tsta
                beq     pf_range                ; 終端
                cmpa    #','
                beq     pf_sepc
                cmpa    #':'
                bne     pf_fail                 ; 数字の後に別の文字
pf_sepc
                leax    1,x                     ; 区切りの次へ
                inc     <pf_sep
pf_range
                tst     <pf_ovf
                bne     pf_ovfl
                ldd     <pf_val
                tst     <pf_neg
                bne     pf_negv
                cmpd    #32767
                bhi     pf_ovfl
                bra     pf_ok
pf_negv
                cmpd    #32768
                bhi     pf_ovfl
                coma
                comb
                addd    #1
pf_ok
                tst     <pf_sep
                beq     pf_ok_end
                orcc    #$05                    ; Z = 1、C = 1 (項目が続く)
                rts
pf_ok_end
                andcc   #$FE                    ; C = 0 (終端)
                orcc    #$04                    ; Z = 1
                rts
pf_ovfl
                lda     #ERR_OVERFLOW
                andcc   #$FB                    ; Z = 0
                rts
pf_fail
                clra
                andcc   #$FB                    ; Z = 0
                rts

; 空白を読み飛ばす。出口: A = 現在の文字 (読み進めない)、X = その位置
pf_skip
                lda     ,x
                cmpa    #$20
                bne     pf_skip_r
                leax    1,x
                bra     pf_skip
pf_skip_r
                rts

                end
