; 整数乗算 (符号付き 16 ビット × 16 ビット、桁あふれ検出付き、演算子 *)
;
; 32 ビットの符号付き積を求め、上位 16 ビットが下位 16 ビットの符号拡張と一致するかで
; 結果が -32768〜32767 に収まるかを判定する。収まらなければ V = 1 (Overflow の判定は呼び出し側が
; `lbvs` で分岐して err_raise に ERR_OVERFLOW を渡す。本ルーチンは err_raise を呼ばない)。
; 積の求め方: 4 つの 8×8 乗算で符号なし 32 ビット積を作り、被乗数が負なら上位ワードから乗数を、
; 乗数が負なら上位ワードから被乗数を引く (2 の補数の符号なし解釈 a+65536 を a に戻す補正。下位ワードは
; 符号付き・符号なしで同じ)。
; 入口: D = 被乗数、X = 乗数 (いずれも符号付き)
; 出口: D = 積 (下位 16 ビット)、CC の V = 1 なら結果が範囲外 (V = 0 なら収まる)。CC のほかのビットは不定。
;       X, Y, U 保存。DP ワークは触らない
; 持ち越し: なし (下位ルーチンを呼ばない。一時値はすべてスタック上)

                include "ABI.inc"

                section int_smul16
                export  int_smul16

int_smul16
                pshs    d,x                     ; 0,s=ah 1,s=al 2,s=bh 3,s=bl
                leas    -4,s                    ; 0,s〜3,s = 32 ビット積 (上位から)。引数は 4,s〜7,s
                lda     5,s                     ; al
                ldb     7,s                     ; bl
                mul
                std     2,s                     ; al*bl → 下位ワード
                lda     4,s                     ; ah
                ldb     6,s                     ; bh
                mul
                std     0,s                     ; ah*bh → 上位ワード
                lda     4,s                     ; ah
                ldb     7,s                     ; bl
                mul
                addd    1,s                     ; ah*bl → 中央の 2 バイト (1,s〜2,s) に加える
                std     1,s
                bcc     smul_mid1
                inc     0,s                     ; 桁上がりを最上位バイトへ
smul_mid1
                lda     5,s                     ; al
                ldb     6,s                     ; bh
                mul
                addd    1,s                     ; al*bh → 中央の 2 バイトに加える
                std     1,s
                bcc     smul_mid2
                inc     0,s
smul_mid2
                ldd     0,s                     ; 符号なし積の上位ワード
                tst     4,s                     ; 被乗数が負なら上位ワードから乗数を引く
                bpl     smul_sgn1
                subd    6,s
smul_sgn1
                tst     6,s                     ; 乗数が負なら上位ワードから被乗数を引く
                bpl     smul_sgn2
                subd    4,s
smul_sgn2
                std     0,s                     ; 符号付き積の上位ワード
                ldb     2,s
                sex                             ; A = 下位ワードの符号 ($00 か $FF)
                tfr     a,b                     ; D = 下位ワードの符号拡張 ($0000 か $FFFF)
                cmpd    0,s                     ; 上位ワードと一致すれば 16 ビットに収まる
                bne     smul_ovf
                ldd     2,s                     ; D = 積の下位 16 ビット
                andcc   #$FD                    ; V = 0
                leas    6,s                     ; 積の 4 バイトと D の退避分を捨てる
                puls    x,pc
smul_ovf
                ldd     2,s                     ; D = 積の下位 16 ビット (参考値)
                orcc    #$02                    ; V = 1
                leas    6,s                     ; 積の 4 バイトと D の退避分を捨てる
                puls    x,pc

                end
