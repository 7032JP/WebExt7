; #target fm77av の初期化 (prog_main の先頭)
;
;
; 機種判定は $FD12 ビット 6 を 0 と 1 で書いて読み戻す。
; サブモニタはタイプ A にする (av_screen)。
; 入口: なし / 出口: A, B, X, Y, CC 破壊。U 保存。AV でなければ案内を出して止まる (戻らない)
; 持ち越し: なし

                include "ABI.inc"

                section av_init
                export  av_init
                import  av_opn_wr
                import  av_screen
                import  con_print_raw
                import  core_end

OPN_R_JOYDIR    equ     15              ; R15: ジョイスティックの向き
OPN_R_MIXER     equ     7               ; R7: ミキサ (上位 2 ビットは I/O の向き)
OPN_R_TIMER     equ     $27             ; R39: タイマー制御
OPN_R_KEY       equ     $28             ; R40: キーオン
OPN_R_TL_FIRST  equ     $40             ; トータルレベルの先頭
OPN_R_TL_LAST   equ     $4E             ; トータルレベルの末尾
OPN_TIMER_STOP  equ     $30             ; タイマーの停止とフラグのリセット
OPN_TL_MIN      equ     $7F             ; 音量を最小に
JOY_INIT_R15    equ     $3F
JOY_INIT_R7     equ     $BF

av_init
; 機種判定
                clr     IO_SUBMODE
                lda     IO_SUBMODE
                bita    #SUBMODE_320
                lbne    init_no_av
                lda     #SUBMODE_320
                sta     IO_SUBMODE
                lda     IO_SUBMODE
                clr     IO_SUBMODE
                bita    #SUBMODE_320
                lbeq    init_no_av
                lda     #MACH_FM77AV
                sta     <WK_MACHINE
; WK_AV を 0 に
                ldx     #WK_AV
                ldb     #16
init_clr
                clr     ,x+
                decb
                bne     init_clr
; OPN のタイマーを止める
                lda     #OPN_R_TIMER
                ldb     #OPN_TIMER_STOP
                lbsr    av_opn_wr
; FM 3 チャンネルを KEY OFF
                lda     #OPN_R_KEY
                clrb
init_key
                lbsr    av_opn_wr
                incb
                cmpb    #3
                bne     init_key
; 音量を絞る
                lda     #OPN_R_TL_FIRST
                ldb     #OPN_TL_MIN
init_tl
                lbsr    av_opn_wr
                inca
                cmpa    #OPN_R_TL_LAST+1
                bne     init_tl
; ジョイスティックの初期値
                lda     #OPN_R_JOYDIR
                ldb     #JOY_INIT_R15
                lbsr    av_opn_wr
                lda     #OPN_R_MIXER
                ldb     #JOY_INIT_R7
                lbsr    av_opn_wr
; ALU の既定値 (PSET、色 7、マスクなし)
                ldx     #WK_AV
                lda     #$80
                sta     AV_ALUCMD,x
                lda     #7
                sta     AV_ALUCOL,x
; タイプ A へ切り替える
                clra
                clrb
                lbra    av_screen

init_no_av
                lda     #MACH_FM7
                sta     <WK_MACHINE
                leax    init_msg,pcr
                ldb     #init_msg_len
                lbsr    con_print_raw
                lbra    core_end

init_msg
                fcc     "This program requires FM77AV"
init_msg_len    equ     *-init_msg

                end
