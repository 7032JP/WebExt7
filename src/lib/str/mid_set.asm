; MID$ 文 (文字列の部分置換)
;
; 左辺の変数の本体の「開始位置」から右辺の内容を上書きする。長さは変わらない。書き換えるのは
; 「長さ」「右辺の長さ」「開始位置から末尾までの残り」のいちばん小さい値のバイト数。
; 開始位置が 1〜文字列長の外、長さが 0〜255 の外は Illegal Function Call (5)
; (長さ 0 の変数への MID$ 文も 5。長さ 0 の指定と右辺が空のときは何もしない)。
; 左辺の本体がヒープの外 (文字列定数を共有している) ときは、先にヒープへ複製してから書き換える。
; 入口: X = 左辺の変数のディスクリプタ、D = 開始位置、Y = 右辺のディスクリプタ、
;       2,s = 長さ (2 バイト。省いた形はコンパイラが 255 を積む。呼び出し側が戻った後に捨てる)
; 出口: X 保存、Y 保存、A, B, CC 破壊。U 保存
; 持ち越し: 開始位置・左辺・右辺・書き換えるバイト数をスタックに置き、str_alloc (コンパクションあり)
;   をまたぐ。両方の本体のアドレスは確保の後にディスクリプタから読み直す。

                include "ABI.inc"

                section str_mid_set
                export  str_mid_set
                import  str_alloc
                import  err_raise

str_mid_set
                tsta
                bne     ms_err
                tstb
                beq     ms_err                  ; 開始位置 0
                cmpb    ,x
                bhi     ms_err                  ; 開始位置 > 長さ (長さ 0 も)
                pshs    y,x,b                   ; 0,s = 開始、1,s = 左辺、3,s = 右辺、5,s = 戻り先、7,s = 長さ
                ldd     7,s
                cmpd    #255
                bhi     ms_err                  ; 長さが 0〜255 の外 (符号なしで比べる)
                ldy     3,s
                cmpb    ,y
                bls     ms_n1
                ldb     ,y                      ; B = min(長さ, 右辺の長さ)
ms_n1
                ldx     1,s
                lda     ,x
                suba    ,s
                inca                            ; A = 開始位置から末尾までの残り (1〜255)
                pshs    a
                cmpb    ,s+
                bls     ms_n2
                tfr     a,b                     ; B = 書き換えるバイト数
ms_n2
                tstb
                beq     ms_done
                pshs    b                       ; 0,s = バイト数、1,s = 開始、2,s = 左辺、4,s = 右辺
                ldd     1,x                     ; 左辺の本体
                cmpd    <WK_HEAP
                blo     ms_dup
                cmpd    <WK_HEAPTOP
                blo     ms_write
ms_dup
                pshs    d                       ; 0,s = 定数の本体
                ldb     ,x
                lbsr    str_alloc               ; X = 左辺 (新しいブロック)、Y = 本体
                ldb     ,x
                ldx     ,s
ms_dup_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     ms_dup_copy
                leas    2,s
ms_write
                ldx     2,s
                ldx     1,x                     ; 左辺の本体 (読み直し)
                ldb     1,s
                decb
                abx                             ; + (開始 - 1)
                ldy     4,s
                ldy     1,y                     ; 右辺の本体 (読み直し)
                ldb     ,s
ms_copy
                lda     ,y+
                sta     ,x+
                decb
                bne     ms_copy
                leas    1,s
ms_done
                puls    b,x,y,pc
ms_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

                end
