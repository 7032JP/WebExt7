; CONSOLE [開始行][,行数][,機能キー行][,単色表示]
;
; 省略した引数は WK_GFX の現在の値 (GFX_CTOP、GFX_CLINES、GFX_PFROW、GFX_MONO) を使う。範囲は
; 次のとおり (CONSOLE 0,20,1 と CONSOLE 0,19,1 は 5、CONSOLE 0,18,1 は通る):
;   開始行 0〜WK_LINES−1、行数 0〜WK_LINES、機能キー行と単色表示は 0 か 1、
;   開始行＋行数 ≦ WK_LINES − (機能キー行が 1 なら 2)。外は err_raise (5) で何も変えない。
; INIT をやり直して画面を消し (機能キー行の内容はサブシステムが Define String of PF の定義から描く)、
; CONSOLE CONTROL を con_init と同じ値で送り、ERASE 2 で以後の文字の色を前景色にする (INIT の後も COLOR の
; 文字色を保つ)。カーソルは領域の左上に来る (WK_COL = 0、WK_ROW = 開始行)。
; 入口: スタックに書いた順で開始行、行数、機能キー行、単色表示を積む (各 −1 省略。単色表示が 2,s)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 8,s で捨てる。WK_COL、WK_ROW
; 持ち越し: 決めた 4 つの値と送る並びをスタックに置き、con_subcmd をまたぐ。Y = WK_GFX を
;   最初の con_subcmd の前まで持つ (その後は ldx で取り直す)。

                include "ABI.inc"

                section con_console
                export  con_console
                import  con_subcmd
                import  err_raise

; スタックの配置 (leas -CS_SIZE,s の後)
CS_LIST         equ     0               ; 8 B INIT のパラメータ (BC、NC、NL、SL、NS、FD、ERS、GR)
CS_TMP          equ     8               ; 使える行数の控え / CONSOLE CONTROL の CF / ERASE 2 の並び (W、BC、FC)
CS_SIZE         equ     28
CS_M            equ     CS_SIZE+2
CS_F            equ     CS_SIZE+4
CS_N            equ     CS_SIZE+6
CS_S            equ     CS_SIZE+8

con_console
                leas    -CS_SIZE,s
                ldy     #WK_GFX
                ldb     GFX_CTOP,y
                stb     CS_LIST+3,s
                ldb     GFX_CLINES,y
                stb     CS_LIST+4,s
                ldb     GFX_PFROW,y
                stb     CS_LIST+5,s
                ldb     GFX_MONO,y
                stb     CS_LIST+7,s
                ldd     CS_S,s
                cmpd    #-1
                beq     cs_n
                tsta
                lbne    cs_err
                cmpb    <WK_LINES
                lbhs    cs_err
                stb     CS_LIST+3,s
cs_n
                ldd     CS_N,s
                cmpd    #-1
                beq     cs_f
                tsta
                lbne    cs_err
                cmpb    <WK_LINES
                lbhi    cs_err
                stb     CS_LIST+4,s
cs_f
                ldd     CS_F,s
                cmpd    #-1
                beq     cs_m
                cmpd    #1
                lbhi    cs_err
                stb     CS_LIST+5,s
cs_m
                ldd     CS_M,s
                cmpd    #-1
                beq     cs_sum
                cmpd    #1
                lbhi    cs_err
                stb     CS_LIST+7,s
cs_sum
                ldb     <WK_LINES
                tst     CS_LIST+5,s
                beq     cs_avail
                subb    #2                      ; 機能キー行の 2 行
cs_avail
                stb     CS_TMP,s
                ldb     CS_LIST+3,s
                addb    CS_LIST+4,s
                cmpb    CS_TMP,s
                lbhi    cs_err
; 決定。写しを置いて INIT
                ldb     CS_LIST+3,s
                stb     GFX_CTOP,y
                stb     <WK_ROW
                ldb     CS_LIST+4,s
                stb     GFX_CLINES,y
                ldb     CS_LIST+5,s
                stb     GFX_PFROW,y
                ldb     CS_LIST+7,s
                stb     GFX_MONO,y
                clr     <WK_COL
                ldb     GFX_BG,y
                stb     CS_LIST+0,s             ; BC
                ldb     <WK_WIDTH
                stb     CS_LIST+1,s             ; NC
                ldb     <WK_LINES
                stb     CS_LIST+2,s             ; NL
                ldb     #1
                stb     CS_LIST+6,s             ; ERS 画面を消す
                leax    CS_LIST,s
                ldb     #8
                lda     #SCMD_INIT
                lbsr    con_subcmd
                ldb     #CF_CURSOR|CF_ORDER|CF_AUTOLF
                stb     CS_TMP,s
                leax    CS_TMP,s
                ldb     #1
                lda     #SCMD_CONCTRL
                lbsr    con_subcmd
                ldx     #WK_GFX                 ; ERASE 2 で以後の文字の色を前景色にする
                clr     CS_TMP,s                ; W 全画面
                lda     GFX_BG,x
                sta     CS_TMP+1,s              ; BC
                lda     GFX_FG,x
                sta     CS_TMP+2,s              ; FC
                leax    CS_TMP,s
                ldb     #3
                lda     #SCMD_ERASE2
                lbsr    con_subcmd
                leas    CS_SIZE,s
                rts
cs_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
