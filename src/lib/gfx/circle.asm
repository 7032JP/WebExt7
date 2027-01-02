; CIRCLE
;
; 頂点・塗り方は 次のとおり (7T-BASIC 3.1 と同じ):
;   頂点 k (θ = 2πk/64) は (CX + trunc(R·cosθ), CY + trunc(Q·trunc(R·sinθ) / 256))。trunc は 0 方向。
;   Q は比率を 256 倍して 0 方向へ切り捨てた整数 (0〜256)。縦は画面の下向きが正なので、k が増えると
;   右 → 下 → 左 → 上の順に回る。各頂点は横 0〜639、縦 0〜199 に収める (はみ出した頂点はその端へ寄せる)。
;   開始 = 終了なら k = 0〜64 の全周、開始 < 終了なら 開始〜終了、開始 > 終了なら 開始〜終了 + 64。
;   輪郭は頂点を k の順に CHAIN でつなぐ (30 点ずつ。つなぎ目の点は両方に入れる)。
;   F のときは輪郭を引かず、各辺 (円弧なら中心 → 始点、弧の各辺、終点 → 中心) の上の点を 1 点ずつ
;   たどり、中心からその点へ LINE を引く。辺は縦の差が横の差より大きければ終点側からたどる。辺の上の
;   点のたどり方は、短い方の差 × 2 > 長い方の差 なら長い方を 1 歩ずつ進め短い方を 0 方向へ切り捨てる
;   DDA、それ以外は誤差を持ち越す標準の方式 (err = dx − dy。サブシステムの LINE と同じ点)。
; 中心は gfx_clip で範囲を処理する (横は 639 へ、縦は 199 へか 5)。半径は 0〜32767 (負は 5)。
; 色の省略は前景色、機能の省略は PSET。色 0〜7、機能 0〜4、比率 0〜256、開始・終了 0〜64 の外は 5。
; 入口: スタックに書いた順で X、Y、半径、色 (−1 省略)、機能 (−1 省略)、塗り (0 N・省略 / 1 F) を積む
;       (塗りが 2,s)。X = [比率 Q:2][開始 k:2][終了 k:2] の 6 B (実数の引数は
;       コンパイラが実行時に 比率×256 を 0 方向へ、開始×64・終了×64 を最近接へ丸めた整数にして置く。省略は 115、0、0)
; 出口: A, B, X, Y, CC 破壊。U 保存。引数は呼び出し側が leas 12,s で捨てる
; 持ち越し: すべての状態を U が指す枠 (スタック上) に置き、gfx_clip・gfx_xfer をまたぐ。U は
;   入口で積んで出口で戻す (枠の基点として使う)。

                include "ABI.inc"

                section gfx_circle
                export  gfx_circle
                import  gfx_clip
                import  gfx_xfer
                import  err_raise

; 枠 (U からのオフセット)
CI_CX           equ     0               ; 2 中心 X
CI_CY           equ     2               ; 2 中心 Y
CI_R            equ     4               ; 2 半径
CI_Q            equ     6               ; 2 比率 (×256)
CI_KS           equ     8               ; 1 開始 k
CI_N            equ     9               ; 1 頂点の数 (1〜65。1 は開始 64・終了 0 のときで、輪郭は引かない)
CI_FULL         equ     10              ; 1 全周なら 1
CI_I            equ     11              ; 1 作業用の番号
CI_CL           equ     12              ; 1 色
CI_FN           equ     13              ; 1 機能
CI_MAG          equ     14              ; 2 R·sin の大きさ (vtx の作業)
CI_ACC          equ     16              ; 5 積の組立 (vtx の作業)
CI_BX           equ     22              ; 2 辺をたどる点 X
CI_BY           equ     24              ; 2 同 Y
CI_BX1          equ     26              ; 2 辺の終点 X
CI_BY1          equ     28              ; 2 同 Y
CI_BDX          equ     30              ; 2 |dx|
CI_BDY          equ     32              ; 2 |dy|
CI_BSX          equ     34              ; 2 ±1
CI_BSY          equ     36              ; 2 ±1
CI_ERR          equ     38              ; 2 誤差
CI_E2           equ     40              ; 2 2·誤差
CI_LIST         equ     42              ; 125 送る並び (CHAIN / LINE)
CI_VTX          equ     168             ; 260 頂点 65 個 × [X:2][Y:2]
CI_SIZE         equ     428
; 引数 (U からのオフセット。pshs u の 2 B と戻り先 2 B の上)
CI_AF           equ     CI_SIZE+4
CI_AFN          equ     CI_SIZE+6
CI_ACL          equ     CI_SIZE+8
CI_AR           equ     CI_SIZE+10
CI_AY           equ     CI_SIZE+12
CI_AX           equ     CI_SIZE+14

