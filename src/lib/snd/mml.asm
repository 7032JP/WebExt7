; snd 群の下位: MML の 1 項目を読む
;
;   - 高さ: 周期 = sm_tone_tbl[音名] >> (オクターブ − 1)。sm_tone_tbl は O1 の 12 音 (N1〜N12) の周期で、
;     N1〜N96 の 96 個はすべてこの形で再現できる。# と + は半音上、- は半音下で、
;     オクターブの中で回る (O1C- は O1B、O8B# は O8C)。Nn は (n − 1) を 12 で割った商がオクターブ − 1。
;   - 長さ: 全音符 = 4 × 60 ÷ T 秒。タイマー IRQ (2.03 ms) の回数で
;     全音符 W = (118227 + T ÷ 2) ÷ T、音符 = W × 付点の倍率 ÷ L (切り捨て。0 なら 1。切り捨ては
;     7T-BASIC 3.1 で声を時間差で重ねたときの音の重なり方に合わせた)。
;     付点は重ねてよい (1 + 1/2 + 1/4 …)。音名と R の後の数字はその音だけの長さ (Ln は変えない)。
;     Ln の後の `.` と Nn の後の `.` は効かない (読み飛ばす)。
;   - 値域: O 1〜8、L 1〜64、音名と R の長さ 1〜64、T 32〜255、V 0〜15、S 0〜15、N 1〜96、
;     M は 16 ビットで回る (M65536 は 0)。数字が要る項目 (O L T V S M N) に数字が無いと誤り。
;   - 知らない文字 (X、Z、`.` の単独など) は読み飛ばす。空白は snd_play が写すときに除き、小文字は大文字にする。
;   - Vn はエンベロープを解除し、Sn はエンベロープを使う (形状 n)。O・L・T は PLAY 文ごとに
;     O4・L4・T120 に戻り (区切り $01 で戻す)、V・S・M は声ごとに次の PLAY へ持ち越す。
; 声の状態 (LB_VOICE の 1 声 16 B。snd_play、snd_irq と同じ値):
;   VS_PTR 0 (2) 読み位置 (実行時アドレス。終端は $00)、VS_CNT 2 (2) 今の音の残り (IRQ の回数)、
;   VS_OCT 4、VS_LEN 5、VS_TEMPO 6、VS_VOL 7、VS_ENV 8 (bit 7 = エンベロープ、bit 0〜3 = 形状)、
;   VS_MPER 9 (2) エンベロープ周期、VS_WHOLE 11 (2) 全音符の IRQ の回数、VS_WOFF 13 待ち行列の終端の位置
;   (声の LB_PLAY の先頭から)、VS_QCNT 14 (2) 待ち行列のうちまだ始まっていない事象の数。
;   VS_ENV の bit 6 は snd_irq の消音の保留。
; 待ち行列: 声ごとの LB_PLAY (256 B) に、PLAY 文ごとに区切り $01 と MML を続けて置き、$00 で終わる。
;   事象 (音・休符・V・S・M) を 1 つ処理するたびに VS_QCNT を 1 減らす (snd_play が待つのに使う)。
; 音か休符を 1 つ読むまで、高さ・長さ・響きの指定を読み進める。
; 入口: Y = 声の状態 (snd_irq からは LB_VOICE、snd_play の検査からはスタック上の写し)
; 出口: C = 1 なら誤り (読み位置は誤りの項目の後ろ)。C = 0 のとき A = 0 なら終端 (読み位置は終端のまま)、
;   A = 1 なら音か休符で、X = 周期 (休符は 0)、VS_CNT = 長さ (IRQ の回数)。
;   A, B, X, CC 破壊。Y, U 保存。DP のワークは触らない (割込みハンドラから呼ばれるため)
; 持ち越し: 音の高さと長さの作業値をスタックに置き、sm_num・sm_dur・sm_div をまたいで持ち越す。

                include "ABI.inc"

                section snd_mml
                export  snd_mml

SM_MARK         equ     $01                     ; PLAY 文の区切り
SM_WHOLE_T120   equ     985                     ; (118227 + 60) ÷ 120
SM_WHOLE_K_HI   equ     $01                     ; 118227 = 240 秒 ÷ 2.03 ms ($01CDD3)
SM_WHOLE_K_LO   equ     $CDD3

snd_mml
sm_next
                ldx     VS_PTR,y
                lda     ,x
                bne     sm_have
                clra                            ; 終端 (C = 0、A = 0)
                rts
sm_have
                leax    1,x
                stx     VS_PTR,y
                cmpa    #SM_MARK
                lbeq    sm_mark
                cmpa    #'O'
                beq     sm_o
                cmpa    #'L'
                beq     sm_l
                cmpa    #'T'
                beq     sm_t
                cmpa    #'V'
                lbeq    sm_v
                cmpa    #'S'
                lbeq    sm_s
                cmpa    #'M'
                lbeq    sm_m
                cmpa    #'N'
                lbeq    sm_n
                cmpa    #'R'
                lbeq    sm_r
                cmpa    #'A'
                blo     sm_next                 ; 知らない文字は読み飛ばす
                cmpa    #'G'
                lbls    sm_note
                bra     sm_next
; PLAY 文の区切り (snd_play が文ごとに前に置く): O4、L4、T120 に戻す
sm_mark
                lda     #4
                sta     VS_OCT,y
                sta     VS_LEN,y
                lda     #120
                sta     VS_TEMPO,y
                ldd     #SM_WHOLE_T120
                std     VS_WHOLE,y
                lbra    sm_next
; On
sm_o
                lbsr    sm_num
                lbcs    sm_err
                cmpd    #1
                blo     sm_err
                cmpd    #8
                bhi     sm_err
                stb     VS_OCT,y
                bra     sm_next
; Ln (後ろの `.` は効かない。次の周回で読み飛ばす)
sm_l
                lbsr    sm_num
                bcs     sm_err
                cmpd    #1
                blo     sm_err
                cmpd    #64
                bhi     sm_err
                stb     VS_LEN,y
                lbra    sm_next
; Tn
sm_t
                lbsr    sm_num
                bcs     sm_err
                cmpd    #32
                blo     sm_err
                cmpd    #255
                bhi     sm_err
                stb     VS_TEMPO,y
                pshs    b                       ; 0,s T
                lsrb
                clra
                addd    #SM_WHOLE_K_LO          ; 被除数 = 118227 + T ÷ 2 (24 ビット)
                pshs    d
                lda     #SM_WHOLE_K_HI
                adca    #0
                pshs    a                       ; 0〜2,s 被除数、3,s T
                ldb     3,s
                lbsr    sm_div
                ldd     1,s
                std     VS_WHOLE,y
                leas    4,s
                lbra    sm_next
; Vn (エンベロープを解除)
sm_v
                lbsr    sm_num
                bcs     sm_err
                cmpd    #15
                bhi     sm_err
                stb     VS_VOL,y
                lda     VS_ENV,y
                anda    #$7F
                sta     VS_ENV,y
                lbsr    sm_qdec
                lbra    sm_next
; Sn (エンベロープを使う)
sm_s
                lbsr    sm_num
                bcs     sm_err
                cmpd    #15
                bhi     sm_err
                orb     #$80
                stb     VS_ENV,y
                lbsr    sm_qdec
                lbra    sm_next
sm_err
                orcc    #$01
                rts
; Mn (16 ビットで回る)
sm_m
                lbsr    sm_num
                bcs     sm_err
                std     VS_MPER,y
                lbsr    sm_qdec
                lbra    sm_next
; Nn (長さは Ln、付点は効かない)
sm_n
                lbsr    sm_num
                bcs     sm_err
                cmpd    #1
                blo     sm_err
                cmpd    #96
                bhi     sm_err
                decb                            ; n − 1 (0〜95)
                clra
sm_n_oct
                cmpb    #12
                blo     sm_n_tone
                subb    #12
                inca
                bra     sm_n_oct
sm_n_tone
                pshs    a                       ; 0,s 右送りの回数 (オクターブ − 1)
                lbsr    sm_tone                 ; X = 周期
                leas    1,s
                pshs    x
                ldb     VS_LEN,y
                ldx     VS_WHOLE,y
                lbsr    sm_ticks
                puls    x
                lbsr    sm_qdec
                lda     #1
                andcc   #$FE
                rts
; R[n][.]
sm_r
                bsr     sm_len                  ; B = 長さ、C = 1 誤り
                bcs     sm_err
                lbsr    sm_dur
                ldx     #0
                lbsr    sm_qdec
                lda     #1
                andcc   #$FE
                rts
; A〜G [#+-] [n] [.]
sm_note
                suba    #'A'
                leax    sm_name,pcr
                ldb     a,x                     ; 音名の半音位置 (C = 0 … B = 11)
sm_acc
                ldx     VS_PTR,y
                lda     ,x
                cmpa    #'#'
                beq     sm_up
                cmpa    #'+'
                beq     sm_up
                cmpa    #'-'
                bne     sm_acc_done
                leax    1,x
                stx     VS_PTR,y
                decb
                bpl     sm_acc
                ldb     #11                     ; C- はオクターブの中で B へ
                bra     sm_acc
sm_up
                leax    1,x
                stx     VS_PTR,y
                incb
                cmpb    #12
                blo     sm_acc
                clrb                            ; B# はオクターブの中で C へ
                bra     sm_acc
sm_acc_done
                lda     VS_OCT,y
                deca
                pshs    a                       ; 0,s 右送りの回数
                lbsr    sm_tone                 ; X = 周期
                leas    1,s
                pshs    x
                bsr     sm_len
                bcs     sm_note_err
                bsr     sm_dur
                puls    x
                lbsr    sm_qdec
                lda     #1
                andcc   #$FE
                rts
sm_note_err
                puls    x
                lbra    sm_err

; 待ち行列の事象の数 VS_QCNT を 1 減らす (0 なら何もしない)。CC 破壊。A, B, X, Y 保存
sm_qdec
                pshs    d
                ldd     VS_QCNT,y
                beq     sm_qdec_done
                subd    #1
                std     VS_QCNT,y
sm_qdec_done
                puls    d,pc

; 長さ: 数字があれば 1〜64 (外は C = 1)、無ければ VS_LEN。B = 長さ。A, X, CC 破壊
sm_len
                lbsr    sm_num
                bcs     sm_len_def
                cmpd    #1
                blo     sm_len_bad
                cmpd    #64
                bhi     sm_len_bad
                andcc   #$FE
                rts
sm_len_def
                ldb     VS_LEN,y
                andcc   #$FE
                rts
sm_len_bad
                orcc    #$01
                rts

; 付点を読んで長さ B の音符の IRQ の回数を VS_CNT へ。A, B, X, CC 破壊
sm_dur
                pshs    b                       ; 4,s 長さ
                ldd     VS_WHOLE,y
                pshs    d                       ; 2〜3,s 加える量
                pshs    d                       ; 0〜1,s 合計
sm_dot
                ldx     VS_PTR,y
                lda     ,x
                cmpa    #'.'
                bne     sm_dot_done
                leax    1,x
                stx     VS_PTR,y
                lsr     2,s
                ror     3,s
                ldd     ,s
                addd    2,s
                std     ,s
                bra     sm_dot
sm_dot_done
                puls    x                       ; X = 合計
                leas    2,s
                puls    b
                ; 続けて sm_ticks

; X ÷ B (長さ) の商 (切り捨て) を IRQ の回数として VS_CNT へ (0 なら 1)。A, B, X, CC 破壊
sm_ticks
                pshs    b                       ; 3,s 長さ
                tfr     x,d
                pshs    b
                tfr     a,b
                clra
                pshs    a,b                     ; 0〜2,s = 合計 (24 ビット。上位 0)
                ldb     3,s
                bsr     sm_div
                ldd     1,s
                bne     sm_ticks_put
                incb                            ; 0 → 1
sm_ticks_put
                std     VS_CNT,y
                leas    4,s
                rts

; 呼び出し元のスタック 2〜4,s (この呼び出しから見た位置) の 24 ビット値 ÷ B (1〜255) の商を同じ場所へ。
; A, B, X, CC 破壊
sm_div
                pshs    b                       ; 3,s 除数
                clra
                clrb
                pshs    d                       ; 1〜2,s 余り
                lda     #24
                pshs    a                       ; 0,s 残りのビット数
sm_div_loop
                lsl     8,s                     ; 被除数 = 6〜8,s (戻り先 4〜5,s の上)
                rol     7,s
                rol     6,s
                rol     2,s
                rol     1,s
                ldd     1,s
                subb    3,s
                sbca    #0
                bcs     sm_div_next
                std     1,s
                inc     8,s
sm_div_next
                dec     ,s
                bne     sm_div_loop
                leas    4,s
                rts

; 半音位置 B (0〜11) と右送りの回数 (呼び出し元の 2,s) から周期を X へ。A, B, CC 破壊
sm_tone
                leax    sm_tone_tbl,pcr
                lslb
                abx
                ldd     ,x
                tst     2,s
                beq     sm_tone_done
                pshs    a
                lda     3,s                     ; 回数 (pshs a の分ずれる)
                sta     ,-s
                lda     1,s
sm_tone_shift
                lsra
                rorb
                dec     ,s
                bne     sm_tone_shift
                leas    2,s
sm_tone_done
                tfr     d,x
                rts

; 数字の並びを 16 ビットの値に (あふれは回る)。D = 値、数字が無ければ C = 1 (読み位置は変えない)。
; A, B, X, CC 破壊
sm_num
                ldx     VS_PTR,y
                lda     ,x
                suba    #'0'
                cmpa    #10
                bhs     sm_num_none
                clra
                clrb
                pshs    d                       ; 0〜1,s 値
sm_num_loop
                lda     ,x
                suba    #'0'
                cmpa    #10
                bhs     sm_num_end
                leax    1,x
                pshs    a                       ; 0,s 数字、1〜2,s 値
                ldd     1,s
                aslb
                rola
                std     1,s                     ; × 2
                aslb
                rola
                aslb
                rola                            ; × 8
                addd    1,s                     ; × 10
                addb    ,s+
                adca    #0
                std     ,s
                bra     sm_num_loop
sm_num_end
                stx     VS_PTR,y
                puls    d
                andcc   #$FE
                rts
sm_num_none
                orcc    #$01
                rts

; 音名 A〜G → 半音位置
sm_name
                fcb     9,11,0,2,4,5,7
; O1 の 12 音の周期 (N1〜N12)
sm_tone_tbl
                fdb     2352,2216,2096,1976,1864,1760,1664,1568,1480,1400,1320,1248

                end
