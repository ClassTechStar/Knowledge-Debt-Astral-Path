package com.astralpath.app

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.content.pm.PackageManager
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.PermissionRequest
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.webkit.WebViewAssetLoader
import androidx.core.content.ContextCompat

/**
 * 与 Windows（WebView2）/ Web 完全同构：
 * 加载同一份 www/index.html，UI 与前端逻辑逐字节一致。
 * Android 仅作壳 + 性能（硬件加速、DOM 存储、无缩放抖动）。
 */
class MainActivity : AppCompatActivity() {
    private lateinit var web: WebView
    private lateinit var assetLoader: WebViewAssetLoader

    // ── 实时拍照：WebView 内 getUserMedia 的权限桥 ──
    // 最小权限：只授予 VIDEO_CAPTURE；音频与其余资源一律拒绝。
    // 用户拒绝时 deny() 会让前端 getUserMedia 抛异常，页面已有「改用图片导入/截图粘贴」降级提示。
    private var pendingCameraPermissionRequest: PermissionRequest? = null
    private val cameraPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            val req = pendingCameraPermissionRequest
            pendingCameraPermissionRequest = null
            if (granted) {
                req?.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
            } else {
                req?.deny()
            }
        }

    // ── 文件选择支持：<input type="file"> 依赖 WebChromeClient.onShowFileChooser ──
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val fileChooserLauncher =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val cb = filePathCallback
            filePathCallback = null
            if (cb == null) return@registerForActivityResult
            val uris = if (result.resultCode == Activity.RESULT_OK) parsePickerResult(result.data) else null
            android.util.Log.i(
                "AstralPathPicker",
                "picker result: code=${result.resultCode} dataUri=${result.data?.data} " +
                    "clip=${result.data?.clipData} extras=${result.data?.extras?.keySet()} uris=${uris?.contentToString()}"
            )
            // 验证返回的 content:// URI 在本进程是否真的可读（诊断 MIUI“安全访问”授权链路）
            uris?.forEach { u ->
                runCatching {
                    val name = contentResolver.query(u, null, null, null, null)?.use { c ->
                        if (c.moveToFirst()) c.getString(c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME)) else null
                    }
                    val readable = contentResolver.openInputStream(u)?.use { s -> s.read() >= 0 } == true
                    android.util.Log.i("AstralPathPicker", "uri=$u name=$name readable=$readable")
                }.onFailure { android.util.Log.w("AstralPathPicker", "uri=$u check failed: $it") }
            }
            cb.onReceiveValue(uris ?: arrayOf())
        }

    /**
     * 解析文件选择器返回的 URI。
     * AOSP DocumentsUI 把 URI 放在 intent.data / ClipData，FileChooserParams.parseResult 可直接解析；
     * 但 MIUI/HyperOS 的“安全访问”选择链路（photopicker → fileexplorer）把 URI 放进
     * Intent.EXTRA_STREAM（ArrayList 或单个 Uri）返回，parseResult 拿到 null，
     * 于是在 WebView 的 input type=file 上永远收不到文件（change 事件不触发）。
     */
    private fun parsePickerResult(data: Intent?): Array<Uri>? {
        if (data == null) return null
        WebChromeClient.FileChooserParams.parseResult(Activity.RESULT_OK, data)?.let {
            if (it.isNotEmpty()) return it
        }
        val out = ArrayList<Uri>()
        when (val stream = data.extras?.get(Intent.EXTRA_STREAM)) {
            is Uri -> out.add(stream)
            is List<*> -> for (item in stream) when (item) {
                is Uri -> out.add(item)
                is String -> runCatching { Uri.parse(item) }.getOrNull()?.let { u -> out.add(u) }
            }
        }
        return if (out.isNotEmpty()) out.toTypedArray() else null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        web = WebView(this).apply {
            // 性能：强制硬件层，列表/滚动更顺
            setLayerType(android.view.View.LAYER_TYPE_HARDWARE, null)
        }
        setContentView(web)
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = true
            // 文件选择器返回的是 content:// URI，必须允许 WebView 读取
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            textZoom = 100
            mediaPlaybackRequiresUserGesture = false
            // 大页 DOM 更稳
            setGeolocationEnabled(false)
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(view: WebView?, url: String?, message: String?, result: android.webkit.JsResult?): Boolean {
                Toast.makeText(this@MainActivity, message ?: "", Toast.LENGTH_SHORT).show()
                result?.confirm()
                return true
            }

            /**
             * 实时拍照权限：页面调用 getUserMedia({video}) 时触发。
             * 不实现此回调时 WebView 会直接拒绝，Web 端的「拍照识别」按钮永远打不开相机。
             */
            override fun onPermissionRequest(request: PermissionRequest?) {
                val req = request ?: return
                val wantsVideo = req.resources?.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) == true
                if (!wantsVideo) {
                    req.deny()
                    return
                }
                val granted = ContextCompat.checkSelfPermission(
                    this@MainActivity, android.Manifest.permission.CAMERA
                ) == PackageManager.PERMISSION_GRANTED
                if (granted) {
                    req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                } else {
                    // 防重复弹窗：上一次未处理的请求先拒绝
                    pendingCameraPermissionRequest?.deny()
                    pendingCameraPermissionRequest = req
                    cameraPermissionLauncher.launch(android.Manifest.permission.CAMERA)
                }
            }

            override fun onConsoleMessage(consoleMessage: android.webkit.ConsoleMessage?): Boolean {
                android.util.Log.w(
                    "AstralPathJS",
                    "[${consoleMessage?.messageLevel()}] ${consoleMessage?.message()} @ ${consoleMessage?.sourceId()}:${consoleMessage?.lineNumber()}"
                )
                return true
            }

            /**
             * 文件选择（藏书阁「上传并解析」）：
             * 不实现此回调时 <input type="file"> 在 Android WebView 上点击完全无响应。
             */
            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                params: FileChooserParams?
            ): Boolean {
                // 防重复回调：上一次未消费的回调先置空，避免 WebView 后续拒绝再次触发
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback ?: return false
                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    // 前端 accept=.pdf,.txt,.md…（扩展名形式），映射为 MIME 以便 DocumentsUI 过滤
                    putExtra(Intent.EXTRA_MIME_TYPES, arrayOf(
                        "application/pdf", "text/plain", "text/markdown",
                        "application/x-pdf", "text/x-markdown",
                        // 试卷作业页的「图片导入」入口 accept="image/*"；
                        // 不加入 image/* 时相机降级路线在 Android WebView 里选不到任何图片
                        "image/*"
                    ))
                    if (params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }
                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: ActivityNotFoundException) {
                    // 无系统文件选择器时回退为不过滤类型再试一次
                    try {
                        fileChooserLauncher.launch(Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE); type = "*/*"
                            if (params?.mode == FileChooserParams.MODE_OPEN_MULTIPLE) putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        })
                        true
                    } catch (_: Exception) {
                        filePathCallback = null
                        Toast.makeText(this@MainActivity, "系统未提供文件选择器", Toast.LENGTH_SHORT).show()
                        false
                    }
                }
            }
        }
        web.webViewClient = object : WebViewClient() {
            // 导航白名单：只允许本地资产域，外链交给系统浏览器
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host ?: ""
                return if (host == "appassets.androidplatform.net") false
                else {
                    try {
                        startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) { /* 无浏览器时忽略 */ }
                    true
                }
            }
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val uri = request?.url ?: return null
                return if (uri.host == "appassets.androidplatform.net") assetLoader.shouldInterceptRequest(uri)
                else super.shouldInterceptRequest(view, request)
            }
        }

        // 同一份前端：与 Web/Desktop 的 index.html 逐字节一致（sync-monolith-html.ps1 md5 门禁）。
        // P2 审计 M6：壳不再注入任何脚本改写前端语义（原 injectOffline 注入的
        // __ASTRALPATH_OFFLINE__ 旗标当前页面早已不读取）——壳只做纯加载器。
        web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
        handleShareIntent(intent)
    }

    /**
     * 分享接收（审计 §7.1）：壳只做接收与转交，业务在同一导入页。
     * 把 text/plain、image/*、application/pdf 归一成 JSON 载荷交给页面
     * shared/share-ingest.js（标 untrusted_ingest + MIME 白名单校验）。
     */
    private fun handleShareIntent(intent: Intent?) {
        val i = intent ?: return
        val action = i.action ?: return
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return
        val type = i.type ?: "text/plain"
        val payloads = org.json.JSONArray()
        if (action == Intent.ACTION_SEND) {
            val text = i.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()
            if (!text.isNullOrBlank()) {
                payloads.put(org.json.JSONObject().put("type", "text").put("mime", type).put("text", text).put("name", "分享文本"))
            }
            val stream: Uri? = if (android.os.Build.VERSION.SDK_INT >= 33) {
                i.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION") i.getParcelableExtra(Intent.EXTRA_STREAM)
            }
            if (stream != null) {
                val kind = if (type.startsWith("image/")) "image" else "pdf"
                payloads.put(org.json.JSONObject().put("type", kind).put("mime", type).put("name", "分享文件").put("uri", stream.toString()))
            }
        } else {
            val streams: ArrayList<Uri>? = if (android.os.Build.VERSION.SDK_INT >= 33) {
                i.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
            } else {
                @Suppress("DEPRECATION") i.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
            }
            streams?.forEach { u ->
                val kind = if (type.startsWith("image/")) "image" else "pdf"
                payloads.put(org.json.JSONObject().put("type", kind).put("mime", type).put("name", "分享文件").put("uri", u.toString()))
            }
        }
        if (payloads.length() == 0) return
        val js = "window.__AP_SHARED_PENDING__=(window.__AP_SHARED_PENDING__||[]).concat($payloads);" +
            "(window.__AP_SHARED_PENDING__||[]).forEach(function(p){if(window.__AP_SHARE_RECEIVE__)window.__AP_SHARE_RECEIVE__(p);});" +
            "window.__AP_SHARED_PENDING__=[];"
        web.post { web.evaluateJavascript(js, null) }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleShareIntent(intent)
    }

    override fun onPause() {
        web.onPause()
        super.onPause()
    }

    override fun onResume() {
        web.onResume()
        super.onResume()
    }

    override fun onDestroy() {
        web.destroy()
        super.onDestroy()
    }
}
