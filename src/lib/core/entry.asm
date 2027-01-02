; エントリスタブ
;
; LOADM ",,R" (または IPL) からここへ飛んで来る。イメージ先頭 = core_entry。
;
; 入口: なし (レジスタ・S・DP・CC は不定とみなす)
; 出口: prog_main へ LBRA (戻らない)。到達時 S=$FC80、DP=$00、I=0、F=1
; 持ち越し: なし (X は con_init を呼ぶ前にワークへ保存済み)
; 到達時のワーク : WK_HEAPTOP = WK_HEAP、WK_STRSP = 0、WK_ERL / WK_ONERR / WK_ERRFLAG / WK_STMT /
;   WK_DATAPTR / WK_DATALINE / WK_USING = 0、WK_STMTS = STACK_INIT、WK_STRTMP の 48 B = 0
;   WK_ROW と $10〜$17・$30〜$3D・$C3〜$D6 = 0、WK_WIDTH = 40、WK_LINES = 20、
;   WK_DATE = "00/00/00"、WK_PALETTE とパレット = 0〜7、$FD37 = 0、WK_GFX の既定値、
;   WK_LIBBSS = WK_HEAPEND、LIBBSS の 1024 B = 0、WK_IRQMASK = IRQMASK_KEY
; プログラム側が用意する外部シンボル (コンパイラが生成する):
;   prog_main        本体の入口
;   prog_bss_size    FDB  BSS の大きさ (バイト)
;   prog_heap_size   FDB  文字列ヒープの大きさ (バイト)

                include "ABI.inc"

                section core_entry
                export  core_entry
                import  prog_main
                import  prog_bss_size
                import  prog_heap_size
                import  core_imgend
                import  core_irq
                import  core_rti
                import  core_psg_mute
                import  con_init

core_entry
; IRQ/FIRQ 禁止
                orcc    #$50
; イメージ基点を PC 相対で確定 (保存は DP 設定後)
                leax    core_entry,pcr
; S スタックを共有 RAM 直下に、DP を $00 に
                lds     #STACK_INIT
                clra
                tfr     a,dp
                stx     <WK_IMGBASE
; RAM モードへ移行 ($FD0F へ書き込み = RAM モード。値は何でもよい)
                clr     IO_BANK
; ベクタ設定 ($FFF2〜$FFFD。PC 相対で求めた絶対アドレスを書く)
;      AV ではブート RAM ($FE00〜$FFFF) が RO のことがあるので $FD93 bit0 を立てる。
;      FM-7 には $FD93 が無く、読み書きは無害。
;      $FFFE/$FFFF (リセット) は $FE00 固定なので触らない。
                lda     IO_AVMODE
                ora     #$01
                sta     IO_AVMODE
                leax    core_rti,pcr
                stx     VEC_SWI3
                stx     VEC_SWI2
                stx     VEC_FIRQ
                stx     VEC_SWI
                stx     VEC_NMI
                leax    core_irq,pcr
                stx     VEC_IRQ
; BSS をゼロ初期化し、ヒープ境界を設定
                leax    core_imgend,pcr
                stx     <WK_BSS
                ldd     prog_bss_size,pcr
                beq     entry_bss_done
entry_bss_loop
                clr     ,x+
                subd    #1
                bne     entry_bss_loop
entry_bss_done
                stx     <WK_HEAP
                ldd     prog_heap_size,pcr
                leax    d,x
                stx     <WK_HEAPEND
                clr     <WK_ERR
                clra
                clrb
                std     <WK_LINE                ; 行番号 0 (コンパイラが各行の先頭で更新)
                clr     <WK_COL                 ; 表示桁 0 (con_init の INIT で画面を消すので行頭)