gfx_circle
                pshs    u
                leas    -CI_SIZE,s
                leau    ,s
; 比率・開始・終了
                ldd     ,x
                cmpd    #256
                lbhi    ci_err
                std     CI_Q,u
                ldd     2,x
                cmpd    #64
                lbhi    ci_err
                stb     CI_KS,u
                ldd     4,x
                cmpd    #64
                lbhi    ci_err
                stb     CI_N,u                  ; (仮に終了 k)
; 中心・半径・色・機能
                ldd     CI_AX,u
                ldx     CI_AY,u
                lbsr    gfx_clip
                std     CI_CX,u
                stx     CI_CY,u
                ldd     CI_AR,u
                lbmi    ci_err
                std     CI_R,u
                ldd     CI_ACL,u
                cmpd    #-1
                bne     ci_cl
                ldx     #WK_GFX
                ldb     GFX_FG,x
                bra     ci_cl_set
ci_cl
                cmpd    #7
                lbhi    ci_err
ci_cl_set
                stb     CI_CL,u
                ldd     CI_AFN,u
                cmpd    #-1
                bne     ci_fn
                ldd     #0
ci_fn
                cmpd    #4
                lbhi    ci_err
                stb     CI_FN,u
; k の範囲: 開始 = 終了なら全周 0〜64
                clr     CI_FULL,u
                lda     CI_KS,u
                ldb     CI_N,u                  ; 終了 k
                cmpa    CI_N,u
                bne     ci_arc
                inc     CI_FULL,u
                clr     CI_KS,u
                ldb     #65
                bra     ci_n_set
ci_arc
                cmpb    CI_KS,u
                bhs     ci_arc_n
                addb    #64                     ; 開始 > 終了: 0 を越えて回る
ci_arc_n
                subb    CI_KS,u
                incb                            ; 頂点の数 = 終了 − 開始 + 1
ci_n_set
                stb     CI_N,u
; 頂点を求める
                clr     CI_I,u
ci_vloop
                lda     CI_KS,u
                adda    CI_I,u
                lbsr    ci_vtx                  ; D = X、X = Y
                pshs    d
                ldb     CI_I,u
                lda     #4
                mul
                leay    CI_VTX,u
                leay    d,y
                puls    d
                std     ,y
                stx     2,y
                inc     CI_I,u
                lda     CI_I,u
                cmpa    CI_N,u
                blo     ci_vloop
                tst     CI_AF+1,u
                lbne    ci_fill
; 輪郭: CHAIN を 30 点ずつ (つなぎ目の点は両方に入れる)
                clr     CI_I,u                  ; 送る最初の頂点
ci_chain
                ldb     CI_N,u
                subb    CI_I,u                  ; 残りの頂点の数
                cmpb    #2
                lblo    ci_done
                cmpb    #30
                bls     ci_chain_n
                ldb     #30
ci_chain_n
                stb     CI_LIST+4,u             ; N
                clr     CI_LIST+0,u
                lda     #SCMD_CHAIN
                sta     CI_LIST+1,u             ; CHAIN
                lda     CI_CL,u
                sta     CI_LIST+2,u
                lda     CI_FN,u
                sta     CI_LIST+3,u
                lda     #4
                mul                             ; 点のバイト数
                tfr     d,y                     ; Y = 残りバイト数
                ldb     CI_I,u
                lda     #4
                mul
                leax    CI_VTX,u
                leax    d,x                     ; 写し元
                pshs    u
                leau    CI_LIST+5,u             ; 写し先
ci_chain_cp
                lda     ,x+
                sta     ,u+
                leay    -1,y
                bne     ci_chain_cp
                puls    u
                ldb     CI_LIST+4,u
                lda     #4
                mul
                addb    #5
                leax    CI_LIST,u
                clra
                lbsr    gfx_xfer
                lda     CI_LIST+4,u
                deca                            ; 最後の点から次を始める
                adda    CI_I,u
                sta     CI_I,u
                bra     ci_chain
