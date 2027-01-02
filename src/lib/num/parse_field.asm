; INPUT の数値項目の読取り (実数 1 つ)
;
; 終端 $00 のバッファの X の位置から、前後の空白を飛ばして数を 1 つ num_parse で読む。区切りは `,` と `:`
; (int_parse_field と同じ規則)。参照モデルは src/compiler/float/decimal.ts の parseField。
;   - `1E2`、`&H10`、`-&H10`、`1D2`、`+.5`、`.`、`-`、`1E+`、`1#` を受け付ける (`.` や `-` だけは 0)
;   - `1 2`、`- 5`、`1E 2` も受け付ける (桁の間の空白は num_parse が読み飛ばす)
;   - `1.2.3`、`--5`、`1e2`、`1E3D`、`&Hff`、`+&H10`、`1.5#!`、`&` だけ、空の項目は形式の誤り
;   - 桁あふれ (`1E99`、`&HFFFFF`) は範囲外 (7T-BASIC 3.1 は Overflow エラーにする)
; 入口: X = 読取り位置 (終端 $00 があること)
; 出口: 成功は Z = 1、FAC = 値 (num_parse の出口と同じ。単精度で指数が 0 のときは丸めていない)、A = 型 (0 単精度 / 1 倍精度)、
;       X = 区切りの次 (C = 1。項目が続く) または終端 $00 の位置 (C = 0。項目は終わり)。
;       失敗は Z = 0、A = 0 (形式の誤り) または A = ERR_OVERFLOW (範囲外)、B, X 不定、FAC 不定。
;       B, CC 破壊。Y, U 保存
; 持ち越し: 項目の先頭をスタックに置いて num_parse (B, Y, CC 破壊。U 保存) をまたぎ、戻った型をスタックに置いて pf_skip をまたぐ

                include "ABI.inc"

                section num_parse_field
                export  num_parse_field
                import  num_parse

num_parse_field
                pshs    y
                bsr     pf_skip
                tsta
                beq     pf_fail
                cmpa    #','
                beq     pf_fail
                cmpa    #':'
                beq     pf_fail
                pshs    x                       ; 0,s = 項目の先頭
; 終端までの長さ (255 で止める)
                tfr     x,y
                clrb
pf_len
                tst     ,y+
                beq     pf_len_e
                incb
                cmpb    #255
                bne     pf_len
pf_len_e
                lbsr    num_parse               ; Z = 1 読めた、C = 1 桁あふれ
                bcs     pf_ovf
                bne     pf_fail2
                pshs    a                       ; 0,s = 型、1,s = 項目の先頭
; `&` だけ (次の 1 文字を読み飛ばす形で何も読まなかった) は読めないものとする
                ldy     1,s
                lda     ,y
                cmpa    #'&'
                bne     pf_after
                leay    1,y
                pshs    y
                cmpx    ,s++
                beq     pf_fail3
pf_after
                bsr     pf_skip
                tsta
                beq     pf_end
                cmpa    #','
                beq     pf_sep
                cmpa    #':'
                bne     pf_fail3
pf_sep
                leax    1,x
                puls    a
                leas    2,s
                orcc    #$05                    ; Z = 1、C = 1 (項目が続く)
                puls    y,pc
pf_end
                puls    a
                leas    2,s
                andcc   #$FE                    ; C = 0 (終端)
                orcc    #$04                    ; Z = 1
                puls    y,pc
pf_ovf
                leas    2,s
                lda     #ERR_OVERFLOW
                andcc   #$FB
                puls    y,pc
pf_fail3
                leas    1,s
pf_fail2
                leas    2,s
pf_fail
                clra
                andcc   #$FB                    ; Z = 0
                puls    y,pc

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
