; 実行時エラーの記録・捕捉・表示
;
; 名前は呼び出し側 (err_raise、err_names_hi) が決めて X で渡す。
; 1. WK_ERR = A、WK_ERL = WK_LINE を記録する (ERR / ERL)。
; 2. ON ERROR GOTO が設定済み (WK_ONERR ≠ 0) で、エラー処理の中でなければ (WK_ERRFLAG bit0 = 0)、
;    WK_ERRFLAG bit0 を立て、S を文の先頭の値 WK_STMTS に巻き戻して飛び先へ移る (表示しない)。
;    S の巻き戻しでライブラリの戻り先と式の途中結果は捨てられ、GOSUB の戻り先は残る。
;    飛び先は `ldy <WK_ONERR` → `jmp ,y` (インデックス)。
;    エラー処理の中で起きたエラーは捕捉されず表示する。
; 3. それ以外は表示して停止する。表示の書式: `<エラー名> In <行番号>`。
;    行番号は WK_LINE (コンパイラが各行の先頭で格納する)。
;    改行の規則: 現在の行を閉じたうえで 1 行空けてから表示する (行頭にいるときは空行 1 行だけ。
;    7T-BASIC 3.1 と同じ)。表示後に改行して core_end と同じ停止ループに入る (コンパイル済み
;    バイナリには直接モードが無い)。
; 入口: A = エラー番号、X = エラー名 ($00 終端) / 出口: 戻らない (飛び先へ移るか停止)。飛び先到達時の
;       D, X, Y, CC は不定、U, DP は保存
; 持ち越し: X (名前) をスタックに置き、con_newline (A, B, X, Y 破壊) をまたぐ。

                include "ABI.inc"

                section err_raise_msg
                export  err_raise_msg
                import  con_newline
                import  con_print_raw
                import  con_print_uint
                import  core_end

err_raise_msg
                sta     <WK_ERR
                ldy     <WK_LINE
                sty     <WK_ERL
                ldy     <WK_ONERR
                beq     rm_show                 ; ON ERROR GOTO 未設定 → 表示
                ldb     <WK_ERRFLAG
                bitb    #1
                bne     rm_show                 ; エラー処理の中 → 捕捉せず表示
                orb     #1
                stb     <WK_ERRFLAG             ; エラー処理に入る
                lds     <WK_STMTS               ; 文の先頭の S に巻き戻す
                jmp     ,y                      ; 飛び先へ (インデックスなので PIC 規約に反しない)
rm_show
                pshs    x
                tst     <WK_COL
                beq     rm_blank
                lbsr    con_newline             ; 現在の行を閉じる
rm_blank
                lbsr    con_newline             ; 1 行空ける
                puls    x
                clrb
rm_len
                tst     b,x
                beq     rm_put
                incb
                bra     rm_len
rm_put
                lbsr    con_print_raw           ; エラー名
                leax    rm_in,pcr
                ldb     #rm_in_len
                lbsr    con_print_raw           ; " In "
                ldd     <WK_LINE
                lbsr    con_print_uint          ; 行番号 (0〜63999、符号なし)
                lbsr    con_newline
                lbra    core_end                ; 停止 (戻らない)

rm_in           fcc     " In "
rm_in_len       equ     *-rm_in

                end
