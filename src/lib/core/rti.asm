; 空の割り込みハンドラ (SWI/SWI2/SWI3/NMI/FIRQ)
;
; FIRQ (BREAK / ATTENTION) は無視する。F はマスクしたままなので通常は呼ばれないが、
; ベクタを未設定のままにしないために置く。SWI 系・NMI も同様に何もしない。
; 入口: 割り込み / 出口: RTI (全レジスタ復元)

                section core_rti
                export  core_rti

core_rti
                rti

                end