; 塗り: 各辺の点へ中心から LINE
ci_fill
                clr     0+CI_LIST,u
                lda     #SCMD_LINE
                sta     CI_LIST+1,u             ; LINE
                lda     CI_CL,u
                sta     CI_LIST+2,u
                lda     CI_FN,u
                sta     CI_LIST+3,u
                ldd     CI_CX,u
                std     CI_LIST+4,u
                ldd     CI_CY,u
                std     CI_LIST+6,u
                clr     CI_LIST+12,u            ; 直線
                tst     CI_FULL,u
                bne     ci_fill_arc
                ldd     CI_CX,u                 ; 円弧: 中心 → 始点
                std     CI_BX,u
                ldd     CI_CY,u
                std     CI_BY,u
                ldd     CI_VTX,u
                std     CI_BX1,u
                ldd     CI_VTX+2,u
                std     CI_BY1,u
                lbsr    ci_edge
ci_fill_arc
                clr     CI_I,u
ci_fill_loop
                ldb     CI_I,u
                incb
                cmpb    CI_N,u
                bhs     ci_fill_end
                decb
                lda     #4
                mul
                leax    CI_VTX,u
                leax    d,x
                ldd     ,x
                std     CI_BX,u
                ldd     2,x
                std     CI_BY,u
                ldd     4,x
                std     CI_BX1,u
                ldd     6,x
                std     CI_BY1,u
                lbsr    ci_edge
                inc     CI_I,u
                bra     ci_fill_loop
ci_fill_end
                tst     CI_FULL,u
                bne     ci_done
                ldb     CI_N,u                  ; 円弧: 終点 → 中心
                decb
                lda     #4
                mul
                leax    CI_VTX,u
                leax    d,x
                ldd     ,x
                std     CI_BX,u
                ldd     2,x
                std     CI_BY,u
                ldd     CI_CX,u
                std     CI_BX1,u
                ldd     CI_CY,u
                std     CI_BY1,u
                lbsr    ci_edge
ci_done
                leas    CI_SIZE,s
                puls    u,pc
ci_err
                lda     #ERR_ILLFUNC
                lbra    err_raise

; ---- 下請け: 辺 (BX,BY) → (BX1,BY1) の各点へ中心から LINE を引く。縦の差が横の差より大きければ
;      両端を入れ替えてからたどる。U = 枠。A, B, X, Y, CC 破壊
ci_edge
                ldd     CI_BX1,u
                subd    CI_BX,u
                bpl     ci_e_dxp
                coma
                comb
                addd    #1
ci_e_dxp
                std     CI_BDX,u
                ldd     CI_BY1,u
                subd    CI_BY,u
                bpl     ci_e_dyp
                coma
                comb
                addd    #1
ci_e_dyp
                std     CI_BDY,u
                cmpd    CI_BDX,u
                ble     ci_e_dir                ; 縦の差 ≦ 横の差ならそのまま
                ldd     CI_BX,u                 ; 入れ替え
                ldx     CI_BX1,u
                std     CI_BX1,u
                stx     CI_BX,u
                ldd     CI_BY,u
                ldx     CI_BY1,u
                std     CI_BY1,u
                stx     CI_BY,u
ci_e_dir
                ldd     #1
                std     CI_BSX,u
                std     CI_BSY,u
                ldd     CI_BX1,u
                cmpd    CI_BX,u
                bge     ci_e_sy
                ldd     #-1
                std     CI_BSX,u
ci_e_sy
                ldd     CI_BY1,u
                cmpd    CI_BY,u
                bge     ci_e_err
                ldd     #-1
                std     CI_BSY,u
ci_e_err
; 短い方の差 × 2 > 長い方の差 なら 0 方向へ切り捨てる DDA、それ以外は誤差を持ち越す方式でたどる
                ldd     CI_BDX,u
                cmpd    CI_BDY,u
                bhs     ci_e_xmaj
                aslb                            ; 縦が長い: 2·|dx| と |dy|
                rola
                cmpd    CI_BDY,u
                lbls    ci_e_bres
                lda     #1
                sta     CI_MAG,u                ; 縦が長い DDA
                ldd     CI_BDY,u
                bra     ci_e_dda
ci_e_xmaj
                ldd     CI_BDY,u                ; 横が長いか等しい: 2·|dy| と |dx|
                aslb
                rola
                cmpd    CI_BDX,u
                lbls    ci_e_bres
                clr     CI_MAG,u                ; 横が長い DDA
                ldd     CI_BDX,u
ci_e_dda
                std     CI_E2,u                 ; 残りの歩数 n
                ldd     #0
                std     CI_ERR,u                ; 端数
