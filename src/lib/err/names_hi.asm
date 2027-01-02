; ERROR 文の入口 (番号 50〜73 の名前を持つ)
;
; A = 50〜73 なら自分の表で名前を決めて err_raise_msg (記録・捕捉・表示) へ渡す。それ以外の番号は
; err_raise へ渡す (1〜26 の名前、それ以外は `Unprintable Error`)。
; コンパイラは 50〜73 を起こし得る ERROR 文 (定数でないか、定数の下位 8 ビットが 50〜73) と、その
; プログラムの ON ERROR GOTO 0 の表示だけをここへ向ける。
; 入口: A = エラー番号 / 出口: 戻らない (飛び先へ移るか停止)。飛び先到達時の D, X, Y, CC は不定、
;       U, DP は保存
; 持ち越し: A (エラー番号) を err_raise_msg・err_raise まで保つ (表を引くのは B と X だけ)

                include "ABI.inc"

                section err_names_hi
                export  err_names_hi
                import  err_raise
                import  err_raise_msg

err_names_hi
                tfr     a,b
                subb    #50                     ; 50〜73 → 0〜23 番目
                cmpb    #23
                bhi     nh_other                ; 50〜73 以外 (符号なしの比較で 0〜49 も含む)
                leax    nh_msgs,pcr
nh_find
                tstb
                beq     nh_go
nh_skip
                tst     ,x+                     ; 終端 $00 まで読み飛ばす
                bne     nh_skip
                decb
                bra     nh_find
nh_go
                lbra    err_raise_msg           ; A = 番号、X = 名前
nh_other
                lbra    err_raise

; エラー名 (番号順、$00 区切り)
nh_msgs
                fcn     "Bad File Number"               ; 50
                fcn     "Bad File Mode"                 ; 51
                fcn     "File Already Open"             ; 52
                fcn     "Device I/O Error"              ; 53
                fcn     "Input Past End"                ; 54
                fcn     "Bad File Descriptor"           ; 55
                fcn     "Direct Statement In File"      ; 56
                fcn     "File Not Open"                 ; 57
                fcn     "Bad Data In File"              ; 58
                fcn     "Device In Use"                 ; 59
                fcn     "Device Unavailable"            ; 60
                fcn     "Buffer Overflow"               ; 61
                fcn     "Protected Program"             ; 62
                fcn     "File Not Found"                ; 63
                fcn     "File Already Exists"           ; 64
                fcn     "Directory Full"                ; 65
                fcn     "Too Many Open Disk Files"      ; 66
                fcn     "Disk Full"                     ; 67
                fcn     "Field Overflow"                ; 68
                fcn     "String Not Fielded"            ; 69
                fcn     "Bad Record Number"             ; 70
                fcn     "Bad File Structure"            ; 71
                fcn     "Drive Not Ready"               ; 72
                fcn     "Disk Write Protected"          ; 73

                end
