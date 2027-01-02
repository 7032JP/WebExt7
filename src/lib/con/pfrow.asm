; 機能キー行 (画面の下 2 行) を描く / 消す (下位)
;
; 機能キー行はサブシステムが Define String of PF の定義から描くので、INIT を画面を消さずに
; (ERS = 0) 現在の桁数・行数・スクロール領域・単色表示と FD = B で送り直す。B = 1 なら描き、
; B = 0 なら消す。CONSOLE CONTROL を con_init と同じ値で送り直し、カーソルの位置
; (WK_COL / WK_ROW) へ SBA で戻す。WK_GFX の GFX_PFROW は変えない (呼び出し側が決める)。
; 入口: B = 1 描く / 0 消す / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: 送る並びをスタックに組み、con_subcmd をまたいで持つ。

                include "ABI.inc"

                section con_pfrow
                export  con_pfrow
                import  con_subcmd

con_pfrow
                leas    -8,s                    ; INIT のパラメータ (BC、NC、NL、SL、NS、FD、ERS、GR)
                stb     5,s                     ; FD
                ldx     #WK_GFX
                lda     GFX_SFPEND,x            ; 保留の SF (con_color) を先に送る。INIT の後の機能キー行は
                bpl     pf_nosf                 ; その時点の文字色で描かれるため
                clr     GFX_SFPEND,x
                anda    #7
                sta     2,s
                lda     #ORD_SF
                sta     1,s
                lda     #2
                sta     ,s                      ; PUT N = 2、SF、アトリビュート
                leax    ,s
                ldb     #3
                lda     #SCMD_PUT
                lbsr    con_subcmd
                ldb     5,s                     ; (FD はそのまま)
                ldx     #WK_GFX
pf_nosf
                ldb     GFX_BG,x
                stb     0,s
                ldb     <WK_WIDTH
                stb     1,s
                ldb     <WK_LINES
                stb     2,s
                ldb     GFX_CTOP,x
                stb     3,s
                ldb     GFX_CLINES,x
                stb     4,s
                clr     6,s                     ; ERS = 0 (画面を消さない)
                ldb     GFX_MONO,x
                stb     7,s
                leax    ,s
                ldb     #8
                lda     #SCMD_INIT
                lbsr    con_subcmd
                ldb     #CF_CURSOR|CF_ORDER|CF_AUTOLF
                stb     ,s
                leax    ,s
                ldb     #1
                lda     #SCMD_CONCTRL
                lbsr    con_subcmd
                lda     #3                      ; PUT N = 3: SBA (WK_COL, WK_ROW)
                sta     ,s
                lda     #ORD_SBA
                sta     1,s
                lda     <WK_COL
                sta     2,s
                lda     <WK_ROW
                sta     3,s
                leax    ,s
                ldb     #4
                lda     #SCMD_PUT
                lbsr    con_subcmd
                leas    8,s
                rts

                end