; 文字列ヒープの空き先頭、一時ディスクリプタ、エラー処理・DATA・PRINT USING のワーク
;      (D は上の clra/clrb で 0 のまま)
                ldx     <WK_HEAP
                stx     <WK_HEAPTOP             ; 空き先頭 = ヒープ先頭
                clr     <WK_STRSP               ; 一時スロット 0 個
                std     <WK_ERL
                std     <WK_ONERR               ; ON ERROR GOTO 未設定
                clr     <WK_ERRFLAG
                std     <WK_STMT
                std     <WK_DATAPTR             ; prog_main の冒頭が prog_data に設定する
                std     <WK_DATALINE
                std     <WK_USING
                ldx     #STACK_INIT
                stx     <WK_STMTS               ; 文の先頭での S (ON ERROR GOTO を使うプログラムが更新)
                ldx     #WK_STRTMP
                ldb     #STRTMP_SIZE
entry_strtmp_loop
                clr     ,x+                     ; 一時ディスクリプタ 16 スロットを 0 に
                decb
                bne     entry_strtmp_loop
; 浮動小数の領域・表示行・桁数・IRQ 用ワーク・共通ワーク・LIBBSS
                clr     <WK_ROW
                ldx     #WK_FAC
                ldb     #WK_FAC_SIZE
entry_fac_loop
                clr     ,x+                     ; 浮動小数の領域 A ($10〜$17)
                decb
                bne     entry_fac_loop
                ldx     #WK_FLT
                ldb     #WK_FLT_SIZE
entry_flt_loop
                clr     ,x+                     ; 浮動小数の領域 B ($30〜$3D)
                decb
                bne     entry_flt_loop
                lda     #CON_WIDTH
                sta     <WK_WIDTH
                lda     #CON_LINES
                sta     <WK_LINES
                ldx     #WK_IRQ_CLR
                ldb     #WK_IRQ_CLR_N
entry_irqw_loop
                clr     ,x+                     ; 掛け金・イベント・計数・音の状態 ($C3〜$D6)
                decb
                bne     entry_irqw_loop
                ldx     #WK_DATE                ; DATE$ の初期値 "00/00/00"
                ldd     #$3030
                std     ,x
                std     3,x
                std     6,x
                lda     #$2F
                sta     2,x
                sta     5,x
                ldx     #WK_PALETTE             ; パレットは電源投入時と同じ 0〜7
                ldy     #IO_PALETTE
                clra
entry_pal_loop
                sta     ,x+
                sta     ,y+
                inca
                cmpa    #8
                bne     entry_pal_loop
                clr     IO_MULTIPAGE            ; 全面を CPU に接続し全面を表示
                ldx     #WK_GFX
                ldb     #16
entry_gfx_loop
                clr     ,x+
                decb
                bne     entry_gfx_loop
                ldx     #WK_GFX
                lda     #7
                sta     GFX_FG,x                ; 前景 7、背景 0、書き込み面・表示面 7
                sta     GFX_WMASK,x
                sta     GFX_DMASK,x
                lda     #CON_LINES
                sta     GFX_CLINES,x
                ldx     <WK_HEAPEND             ; LIBBSS はヒープ末尾の直後
                stx     <WK_LIBBSS
                ldd     #LIBBSS_SIZE
entry_lib_loop
                clr     ,x+
                subd    #1
                bne     entry_lib_loop
; サブ CPU を既知状態へ (CANCEL → INIT 40 桁 20 行 → CONSOLE CONTROL)
                lbsr    con_init
; PSG 全レジスタ初期化・消音
                lbsr    core_psg_mute
; 機種フラグに「未判定」を置く
                lda     #MACH_UNKNOWN
                sta     <WK_MACHINE
; 機種判定と AV の初期化は、#target fm77av のとき av の初期化ルーチンが行う
; 割り込み許可
;      キー IRQ のみ許可 ($FD02 bit0)。
;      ローダーが残した未処理のキーデータを一度空読みして捨て、バッファを空にする。
;      FIRQ (BREAK / ATTENTION) は F をマスクしたままにする:
;      BREAK は無視する。
                clr     <WK_KEYBUF
                lda     IO_KEYDATA
                lda     #IRQMASK_KEY
                sta     <WK_IRQMASK             ; $FD02 は書き込み専用なので写しを持つ
                sta     IO_IRQMASK
                andcc   #$EF
                lbra    prog_main

                end
