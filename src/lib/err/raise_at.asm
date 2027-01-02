; 行番号を明示した実行時エラー
;
; err_raise と同じ記録と捕捉を行うが、ERL と表示の行番号に WK_LINE ではなく X を使う。
; 捕捉して飛び先へ移るときは WK_LINE を変えない (RESUME NEXT で READ の行の続きを実行するため)。
; 表示して停止するときだけ WK_LINE に X を写し、err_raise の表示経路を借りる (停止するので差し支えない)。
; 入口: A = エラー番号 (ERR_xxx)、X = 発生行番号 / 出口: 戻らない。飛び先到達時の D, X, Y, CC は不定、
;       U, DP は保存
; 持ち越し: なし (err_raise へは戻らない分岐で渡す)

                include "ABI.inc"

                section err_raise_at
                export  err_raise_at
                import  err_raise

err_raise_at
                sta     <WK_ERR
                stx     <WK_ERL
                ldy     <WK_ONERR
                beq     ra_show                 ; ON ERROR GOTO 未設定 → 表示
                ldb     <WK_ERRFLAG
                bitb    #1
                bne     ra_show                 ; エラー処理の中 → 捕捉せず表示
                orb     #1
                stb     <WK_ERRFLAG             ; エラー処理に入る
                lds     <WK_STMTS               ; 文の先頭の S に巻き戻す
                jmp     ,y                      ; 飛び先へ (インデックスなので PIC 規約に反しない)
ra_show
                stx     <WK_LINE                ; 表示する行番号 = X (停止するので WK_LINE を差し替えてよい)
                lbra    err_raise               ; WK_ONERR = 0 か処理中なので表示して停止する

                end
