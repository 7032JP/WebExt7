; 文字列の代入 A$=式
;
; 右辺 Y の本体の在りかで扱いを変える (1 ブロックを指すディスクリプタは常に 1 つ、の規則):
;   - 長さ 0: 左辺を len=0、ptr=0 にする
;   - 本体がヒープ外 (文字列定数、DATA の値): 本体を共有する (規則 1)
;   - 本体がヒープ内で Y が一時スロット (WK_STRTMP): 所有権を移す。左辺に 3 バイトを写し、
;     ブロックの back を左辺に書き換え、一時スロットを空にする (規則 3)
;   - 本体がヒープ内で Y が変数: 本体を複製する (規則 2)。先に左辺を空にしてから確保するので、
;     左辺の旧ブロックはコンパクションで回収できる
; X = Y (A$=A$) のときは何もしない。
; 入口: X = 左辺ディスクリプタ、Y = 右辺ディスクリプタ / 出口: X 保存、A, B, Y, CC 破壊。U 保存
; 持ち越し: 右辺のディスクリプタのアドレスをスタックに置いて str_alloc (コンパクションあり) をまたぎ、
;   本体のアドレスは確保の後にディスクリプタから読み直す。

                include "ABI.inc"

                section str_assign
                export  str_assign
                import  str_alloc

str_assign
                pshs    x
                cmpy    ,s
                beq     as_done                 ; 同じディスクリプタ
                ldb     ,y
                beq     as_empty
                ldd     1,y                     ; 右辺の本体
                cmpd    <WK_HEAP
                blo     as_share                ; ヒープより前 (定数)
                cmpd    <WK_HEAPTOP
                bhs     as_share                ; ヒープの空き以降 (定数)
                cmpy    #WK_STRTMP
                blo     as_dup
                cmpy    #WK_STRTMP+STRTMP_SIZE
                bhs     as_dup
; 一時スロットからの所有権の移動
                std     1,x                     ; 左辺の ptr
                ldb     ,y
                stb     ,x                      ; 左辺の len
                ldd     1,y                     ; D = 本体
                clr     ,y
                clr     1,y
                clr     2,y                     ; 一時スロットを空に
                tfr     d,y
                leay    -HEAP_HDR,y             ; Y = ブロックのヘッダ
                stx     HEAP_BACK,y             ; back = 左辺
                bra     as_done
as_share
                ldb     ,y
                stb     ,x
                ldd     1,y
                std     1,x
                bra     as_done
as_empty
                clr     ,x
                clr     1,x
                clr     2,x
                bra     as_done
as_dup
                clr     ,x                      ; 左辺を空にしてから確保 (旧ブロックを回収できるように)
                clr     1,x
                clr     2,x
                pshs    y                       ; 0,s = 右辺、2,s = 左辺
                ldb     ,y
                lbsr    str_alloc               ; X 保存、Y = 新しい本体
                ldx     ,s
                ldb     ,x                      ; 右辺の長さ
                ldx     1,x                     ; 右辺の本体 (コンパクション後の値を読み直す)
as_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     as_copy
                leas    2,s
as_done
                puls    x,pc

                end
