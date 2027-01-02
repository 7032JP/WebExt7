; グラフィックコマンドの送信と戻り値の受信 (下位)
;
;
; 送る並びは共有 RAM の相対 1 (継続フラグ) から置く形で受け取る。継続フラグを立てて送れば
; CONTINUE ($64) の分割送信にも、相対 1 を 0 にすれば通常のコマンドにも使える。
; 完了 (BUSY が落ちる) を待ってから、A が 0 でなければもう一度 HALT して相対 0 から A バイトを
; Y へ写す (GET BLOCK などの戻り値)。相対 0 (エラーコード) は 0 にしてから送る。
; 戻り値を読むための HALT は、サブが次のコマンドを受けるまで BUSY を落とさない (HALT を受けた
; サブは BUSY のまま待つ)。そのまま解除すると次の con_sub_halt が READY 待ちの上限 (約 0.2 秒) まで
; 待ってしまうので、読み終えたら共有 RAM に短いコマンド GET Buffer Address ($0A。画面を変えない) を
; 置いてから解除し、サブにすぐ READY へ戻らせる。
; 入口: X = 送る並び (相対 1 から)、B = バイト数 (2〜127)、A = 受け取るバイト数 (0〜128)、
;       Y = 受け取る先 (A = 0 なら不問)
; 出口: A, B, X, Y, CC 破壊。U 保存。戻り値の相対 0 (エラーコード) は Y の先頭に入る
; 持ち越し: X (送る並び) は、最初の con_sub_halt (X を保存する契約。con/sub_halt.asm) をまたいで
;   レジスタのまま持ち越す。A, B, Y はスタックに置く。

                include "ABI.inc"

                section gfx_xfer
                export  gfx_xfer
                import  con_sub_halt
                import  con_sub_release
                import  con_sub_wait

gfx_xfer
                pshs    a,b,y                   ; 0,s = 受け取る数、1,s = 送る数、2,s = 受け取る先
                lbsr    con_sub_halt
                clr     SH_STAT0
                ldy     #SH_STAT1
                ldb     1,s
xfer_put
                lda     ,x+
                sta     ,y+
                decb
                bne     xfer_put
                lbsr    con_sub_release         ; 解除で実行開始
                lbsr    con_sub_wait
                ldb     ,s
                beq     xfer_done
                lbsr    con_sub_halt
                ldb     ,s                      ; (con_sub_halt は B を壊す)
                ldx     #SH_STAT0
                ldy     2,s
xfer_get
                lda     ,x+
                sta     ,y+
                decb
                bne     xfer_get
                clr     SH_STAT0                ; 後始末に GET Buffer Address を置いてから解除する (先頭の説明)
                clr     SH_STAT1
                lda     #SCMD_GETBADR
                sta     SH_CMD
                lbsr    con_sub_release
xfer_done
                puls    a,b,y,pc

                end
