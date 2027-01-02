; サブシステムコマンド発行 (パラメータ付き)
;
;
; 入口: A = コマンドコード、X = パラメータ列 (相対 3 から順に置く)、B = バイト数 (0〜125)
; 出口: 完了 (BUSY が落ちる) まで待ってから戻る。X, Y, CC 破壊。A, B 保存
; 持ち越し: X (パラメータ列) を con_sub_halt をまたいで持ち越す (con_sub_halt は X を保存する)。
;   A (コマンド) と B (バイト数) はスタックに置く。
; 注意: PUT ($03) は con_print_raw が専用に組み立てる (ここは使わない)

                include "ABI.inc"

                section con_subcmd
                export  con_subcmd
                import  con_sub_halt
                import  con_sub_release
                import  con_sub_wait

con_subcmd
                pshs    a,b
                lbsr    con_sub_halt
                ldb     1,s
                beq     subcmd_nopar
                ldy     #SH_PARAM
subcmd_copy
                lda     ,x+
                sta     ,y+
                decb
                bne     subcmd_copy
subcmd_nopar
                clr     SH_STAT0                ; READY REQ / ERROR CODE を 0 に
                clr     SH_STAT1                ; 継続フラグなし
                lda     ,s
                sta     SH_CMD                  ; コマンドコード
                lbsr    con_sub_release         ; 解除で実行開始
                lbsr    con_sub_wait
                puls    a,b,pc

                end
