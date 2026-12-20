package com.astralpath.nativeapp

/**
 * 分享接收暂存（审计 §7.1）：系统分享把文本交给原生壳后先放这里，
 * 藏书阁页提供「导入分享文本」按钮消费；内容按不可信导入处理（见 shared/untrusted.js 口径）。
 */
object ShareInbox {
    var text: String? = null

    fun take(): String? {
        val t = text
        text = null
        return t
    }
}