ci_e_dloop
                lbsr    ci_e_plot
                ldd     CI_E2,u
                lbeq    ci_e_done
                subd    #1
                std     CI_E2,u
                tst     CI_MAG,u
                bne     ci_e_dy
                ldd     CI_BX,u                 ; 長い方 (横) を 1 歩
                addd    CI_BSX,u
                std     CI_BX,u
                ldd     CI_ERR,u
                addd    CI_BDY,u
                cmpd    CI_BDX,u
                blo     ci_e_dx_keep
                subd    CI_BDX,u                ; 端数が n に達したら短い方 (縦) を 1 歩
                std     CI_ERR,u
                ldd     CI_BY,u
                addd    CI_BSY,u
                std     CI_BY,u
                bra     ci_e_dloop
ci_e_dx_keep
                std     CI_ERR,u
                bra     ci_e_dloop
ci_e_dy
                ldd     CI_BY,u                 ; 長い方 (縦) を 1 歩
                addd    CI_BSY,u
                std     CI_BY,u
                ldd     CI_ERR,u
                addd    CI_BDX,u
                cmpd    CI_BDY,u
                blo     ci_e_dy_keep
                subd    CI_BDY,u
                std     CI_ERR,u
                ldd     CI_BX,u
                addd    CI_BSX,u
                std     CI_BX,u
                bra     ci_e_dloop
ci_e_dy_keep
                std     CI_ERR,u
                bra     ci_e_dloop
ci_e_bres
                ldd     CI_BDX,u
                subd    CI_BDY,u
                std     CI_ERR,u                ; err = dx − dy
ci_e_loop
                lbsr    ci_e_plot
                ldd     CI_BX,u
                cmpd    CI_BX1,u
                bne     ci_e_step
                ldd     CI_BY,u
                cmpd    CI_BY1,u
                lbeq    ci_e_done
ci_e_step
                ldd     CI_ERR,u
                aslb
                rola
                std     CI_E2,u                 ; e2 = 2·err
                addd    CI_BDY,u                ; e2 > −dy ⇔ e2 + dy > 0
                ble     ci_e_noy
                ldd     CI_ERR,u
                subd    CI_BDY,u
                std     CI_ERR,u
                ldd     CI_BX,u
                addd    CI_BSX,u
                std     CI_BX,u
ci_e_noy
                ldd     CI_E2,u                 ; e2 < dx
                cmpd    CI_BDX,u
                bge     ci_e_loop
                ldd     CI_ERR,u
                addd    CI_BDX,u
                std     CI_ERR,u
                ldd     CI_BY,u
                addd    CI_BSY,u
                std     CI_BY,u
                bra     ci_e_loop
ci_e_done
                rts
; 中心 → (BX,BY) の LINE を送る。A, B, X, Y, CC 破壊
ci_e_plot
                ldd     CI_BX,u
                std     CI_LIST+8,u
                ldd     CI_BY,u
                std     CI_LIST+10,u
                leax    CI_LIST,u
                ldb     #13
                clra
                lbra    gfx_xfer

; ---- 下請け: 頂点 k (A = 0〜128) → D = X、X = Y (画面の中へ寄せたもの)。U = 枠。A, B, X, Y, CC 破壊
ci_vtx
                anda    #63
                pshs    a                       ; 0,s = k mod 64
                anda    #15                     ; m
                lbsr    ci_mag                  ; D = trunc(R·sin(mπ/32))
                std     CI_BDX,u                ; (作業) s = R·sin(m)
                lda     ,s
                anda    #15
                nega
                adda    #16                     ; 16 − m
                lbsr    ci_mag
                std     CI_BDY,u                ; (作業) c = R·cos(m) = R·sin(16 − m)
                puls    a
                lsra
                lsra
                lsra
                lsra                            ; 象限
                pshs    a
                bita    #1
                beq     ci_v_q02
                ldd     CI_BDX,u                ; 象限 1・3: 横の大きさ = s、縦の大きさ = c
                std     CI_E2,u
                ldd     CI_BDY,u
                bra     ci_v_sel
ci_v_q02
                ldd     CI_BDY,u                ; 象限 0・2: 横の大きさ = c、縦の大きさ = s
                std     CI_E2,u
                ldd     CI_BDX,u
ci_v_sel
                lbsr    ci_ratio                ; D = trunc(Q·縦 / 256)
                std     CI_ERR,u                ; (作業) 縦の大きさ
; 符号: 横は象限 1・2 が負、縦は象限 2・3 が負
                lda     ,s
                cmpa    #1
                beq     ci_v_xneg
                cmpa    #2
                bne     ci_v_xpos
ci_v_xneg
                ldd     #0
                subd    CI_E2,u
                std     CI_E2,u
