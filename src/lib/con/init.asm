; コンソール初期化 (CLS / WIDTH 40,20 相当の起動状態)
;
;
; 手順: CANCEL でサブをコマンド待ちへ → INIT (背景 0、40 桁、20 行、全行スクロール、
;       PF 表示なし、画面消去あり、単色なし) → CONSOLE CONTROL $23 (オーダ動作 + オート LF +
;       カーソル表示、TAB 無し)。CR ($0D) 1 バイトで改行できるようにする。
;       カーソル表示: プログラムの実行中も表示する (LOCATE の S の既定は 1)。
;       サブシステムは文字の表示の後にカーソルを描くので、同じ CF にする。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存
; 持ち越し: なし (各呼び出しの直前に X, A, B を設定し直す)

                include "ABI.inc"

                section con_init
                export  con_init
                import  con_sub_cancel
                import  con_subcmd

con_init
                lbsr    con_sub_cancel
                leax    init_params,pcr
                ldb     #init_params_len
                lda     #SCMD_INIT
                lbsr    con_subcmd
                leax    init_cf,pcr
                ldb     #1
                lda     #SCMD_CONCTRL
                lbsr    con_subcmd
                rts

init_params
                fcb     0                       ; BC  背景色 0
                fcb     40                      ; NC  桁数
                fcb     20                      ; NL  行数
                fcb     0                       ; SL  スクロール開始行
                fcb     20                      ; NS  スクロール行数
                fcb     0                       ; FD  PF キー表示なし
                fcb     1                       ; ERS 初期化後に画面消去
                fcb     0                       ; GR  単色表示なし
init_params_len equ     *-init_params
init_cf
                fcb     CF_CURSOR|CF_ORDER|CF_AUTOLF ; $23

                end
