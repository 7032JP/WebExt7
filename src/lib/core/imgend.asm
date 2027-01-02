; イメージ末尾の目印
;
; リンク時に必ず最後のセクションに置く (リンクの並びの末尾)。
; core_entry が `LEAX core_imgend,PCR` で実行時の BSS 先頭を求める。コードは含まない。
; 入口: なし (ラベルのみ) / 出口: なし

                section core_imgend
                export  core_imgend

core_imgend

                end
