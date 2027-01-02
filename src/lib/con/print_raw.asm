; PRINT の下位: バイト列をコンソールへ出力
;
;
; 122 バイトずつ (色の指定の 2 バイトを足して 124 以下) PUT を発行する。継続フラグ (CONTINUE) は使わず、1 回ごとに完了を待つ。
; オーダ (CR 等) もそのまま通す (con_init で CF bit1 を立ててある)。
; 桁の追跡: 送ったバイト数だけ WK_COL を進め、WK_WIDTH (40 か 80) に達するごとに
; 0 へ折り返す (サブシステムは最終桁の文字を置くとバッファアドレスが次の行の先頭へ移る)。
; 折り返すたびに WK_ROW を 1 行進める (スクロール領域の最下行
; (WK_GFX の GFX_CTOP + GFX_CLINES − 1) では進めない (領域が 1 行スクロールする)、
; 画面の最終行 (WK_LINES − 1) を超えない)。項目単位の行末折返しはここでは
; 行わない (con_print / con_print_int が判断する)。オーダを送る呼び出し側 (con_newline、
; key_input_line の BS) は、送った後に WK_COL を自分で直す。
; 文字の色: WK_GFX の GFX_SFPEND に保留があれば、その回の PUT の文字列の先頭に SF オーダ
; ($11 とアトリビュート) を付けて送り、保留を消す (con_color。SF だけの PUT を別に送ると、カーソルの
; 点滅の時機によって直後の文字が消えることがあるため。SF はバッファアドレスを動かさないので WK_COL
; には数えない)。1 回の PUT の文字は 122 バイトまで (SF の 2 バイトを足しても 124 以下)。
; 入口: X = 先頭、B = バイト数 (0〜255) / 出口: A, B, X, Y, CC 破壊。U 保存。WK_COL、WK_ROW 更新
; 持ち越し: X (転送元) を con_sub_halt・con_sub_release・con_sub_wait をまたいで持ち越す。
;   3 ルーチンとも X を保存する契約 (sub_halt.asm 参照)。残りバイト数と N はスタックに置く。
;   行を進める下請け praw_row は X を使わず (Y と A だけ)、B を保存する。

                include "ABI.inc"

                section con_print_raw
                export  con_print_raw
                import  con_sub_halt
                import  con_sub_release
                import  con_sub_wait

con_print_raw
                pshs    b                       ; 0,s = 残りバイト数
praw_next
                ldb     ,s
                beq     praw_done
                cmpb    #SH_PUT_MAX-2
                bls     praw_chunk
                ldb     #SH_PUT_MAX-2           ; (保留の SF 2 バイトを足しても 124 以下)
praw_chunk
                pshs    b                       ; 0,s = 今回の N、1,s = 残り
                lbsr    con_sub_halt
                clr     SH_STAT0
                clr     SH_STAT1                ; 継続フラグなし
                lda     #SCMD_PUT
                sta     SH_CMD
                ldy     #SH_PARAM+1
                pshs    x
                ldx     #WK_GFX
                lda     GFX_SFPEND,x
                bpl     praw_nosf
                clr     GFX_SFPEND,x            ; 保留の SF を文字の前に付ける (con_color)
                anda    #7
                ldb     #ORD_SF
                stb     ,y+
                sta     ,y+
                ldb     2,s
                addb    #2
                bra     praw_n
praw_nosf
                ldb     2,s
praw_n
                stb     SH_PARAM                ; N
                puls    x
                ldb     ,s                      ; 写す文字数
praw_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     praw_copy
                lbsr    con_sub_release
                lbsr    con_sub_wait
                ldb     ,s                      ; 今回の N
                addb    <WK_COL                 ; 桁を進める (N≦122 なので 8 ビットで足りる)
praw_wrap
                cmpb    <WK_WIDTH
                blo     praw_col
                subb    <WK_WIDTH               ; 1 行の桁数ごとに次の行の先頭へ
                bsr     praw_row
                bra     praw_wrap
praw_col
                stb     <WK_COL
                puls    b                       ; B = 今回の N、0,s = 残り
                negb
                addb    ,s                      ; 残り -= N
                stb     ,s
                bra     praw_next
praw_done
                leas    1,s
                rts

; WK_ROW を 1 行進める (スクロール領域の最下行と画面の最終行では進めない)。A, Y, CC 破壊。B, X 保存
praw_row
                ldy     #WK_GFX
                lda     GFX_CTOP,y
                adda    GFX_CLINES,y
                deca                            ; 領域の最下行
                cmpa    <WK_ROW
                beq     praw_row_done
                lda     <WK_ROW
                inca
                cmpa    <WK_LINES
                bhs     praw_row_done
                sta     <WK_ROW
praw_row_done
                rts

                end
