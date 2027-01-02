; INPUT の文字列項目の読取り
;
; key_input_line が作ったバッファ (終端 $00) の X の位置から文字列の項目を 1 つ切り出し、WK_STRBUF に
; 組み立ててから str_copy_buf で Y のディスクリプタ (コンパイラが str_tmp_push で取った一時スロット) へ
; 入れる。規則:
;   - 項目の前の空白を飛ばす。区切りは `,` と `:`
;   - 引用符で始まる項目は次の引用符までが値 (引用符は値に入らない。中の `,` `:` も値)。閉じる引用符が
;     無ければ行末まで。引用符の後は空白を飛ばし、区切りか行末が無ければ形式の誤り (打ち直し)
;   - 引用符の無い項目は区切りか行末までで、後ろの空白を落とす (途中の空白は残す)
;   - 空の項目は長さ 0 で成功
; 入口: X = 読取り位置 (WK_INBUF 内)、Y = 置き先ディスクリプタ
; 出口: 成功は Z = 1、X = 区切りの次 (C = 1。項目が続く) または終端 $00 の位置 (C = 0。項目は終わり)。
;       失敗は Z = 0、A = 0 (形式の誤り)、X 不定。A, B, Y 破壊。U 保存。WK_STRBUF を使う
; 呼び出し側の判定: int_parse_field と同じ (最後の項目は C = 0、途中の項目は C = 1 を要求する)
; 持ち越し: 読取り位置 X・区切りの有無・置き先をスタックに置き、str_copy_buf (A, B, Y, CC 破壊) をまたぐ。

                include "ABI.inc"

                section str_parse_field
                export  str_parse_field
                import  str_copy_buf

str_parse_field
                pshs    y                       ; 置き先
                ldy     #WK_STRBUF+1
spf_skip
                lda     ,x
                cmpa    #$20
                bne     spf_first
                leax    1,x
                bra     spf_skip
spf_first
                cmpa    #'"'
                bne     spf_unq
                leax    1,x
spf_q
                lda     ,x
                beq     spf_qend                ; 閉じていない → 行末まで
                leax    1,x
                cmpa    #'"'
                beq     spf_qend
                sta     ,y+
                bra     spf_q
spf_qend
                lda     ,x
                cmpa    #$20
                bne     spf_qsep
                leax    1,x
                bra     spf_qend
spf_qsep
                tsta
                beq     spf_end
                cmpa    #','
                beq     spf_sep
                cmpa    #':'
                beq     spf_sep
                leas    2,s                     ; 引用符の後に別の文字 → 形式の誤り
                clra
                andcc   #$FB                    ; Z = 0
                rts
spf_unq
                lda     ,x
                beq     spf_trim
                cmpa    #','
                beq     spf_trim
                cmpa    #':'
                beq     spf_trim
                sta     ,y+
                leax    1,x
                bra     spf_unq
spf_trim
                cmpy    #WK_STRBUF+1
                beq     spf_tdone
                lda     -1,y
                cmpa    #$20
                bne     spf_tdone
                leay    -1,y                    ; 後ろの空白を落とす
                bra     spf_trim
spf_tdone
                lda     ,x
                beq     spf_end
spf_sep
                leax    1,x                     ; 区切りの次へ
                lda     #1
                bra     spf_store
spf_end
                clra
spf_store
                pshs    x,a                     ; 0,s = 区切りの有無、1,s = 次の位置、3,s = 置き先
                tfr     y,d
                subd    #WK_STRBUF+1            ; B = 長さ
                ldy     #WK_STRBUF
                stb     ,y
                ldx     3,s
                lbsr    str_copy_buf
                puls    a,x
                leas    2,s
                tsta
                beq     spf_ok_end
                orcc    #$05                    ; Z = 1、C = 1 (項目が続く)
                rts
spf_ok_end
                andcc   #$FE                    ; C = 0 (終端)
                orcc    #$04                    ; Z = 1
                rts

                end
