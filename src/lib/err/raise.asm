; 実行時エラーの名前を決める
;
; 番号 1〜26 の名前を表から決めて err_raise_msg (記録・捕捉・表示) へ渡す。それ以外の番号
; (0、27〜255) は `Unprintable Error`。番号 50〜73 の名前は err_names_hi が持つ: ライブラリの
; ルーチンが起こすのは 1〜26 だけで、50〜73 を起こし得る ERROR 文はコンパイラが err_names_hi に
; 向ける。
; 行番号を明示したいとき (READ の Syntax Error) は err_raise_at を使う。
; 入口: A = エラー番号 (ABI.inc の ERR_xxx) / 出口: 戻らない (飛び先へ移るか停止)。飛び先到達時の
;       D, X, Y, CC は不定、U, DP は保存
; 持ち越し: A (エラー番号) を err_raise_msg まで保つ (表を引くのは B と X だけ)

                include "ABI.inc"

                section err_raise
                export  err_raise
                import  err_raise_msg

err_raise
                leax    er_msgs,pcr
                tfr     a,b
                decb                            ; 1〜26 → 0〜25 番目 (0 は 255 になる)
                cmpb    #25
                bhi     er_unprint              ; 0、27〜255 → Unprintable Error
er_find
                tstb
                beq     er_go
er_skip
                tst     ,x+                     ; 終端 $00 まで読み飛ばす
                bne     er_skip
                decb
                bra     er_find
er_unprint
                leax    er_unprintable,pcr
er_go
                lbra    err_raise_msg           ; A = 番号、X = 名前

er_unprintable  fcn     "Unprintable Error"

; エラー名 (番号順、$00 区切り)
er_msgs
                fcn     "Next Without For"              ; 1
                fcn     "Syntax Error"                  ; 2
                fcn     "Return Without Gosub"          ; 3
                fcn     "Out Of Data"                   ; 4
                fcn     "Illegal Function Call"         ; 5
                fcn     "Overflow"                      ; 6
                fcn     "Out Of Memory"                 ; 7
                fcn     "Undefined Line Number"         ; 8
                fcn     "Subscript Out Of Range"        ; 9
                fcn     "Duplicate Definition"          ; 10
                fcn     "Division By Zero"              ; 11
                fcn     "Illegal Direct"                ; 12
                fcn     "Type Mismatch"                 ; 13
                fcn     "Out Of String Space"           ; 14
                fcn     "String Too Long"               ; 15
                fcn     "String Formula Too Complex"    ; 16
                fcn     "Can't Continue"                ; 17
                fcn     "Undefined User Function"       ; 18
                fcn     "NO Resume"                     ; 19
                fcn     "Resume Without Error"          ; 20
                fcn     "Unprintable Error"             ; 21
                fcn     "Missing Operand"               ; 22
                fcn     "For Without Next"              ; 23
                fcn     "While without Wend"            ; 24
                fcn     "Wend without While"            ; 25
                fcn     "Bubble Full"                   ; 26

                end