ci_v_xpos
                lda     ,s+
                cmpa    #2
                blo     ci_v_ypos
                ldd     #0
                subd    CI_ERR,u
                std     CI_ERR,u
ci_v_ypos
                ldd     CI_CY,u                 ; 縦 = CY + dy を 0〜199 へ
                addd    CI_ERR,u
                bvc     ci_v_y1
                ldd     #199                    ; (あふれは正の側だけ)
ci_v_y1
                bpl     ci_v_y2
                ldd     #0
ci_v_y2
                cmpd    #199
                ble     ci_v_y3
                ldd     #199
ci_v_y3
                tfr     d,x
                ldd     CI_CX,u                 ; 横 = CX + dx を 0〜639 へ
                addd    CI_E2,u
                bvc     ci_v_x1
                ldd     #639
ci_v_x1
                bpl     ci_v_x2
                ldd     #0
ci_v_x2
                cmpd    #639
                ble     ci_v_x3
                ldd     #639
ci_v_x3
                rts

; ---- 下請け: D = trunc(R·sin(Aπ/32)) (A = 0〜16)。表は sin を 2^24 倍して丸めた 24 ビット。
;      A = 16 は R そのもの。U = 枠。A, B, X, Y, CC 破壊
ci_mag
                cmpa    #16
                bne     ci_m_tbl
                ldd     CI_R,u
                rts
ci_m_tbl
                ldb     #3
                mul
                leax    ci_sin,pcr
                leax    d,x                     ; X = 表の 3 B (上位から)
                clr     CI_ACC+0,u
                clr     CI_ACC+1,u
                clr     CI_ACC+2,u
                clr     CI_ACC+3,u
                clr     CI_ACC+4,u              ; ACC = 40 ビットの積 (上位から)
                leay    CI_ACC+3,u              ; 表の下位バイトの積を置く位置
                ldb     2,x
                bsr     ci_m_row
                leay    CI_ACC+2,u
                ldb     1,x
                bsr     ci_m_row
                leay    CI_ACC+1,u
                ldb     ,x
                bsr     ci_m_row
                ldd     CI_ACC+0,u              ; 2^24 で割った整数部
                rts
; R (16 ビット) × B を Y−1〜Y+1 の 3 バイトに足し込む (Y は R の下位 × B の上位バイトの位置)。
; 繰り上がりは上位のバイトへ順に送る (積の全体は 40 ビットに収まるので ACC の外へは出ない)
ci_m_row
                pshs    b
                lda     CI_R+1,u
                mul                             ; R 下位 × B
                addd    ,y
                std     ,y
                bcc     ci_m_r1
                pshs    y
                leay    -1,y
                bsr     ci_m_carry
                puls    y
ci_m_r1
                puls    b
                lda     CI_R,u
                mul                             ; R 上位 × B
                addd    -1,y
                std     -1,y
                bcc     ci_m_r2
                pshs    y
                leay    -2,y
                bsr     ci_m_carry
                puls    y
ci_m_r2
                rts
; Y のバイトに 1 を足し、0 に戻ったら 1 つ上位へ続ける。Y, CC 破壊
ci_m_carry
                inc     ,y
                bne     ci_m_c_done
                leay    -1,y
                bra     ci_m_carry
ci_m_c_done
                rts

; ---- 下請け: D = trunc(Q·D / 256) (D ≧ 0、Q = 0〜256)。U = 枠。A, B, X, CC 破壊。Y 保存
ci_ratio
                std     CI_MAG,u
                ldb     CI_Q,u
                bne     ci_r_one                ; Q = 256 はそのまま
                ldb     CI_Q+1,u
                lda     CI_MAG+1,u
                mul                             ; 下位 × Q
                sta     CI_ACC+1,u              ; 上位バイトだけが整数部へ繰り上がる
                ldb     CI_Q+1,u
                lda     CI_MAG,u
                mul                             ; 上位 × Q
                addb    CI_ACC+1,u
                adca    #0
                rts
ci_r_one
                ldd     CI_MAG,u
                rts

; sin(kπ/32) × 2^24 (k = 0〜15) の丸め値、各 3 B (上位から)
ci_sin
                fcb     $00,$00,$00,$19,$17,$A7,$31,$F1,$70,$4A,$50,$19
                fcb     $61,$F7,$8B,$78,$AD,$75,$8E,$39,$DA,$A2,$67,$99
                fcb     $B5,$04,$F3,$C5,$E4,$03,$D4,$DB,$31,$E1,$C5,$98
                fcb     $EC,$83,$5E,$F4,$FA,$0B,$FB,$14,$BE,$FE,$C4,$6D

                end
