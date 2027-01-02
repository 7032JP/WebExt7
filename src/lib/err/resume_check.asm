; RESUME 系の共通前処理
;
; エラー処理の中でなければ Resume Without Error (20) を err_raise へ。処理中なら WK_ERRFLAG bit0 を
; 落とし WK_ERR を 0 にし、S をエラーが起きた文の先頭の値 WK_STMTS に戻してから呼び出し元へ返る
; (エラー処理ルーチンの中で GOSUB した先から RESUME しても、処理ルーチン側の戻り先を捨てて
; エラーが起きた時点の GOSUB の入れ子に戻る)。WK_STMTS がエラー発生時の値を保つのは、コンパイラが
; 文の記録 (sts <WK_STMTS、std <WK_STMT) をエラー処理の中 (WK_ERRFLAG ≠ 0) では更新しないため。再開先への分岐 (同じ文 / 次の文 / 行番号) は呼び出し側 (コンパイラ) が出す。
; 入口: なし (LBSR で呼ぶ。戻り先はスタック先頭) / 出口: 処理中なら戻る (B, Y, CC 破壊。A, X, U 保存。
;       S = WK_STMTS)。処理中でなければ戻らない
; 持ち越し: なし

                include "ABI.inc"

                section err_resume_check
                export  err_resume_check
                import  err_raise

err_resume_check
                ldb     <WK_ERRFLAG
                bitb    #1
                beq     rc_noerr
                andb    #$FE
                stb     <WK_ERRFLAG             ; エラー処理を抜ける
                clr     <WK_ERR                 ; ERR = 0 (ERL は保つ)
                puls    y                       ; 戻り先
                lds     <WK_STMTS               ; エラーが起きた文の先頭の S に戻す
                jmp     ,y                      ; 呼び出し元へ (インデックスなので PIC 規約に反しない)
rc_noerr
                lda     #ERR_RESUME
                lbra    err_raise               ; Resume Without Error In <WK_LINE>

                end
