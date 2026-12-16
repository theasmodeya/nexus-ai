package com.nexusai.phone

import android.Manifest
import android.animation.ObjectAnimator
import android.app.Activity
import android.app.AlertDialog
import android.app.DownloadManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.URL

private var C_BG = Color.parseColor("#0B1020")
private var C_BG2 = Color.parseColor("#171233")
private var C_PANEL = Color.parseColor("#121829")
private var C_BORDER = Color.parseColor("#26304D")
private val C_TEXT = Color.parseColor("#E6E9EF")
private val C_MUTED = Color.parseColor("#9AA3B2")
private var C_ACCENT = Color.parseColor("#818CF8")
private var C_ACCENT2 = Color.parseColor("#22D3EE")
private val C_GREEN = Color.parseColor("#3ECF8E")
private val C_RED = Color.parseColor("#F06A6A")
private val C_WARN = Color.parseColor("#F59E0B")
private var C_USER_BUBBLE = Color.parseColor("#4F46E5")

private val EFFORT_LABELS = arrayOf("Default", "Minimal", "Low", "Medium", "High", "Xhigh", "Max")
private val EFFORT_IDS = arrayOf("default", "minimal", "low", "medium", "high", "xhigh", "max")

class MainActivity : Activity() {
    private lateinit var prefs: Prefs
    private val mainHandler = Handler(Looper.getMainLooper())

    // Pair screen
    private lateinit var pairLayout: LinearLayout
    private lateinit var addressEt: EditText
    private lateinit var nameEt: EditText
    private lateinit var boxesLayout: LinearLayout
    private val boxes = mutableListOf<EditText>()
    private lateinit var pairMsg: TextView
    private var pairing = false

    // Main (chats list / learn)
    private lateinit var mainLayout: LinearLayout
    private lateinit var chatsTabBtn: Button
    private lateinit var learnTabBtn: Button
    private lateinit var updateBar: LinearLayout
    private lateinit var updateText: TextView
    private var pendingRelease: GithubRelease? = null
    private var downloadId: Long = -1
    private lateinit var chatsContent: LinearLayout
    private lateinit var learnContent: LinearLayout
    private lateinit var chatsListBox: LinearLayout

    // Chat screen
    private lateinit var chatLayout: LinearLayout
    private lateinit var composerLayout: LinearLayout
    private lateinit var chatTitleTv: TextView
    private lateinit var messagesScroll: ScrollView
    private lateinit var messagesBox: LinearLayout
    private lateinit var modelSpinner: Spinner
    private lateinit var effortSpinner: Spinner
    private lateinit var modelPill: TextView
    private lateinit var effortPill: TextView
    private lateinit var inputEt: EditText
    private lateinit var sendBtn: Button
    private var currentChatId: String = ""
    private var sending = false
    private val modelKeys = mutableListOf<String>()

    private val downloadReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1)
            if (id == -1L || id != downloadId) return
            try {
                val file = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Nexus-AI-update.apk")
                val uri = FileProvider.getUriForFile(this@MainActivity, packageName + ".fileprovider", file)
                val install = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(install)
            } catch (e: Exception) {
                Toast.makeText(this@MainActivity, "Скачано в «Загрузки» — установи APK вручную", Toast.LENGTH_LONG).show()
            }
        }
    }
    private var modelsLoaded = false

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /**
     * Темы оформления. База у всех — палитра десктопного Nexus
     * (styles.css: --bg #0f1115, --bg-panel #171b24, --border #2a3142,
     * --text #e6e9ef, --accent #7c8cff). Меняется только акцент.
     */
    private fun applyTheme(name: String) {
        C_BG = Color.parseColor("#0F1115"); C_BG2 = Color.parseColor("#151821")
        C_PANEL = Color.parseColor("#171B24"); C_BORDER = Color.parseColor("#2A3142")
        C_USER_BUBBLE = Color.parseColor("#232A3A")
        when (name) {
            "ocean" -> {
                C_ACCENT = Color.parseColor("#6AB7FF"); C_ACCENT2 = Color.parseColor("#4AD6A3")
            }
            "sunset" -> {
                C_ACCENT = Color.parseColor("#FB923C"); C_ACCENT2 = Color.parseColor("#F472B6")
            }
            "mint" -> {
                C_ACCENT = Color.parseColor("#3ECF8E"); C_ACCENT2 = Color.parseColor("#A3E635")
            }
            "graphite" -> {
                C_ACCENT = Color.parseColor("#9AA3B2"); C_ACCENT2 = Color.parseColor("#E6E9EF")
            }
            else -> { // violet = дефолт десктопа Nexus: акцент #7c8cff, логотип -> #4ad6a3
                C_ACCENT = Color.parseColor("#7C8CFF"); C_ACCENT2 = Color.parseColor("#4AD6A3")
            }
        }
    }

    /** Градиентные «грани» в стиле Google Gemini: синий -> фиолетовый -> розовый. */
    private fun geminiGradient(radiusDp: Int = 0): GradientDrawable {
        val d = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            intArrayOf(
                Color.parseColor("#4285F4"),
                Color.parseColor("#9B72CB"),
                Color.parseColor("#D96570")
            )
        )
        d.shape = GradientDrawable.RECTANGLE
        d.cornerRadius = dp(radiusDp).toFloat()
        return d
    }

    private fun ovalGradient(c1: Int, c2: Int): GradientDrawable {
        val d = GradientDrawable(GradientDrawable.Orientation.TL_BR, intArrayOf(c1, c2))
        d.shape = GradientDrawable.OVAL
        return d
    }

    private fun geminiOval(): GradientDrawable {
        val d = GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            intArrayOf(Color.parseColor("#4285F4"), Color.parseColor("#9B72CB"), Color.parseColor("#D96570"))
        )
        d.shape = GradientDrawable.OVAL
        return d
    }

    /** Пилюльная кнопка в стиле Claude/Nexus: тёмная или акцентная, радиус «таблетка». */
    private fun pillButton(text: String, primary: Boolean = false): TextView {
        val t = TextView(this)
        t.text = text
        t.gravity = Gravity.CENTER
        t.textSize = 14f
        t.setTypeface(t.typeface, android.graphics.Typeface.BOLD)
        t.maxLines = 1
        t.ellipsize = android.text.TextUtils.TruncateAt.END
        t.setPadding(dp(14), dp(9), dp(14), dp(9))
        if (primary) {
            t.background = gradientBg(C_ACCENT, C_ACCENT2, 999)
            t.setTextColor(Color.WHITE)
        } else {
            t.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#343D52"), 999)
            t.setTextColor(Color.parseColor("#DFE3EB"))
        }
        t.isClickable = true
        return t
    }

    /** Круглый градиентный бейдж с искрой (логотип/герой-пусто). */
    private fun heroBadge(sizeDp: Int = 64, textSize: Float = 30f): TextView {
        val t = TextView(this)
        t.text = "✦"
        t.textSize = textSize
        t.gravity = Gravity.CENTER
        t.setTextColor(Color.WHITE)
        t.background = geminiOval()
        t.layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)).apply { rightMargin = dp(10) }
        return t
    }

    /** Пузырь пользователя как на десктопе: #232a3a, радиусы 16/16/4/16. */
    private fun userBubbleBg(): GradientDrawable {
        val d = GradientDrawable()
        d.shape = GradientDrawable.RECTANGLE
        val r16 = dp(16).toFloat(); val r4 = dp(4).toFloat()
        d.cornerRadii = floatArrayOf(r16, r16, r16, r16, r4, r4, r16, r16)
        d.setColor(Color.parseColor("#232A3A"))
        d.setStroke(dp(1), Color.parseColor("#323B52"))
        return d
    }

    /** Аватар 30dp как на десктопе: модель — градиент «N», пользователь — тёмный «Вы». */
    private fun avatarView(text: String, isUser: Boolean): TextView {
        val t = TextView(this)
        t.text = text
        t.textSize = 11f
        t.gravity = Gravity.CENTER
        t.setTypeface(t.typeface, android.graphics.Typeface.BOLD)
        if (isUser) {
            t.setTextColor(Color.parseColor("#D7DCE7"))
            t.background = roundBg(Color.parseColor("#2A3142"), null, 8)
        } else {
            t.setTextColor(Color.parseColor("#111111"))
            t.background = gradientBg(Color.parseColor("#7C8CFF"), Color.parseColor("#4AD6A3"), 8)
        }
        val lp = LinearLayout.LayoutParams(dp(30), dp(30))
        if (isUser) lp.leftMargin = dp(10) else lp.rightMargin = dp(10)
        t.layoutParams = lp
        return t
    }

    private fun gradientBg(c1: Int = C_BG, c2: Int = C_BG2, radiusDp: Int = 0): GradientDrawable {
        val d = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(c1, c2))
        d.shape = GradientDrawable.RECTANGLE
        d.cornerRadius = dp(radiusDp).toFloat()
        return d
    }

    private fun roundBg(color: Int, stroke: Int? = null, radiusDp: Int = 14): GradientDrawable {
        val d = GradientDrawable()
        d.shape = GradientDrawable.RECTANGLE
        d.cornerRadius = dp(radiusDp).toFloat()
        d.setColor(color)
        if (stroke != null) d.setStroke(dp(2), stroke)
        return d
    }

    private fun label(text: String, size: Float = 15f, color: Int = C_TEXT, bold: Boolean = false): TextView {
        val t = TextView(this)
        t.text = text
        t.textSize = size
        t.setTextColor(color)
        if (bold) t.setTypeface(t.typeface, android.graphics.Typeface.BOLD)
        return t
    }

    private fun matchParams(marginTopDp: Int = 0): LinearLayout.LayoutParams {
        val p = LinearLayout.LayoutParams(-1, -2)
        if (marginTopDp > 0) p.topMargin = dp(marginTopDp)
        return p
    }

    private fun button(text: String, bg: Int = C_ACCENT): Button {
        val b = Button(this)
        b.text = text
        b.textSize = 16f
        b.setTextColor(Color.WHITE)
        b.background = if (bg == C_ACCENT) gradientBg(C_ACCENT, C_ACCENT2, 14) else roundBg(bg)
        b.isAllCaps = false
        return b
    }

    private fun field(hint: String): EditText {
        val e = EditText(this)
        e.hint = hint
        e.setHintTextColor(C_MUTED)
        e.setTextColor(C_TEXT)
        e.textSize = 16f
        e.background = roundBg(C_PANEL, C_BORDER, 12)
        e.setPadding(dp(14), dp(12), dp(14), dp(12))
        e.setSingleLine(true)
        return e
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        applyTheme(prefs.theme)
        window.statusBarColor = C_BG

        val root = FrameLayout(this)
        root.background = gradientBg()
        pairLayout = buildPairScreen()
        mainLayout = buildMainScreen()
        chatLayout = buildChatScreen()
        root.addView(ScrollView(this).apply { addView(pairLayout); visibility = View.VISIBLE })
        // main/chat layouts are used directly (they manage their own scrolling inside)
        root.addView(mainLayout)
        root.addView(chatLayout)
        setContentView(root)
        ContextCompat.registerReceiver(
            this, downloadReceiver,
            IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )

        // Клавиатура не загораживает строку ввода: на API 30+ поднимаем композер
        // на высоту клавиатуры через WindowInsets, на старых — adjustResize (манифест).
        if (Build.VERSION.SDK_INT >= 30) {
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_NOTHING)
            root.setOnApplyWindowInsetsListener { _, insets ->
                val imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom
                val navBottom = insets.getInsets(WindowInsets.Type.navigationBars()).bottom
                composerLayout.setPadding(dp(12), dp(8), dp(12), dp(12) + maxOf(imeBottom, navBottom))
                insets
            }
        }

        addressEt.setText(prefs.baseUrl)
        val savedName = prefs.deviceName
        nameEt.setText(savedName.ifEmpty { Build.MODEL ?: "Телефон" })

        if (prefs.token.isNotEmpty() && prefs.baseUrl.isNotEmpty()) {
            showMain()
            Thread {
                val ok = Api.me(prefs)
                runOnUiThread {
                    if (ok) { refreshChats(); loadModels() }
                    else showPair("Сессия истекла или компьютер отключил этот телефон. Введите код с экрана компьютера заново.")
                }
            }.start()
        } else {
            showPair("")
        }

        checkForUpdates(false)
    }

    override fun onDestroy() {
        try { unregisterReceiver(downloadReceiver) } catch (e: Exception) { /* уже снят */ }
        super.onDestroy()
    }

    // ---------- Pair screen ----------
    private fun buildPairScreen(): LinearLayout {
        val col = LinearLayout(this)
        col.orientation = LinearLayout.VERTICAL
        col.background = roundBg(C_PANEL, null, 24)
        col.setPadding(dp(22), dp(26), dp(22), dp(22))
        col.gravity = Gravity.CENTER_HORIZONTAL

        val sparkle = heroBadge(64, 30f)
        sparkle.layoutParams = LinearLayout.LayoutParams(dp(64), dp(64)).apply {
            gravity = Gravity.CENTER_HORIZONTAL
            bottomMargin = dp(10)
        }
        col.addView(sparkle)

        val title = label("Nexus AI на телефоне", 26f, C_ACCENT, true)
        title.gravity = Gravity.CENTER
        col.addView(title, matchParams())
        val sub = label("Компьютер — хозяин. Включи на нём плагин «Телефон» и введи код из пяти квадратиков (или наведи камеру на QR). Телефон останется на связи, пока ты не завершишь сессию на компьютере.", 15f, C_MUTED)
        sub.gravity = Gravity.CENTER
        col.addView(sub, matchParams(10))

        val findBtn = button("🔎 Найти компьютер автоматически")
        findBtn.setOnClickListener { findComputer() }
        col.addView(findBtn, LinearLayout.LayoutParams(-1, dp(54)).apply { topMargin = dp(18) })

        addressEt = field("Адрес компьютера, напр. http://192.168.1.5:47831")
        addressEt.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        col.addView(addressEt, matchParams(22))

        boxesLayout = LinearLayout(this)
        boxesLayout.orientation = LinearLayout.HORIZONTAL
        boxesLayout.gravity = Gravity.CENTER
        for (i in 0 until 5) {
            val box = EditText(this)
            box.filters = arrayOf(InputFilter.LengthFilter(1))
            box.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
            box.setTextColor(C_TEXT)
            box.textSize = 26f
            box.setTypeface(box.typeface, android.graphics.Typeface.BOLD)
            box.gravity = Gravity.CENTER
            box.background = roundBg(C_PANEL, C_BORDER, 14)
            val lp = LinearLayout.LayoutParams(dp(56), dp(66))
            lp.setMargins(dp(5), 0, dp(5), 0)
            boxesLayout.addView(box, lp)
            boxes.add(box)
            val idx = i
            box.addTextChangedListener(object : TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: Editable?) {
                    val raw = s?.toString().orEmpty()
                    val filtered = raw.filter { it.isLetterOrDigit() }.uppercase().take(1)
                    if (raw != filtered) {
                        box.setText(filtered)
                        box.setSelection(filtered.length)
                        return
                    }
                    resetBoxColors()
                    if (filtered.isNotEmpty() && idx < boxes.size - 1) boxes[idx + 1].requestFocus()
                    if (boxes.all { it.text.isNotEmpty() }) tryPair()
                }
            })
        }
        val boxesParams = LinearLayout.LayoutParams(-2, -2)
        boxesParams.topMargin = dp(24)
        boxesParams.gravity = Gravity.CENTER_HORIZONTAL
        col.addView(boxesLayout, boxesParams)

        nameEt = field("Название этого телефона")
        col.addView(nameEt, matchParams(18))

        pairMsg = label("", 14f, C_MUTED)
        pairMsg.gravity = Gravity.CENTER
        col.addView(pairMsg, matchParams(16))

        val scanBtn = button("📷 Сканировать QR с компьютера", C_PANEL)
        scanBtn.background = geminiGradient(14)
        scanBtn.setOnClickListener { onScanClicked() }
        col.addView(scanBtn, LinearLayout.LayoutParams(-1, dp(52)).apply { topMargin = dp(8) })

        val hint = label("Нет камеры или QR не читается? Впиши адрес компьютера вручную и код пятью квадратиками выше.", 13f, C_MUTED)
        hint.gravity = Gravity.CENTER
        col.addView(hint, matchParams(16))

        // Карточка подключения с градиентной рамкой-«гранями» в стиле Google Gemini
        val outer = LinearLayout(this)
        outer.orientation = LinearLayout.VERTICAL
        outer.background = geminiGradient(26)
        outer.setPadding(dp(2), dp(2), dp(2), dp(2))
        outer.layoutParams = FrameLayout.LayoutParams(-1, -2).apply {
            setMargins(dp(16), dp(28), dp(16), dp(24))
        }
        outer.addView(col, LinearLayout.LayoutParams(-1, -2))
        return outer
    }

    private fun resetBoxColors() {
        for (b in boxes) {
            b.background = roundBg(C_PANEL, C_BORDER, 14)
            b.setTextColor(C_TEXT)
        }
        boxesLayout.animate().translationX(0f).setDuration(1).start()
    }

    private fun setBoxesState(ok: Boolean) {
        val stroke = if (ok) C_GREEN else C_RED
        for (b in boxes) {
            b.background = roundBg(C_PANEL, stroke, 14)
            b.setTextColor(if (ok) Color.parseColor("#7DFFC4") else C_TEXT)
        }
        if (!ok) {
            ObjectAnimator.ofFloat(boxesLayout, "translationX", 0f, -18f, 18f, -12f, 12f, 0f).setDuration(350).start()
        }
    }

    private fun codeValue(): String = boxes.joinToString("") { it.text.toString() }.uppercase()

    /** Авто-поиск компьютера в локальной сети: UDP broadcast, отвечает phoneServer на компе. */
    private fun findComputer() {
        pairMsg.text = "Ищу компьютер в вашей сети…"
        pairMsg.setTextColor(C_MUTED)
        Thread {
            var found = ""
            try {
                val socket = DatagramSocket()
                socket.broadcast = true
                socket.soTimeout = 6000
                val data = "NEXUS_PHONE_DISCOVERY".toByteArray(Charsets.UTF_8)
                socket.send(DatagramPacket(data, data.size, InetAddress.getByName("255.255.255.255"), 47832))
                val buf = ByteArray(512)
                val resp = DatagramPacket(buf, buf.size)
                socket.receive(resp)
                val text = String(resp.data, 0, resp.length, Charsets.UTF_8).trim()
                if (text.startsWith("NEXUS_PHONE_URL=")) found = text.removePrefix("NEXUS_PHONE_URL=")
                socket.close()
            } catch (e: Exception) { /* ниже покажем подсказку */ }
            runOnUiThread {
                if (found.isNotEmpty()) {
                    addressEt.setText(found)
                    prefs.baseUrl = found
                    pairMsg.text = "Компьютер найден: $found — теперь введите код с экрана компьютера."
                    pairMsg.setTextColor(C_GREEN)
                    boxes.firstOrNull()?.requestFocus()
                } else {
                    pairMsg.text = "Не нашёл компьютер автоматически. Проверьте: одна сеть, на компьютере включён плагин «Телефон», либо впишите адрес/QR вручную ниже."
                    pairMsg.setTextColor(C_RED)
                }
            }
        }.start()
    }

    private fun tryPair() {
        if (pairing) return
        val code = codeValue()
        if (code.length < 5) return
        val base = normalizeBaseUrl(addressEt.text.toString())
        if (!base.startsWith("http://") && !base.startsWith("https://")) {
            pairMsg.text = "Сначала впишите адрес компьютера (он в списке на вкладке «Телефон») или просканируйте QR."
            pairMsg.setTextColor(C_RED)
            return
        }
        pairing = true
        prefs.baseUrl = base
        val deviceName = nameEt.text.toString().trim().ifEmpty { Build.MODEL ?: "Телефон" }
        prefs.deviceName = deviceName
        pairMsg.text = "Подключаемся…"
        pairMsg.setTextColor(C_MUTED)
        Thread {
            try {
                Api.pair(prefs, code, deviceName, "Android " + (Build.MODEL ?: ""))
                runOnUiThread {
                    pairing = false
                    setBoxesState(true)
                    pairMsg.text = "Подключено ✓"
                    pairMsg.setTextColor(C_GREEN)
                    mainHandler.postDelayed({ showMain(); refreshChats(); loadModels() }, 650)
                }
            } catch (e: ApiException) {
                runOnUiThread {
                    pairing = false
                    setBoxesState(false)
                    pairMsg.text = e.message ?: "Неверный код"
                    pairMsg.setTextColor(C_RED)
                    mainHandler.postDelayed({
                        boxes.forEach { it.text.clear() }
                        resetBoxColors()
                        boxes.firstOrNull()?.requestFocus()
                    }, 450)
                }
            } catch (e: Exception) {
                runOnUiThread {
                    pairing = false
                    pairMsg.text = "Нет связи с компьютером. Проверьте адрес и что телефон и комп в одной сети (или оба в Tailscale)."
                    pairMsg.setTextColor(C_RED)
                }
            }
        }.start()
    }

    private fun onScanClicked() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startScan()
        } else {
            requestPermissions(arrayOf(Manifest.permission.CAMERA), 77)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 77) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) startScan()
            else { pairMsg.text = "Без камеры QR не просканировать. Введите адрес и код вручную."; pairMsg.setTextColor(C_RED) }
        }
    }

    private fun startScan() {
        startActivityForResult(Intent(this, ScanActivity::class.java), 42)
    }

    @Suppress("DEPRECATION")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != 42 || resultCode != RESULT_OK) return
        val raw = data?.getStringExtra("qr") ?: return
        try {
            val url = URL(raw)
            val portPart = if (url.port > 0) ":${url.port}" else ":47831"
            addressEt.setText("${url.protocol}://${url.host}$portPart")
            val codeParam = url.query?.split("&")?.firstOrNull { it.startsWith("code=") }?.substring(5)?.uppercase()?.filter { it.isLetterOrDigit() } ?: ""
            if (codeParam.length == 5) {
                boxes.forEachIndexed { i, box -> box.setText(codeParam[i].toString()) }
                tryPair()
            } else {
                pairMsg.text = "В QR нет кода — введите пять символов вручную."
                pairMsg.setTextColor(C_RED)
            }
        } catch (e: Exception) {
            val clean = raw.uppercase().filter { it.isLetterOrDigit() }
            if (clean.length == 5) {
                boxes.forEachIndexed { i, box -> box.setText(clean[i].toString()) }
                tryPair()
            } else {
                pairMsg.text = "Не получилось прочитать QR."
                pairMsg.setTextColor(C_RED)
            }
        }
    }

    // ---------- Main screen (chats / learn) ----------
    private fun buildMainScreen(): LinearLayout {
        val col = LinearLayout(this)
        col.orientation = LinearLayout.VERTICAL
        col.background = gradientBg()

        val header = LinearLayout(this)
        header.orientation = LinearLayout.HORIZONTAL
        header.setPadding(dp(16), dp(14), dp(16), dp(10))
        header.addView(heroBadge(36, 17f))
        val logo = label("Nexus AI", 19f, C_TEXT, true)
        logo.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        header.addView(logo)
        val themeBtn = button("🎨", C_PANEL)
        themeBtn.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#343D52"), 999)
        themeBtn.setPadding(dp(12), dp(8), dp(12), dp(8))
        themeBtn.setOnClickListener {
            val names = arrayOf("Фиолетовая", "Океан", "Закат", "Мятная", "Графит")
            val ids = arrayOf("violet", "ocean", "sunset", "mint", "graphite")
            AlertDialog.Builder(this)
                .setTitle("Тема оформления")
                .setItems(names) { _, which ->
                    prefs.theme = ids[which]
                    applyTheme(ids[which])
                    recreate()
                }
                .show()
        }
        header.addView(themeBtn)

        val refreshBtn = button("⟳", C_PANEL)
        refreshBtn.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#343D52"), 999)
        refreshBtn.setPadding(dp(12), dp(8), dp(12), dp(8))
        refreshBtn.setOnClickListener {
            modelsLoaded = false
            loadModels()
            refreshChats()
            checkForUpdates(true)
            Toast.makeText(this, "Обновлено", Toast.LENGTH_SHORT).show()
        }
        val refreshParams = LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(8) }
        header.addView(refreshBtn, refreshParams)

        val disconnect = button("Отключить", C_PANEL)
        disconnect.background = roundBg(Color.TRANSPARENT, null, 999)
        disconnect.setTextColor(C_MUTED)
        disconnect.textSize = 13f
        disconnect.setPadding(dp(12), dp(6), dp(12), dp(6))
        disconnect.setOnClickListener {
            prefs.clearSession()
            showPair("Телефон отключён. Чтобы снова подключиться, введите новый код с компьютера.")
        }
        val disconnectParams = LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(8) }
        header.addView(disconnect, disconnectParams)
        col.addView(header)

        updateBar = LinearLayout(this)
        updateBar.orientation = LinearLayout.HORIZONTAL
        updateBar.gravity = Gravity.CENTER_VERTICAL
        updateBar.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#3A4460"), 12)
        updateBar.setPadding(dp(14), dp(10), dp(10), dp(10))
        updateText = label("", 14f, C_TEXT, true)
        updateBar.addView(updateText, LinearLayout.LayoutParams(0, -2, 1f))
        val downloadUpdateBtn = button("Скачать")
        downloadUpdateBtn.setPadding(dp(12), dp(8), dp(12), dp(8))
        downloadUpdateBtn.setOnClickListener { pendingRelease?.let { startUpdateDownload(it) } }
        updateBar.addView(downloadUpdateBtn, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(8) })
        val hideUpdateBtn = button("✕", C_PANEL)
        hideUpdateBtn.setPadding(dp(10), dp(8), dp(10), dp(8))
        hideUpdateBtn.setOnClickListener {
            pendingRelease?.let { prefs.ignoredUpdateTag = it.tag }
            updateBar.visibility = View.GONE
        }
        updateBar.addView(hideUpdateBtn, LinearLayout.LayoutParams(-2, -2).apply { leftMargin = dp(8) })
        updateBar.visibility = View.GONE
        col.addView(updateBar, LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(16), 0, dp(16), dp(10)) })

        val tabs = LinearLayout(this)
        tabs.orientation = LinearLayout.HORIZONTAL
        tabs.background = roundBg(Color.parseColor("#0D0F14"), C_BORDER, 12)
        tabs.setPadding(dp(3), dp(3), dp(3), dp(3))
        chatsTabBtn = button("Чаты", C_PANEL)
        chatsTabBtn.layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { rightMargin = dp(4) }
        chatsTabBtn.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#3A4460"), 10)
        chatsTabBtn.setTextColor(C_TEXT)
        learnTabBtn = button("Обучение", C_PANEL)
        learnTabBtn.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        learnTabBtn.background = roundBg(Color.TRANSPARENT, null, 10)
        learnTabBtn.setTextColor(C_MUTED)
        chatsTabBtn.setOnClickListener { showTab(true) }
        learnTabBtn.setOnClickListener { showTab(false) }
        tabs.addView(chatsTabBtn)
        tabs.addView(learnTabBtn)
        col.addView(tabs, LinearLayout.LayoutParams(-1, -2).apply { setMargins(dp(16), 0, dp(16), dp(10)) })

        // Chats content
        chatsContent = LinearLayout(this)
        chatsContent.orientation = LinearLayout.VERTICAL
        chatsContent.setPadding(dp(16), dp(4), dp(16), dp(16))
        val newChatBtn = button("+ Новый чат")
        newChatBtn.textSize = 16f
        newChatBtn.setOnClickListener { createChat() }
        chatsContent.addView(newChatBtn, LinearLayout.LayoutParams(-1, dp(52)))
        val scroll = ScrollView(this)
        chatsListBox = LinearLayout(this)
        chatsListBox.orientation = LinearLayout.VERTICAL
        chatsListBox.setPadding(0, dp(12), 0, 0)
        scroll.addView(chatsListBox)
        val scrollParams = LinearLayout.LayoutParams(-1, 0, 1f)
        scrollParams.topMargin = dp(4)
        chatsContent.addView(scroll, scrollParams)
        col.addView(chatsContent, LinearLayout.LayoutParams(-1, 0, 1f))

        // Learn content (placeholder)
        learnContent = LinearLayout(this)
        learnContent.orientation = LinearLayout.VERTICAL
        learnContent.gravity = Gravity.CENTER
        learnContent.setPadding(dp(24), dp(24), dp(24), dp(24))
        val emoji = label("📚", 52f)
        learnContent.addView(emoji)
        val learnTitle = label("Обучение", 24f, C_TEXT, true)
        learnContent.addView(learnTitle, matchParams(10))
        val soon = label("Скоро…", 20f, C_ACCENT, true)
        learnContent.addView(soon, matchParams(6))
        val learnText = label("Здесь появятся уроки и практика, когда режим обучения будет готов.", 15f, C_MUTED)
        learnText.gravity = Gravity.CENTER
        learnContent.addView(learnText, matchParams(8))
        learnContent.visibility = View.GONE
        col.addView(learnContent, LinearLayout.LayoutParams(-1, 0, 1f))
        return col
    }

    private fun currentAppVersion(): String =
        try { packageManager.getPackageInfo(packageName, 0).versionName ?: "0.0.0" } catch (e: Exception) { "0.0.0" }

    /** Проверяет последний релиз на GitHub; если версия APK в релизе новее — показывает плашку. */
    private fun checkForUpdates(manual: Boolean) {
        Thread {
            var release: GithubRelease? = null
            var newer = false
            var error = ""
            try {
                release = Api.latestAndroidRelease()
                if (release != null) {
                    val remote = release.apkVersion.ifEmpty { release.tag.removePrefix("v") }
                    newer = isNewerVersion(remote, currentAppVersion())
                }
            } catch (e: Exception) {
                error = e.message ?: ""
            }
            val rel = release
            runOnUiThread {
                when {
                    rel != null && newer && prefs.ignoredUpdateTag != rel.tag -> {
                        pendingRelease = rel
                        updateText.text = "Доступно обновление ${rel.tag} (${rel.apkName})"
                        updateBar.visibility = View.VISIBLE
                    }
                    manual && rel != null -> Toast.makeText(this, "Уже последняя версия (${currentAppVersion()})", Toast.LENGTH_LONG).show()
                    manual -> Toast.makeText(this, "Не удалось проверить GitHub" + if (error.isNotEmpty()) ": $error" else "", Toast.LENGTH_LONG).show()
                }
            }
        }.start()
    }

    private fun startUpdateDownload(release: GithubRelease) {
        if (Build.VERSION.SDK_INT >= 26 && !packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this, "Разреши установку обновлений в настройках приложения", Toast.LENGTH_LONG).show()
            try {
                startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            } catch (e: Exception) { /* пользователь сам найдёт настройку */ }
            return
        }
        try {
            val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val req = DownloadManager.Request(Uri.parse(release.apkUrl))
                .setTitle("Nexus AI " + release.tag)
                .setDescription("Обновление телефона Nexus AI")
                .setMimeType("application/vnd.android.package-archive")
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, "Nexus-AI-update.apk")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            downloadId = dm.enqueue(req)
            Toast.makeText(this, "Скачиваю обновление с GitHub…", Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            try { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(release.htmlUrl))) } catch (_: Exception) { /* нет браузера */ }
        }
    }

    private fun showTab(chats: Boolean) {
        chatsContent.visibility = if (chats) View.VISIBLE else View.GONE
        learnContent.visibility = if (chats) View.GONE else View.VISIBLE
        chatsTabBtn.background = if (chats) roundBg(Color.parseColor("#1C2230"), Color.parseColor("#3A4460"), 10) else roundBg(Color.TRANSPARENT, null, 10)
        learnTabBtn.background = if (chats) roundBg(Color.TRANSPARENT, null, 10) else roundBg(Color.parseColor("#1C2230"), Color.parseColor("#3A4460"), 10)
        chatsTabBtn.setTextColor(if (chats) C_TEXT else C_MUTED)
        learnTabBtn.setTextColor(if (chats) C_MUTED else C_TEXT)
        if (chats) refreshChats()
    }

    private fun refreshChats() {
        Thread {
            try {
                val chats = Api.chats(prefs)
                runOnUiThread {
                    chatsListBox.removeAllViews()
                    if (chats.length() == 0) {
                        val empty = LinearLayout(this)
                        empty.orientation = LinearLayout.VERTICAL
                        empty.gravity = Gravity.CENTER_HORIZONTAL
                        empty.setPadding(0, dp(48), 0, 0)
                        val badge = heroBadge(56, 26f)
                        (badge.layoutParams as? LinearLayout.LayoutParams)?.rightMargin = 0
                        empty.addView(badge)
                        empty.addView(label("Чатов пока нет", 18f, C_TEXT, true), matchParams(12))
                        val emptySub = label("Создай первый выше — или напиши с компьютера, он появится здесь.", 14f, C_MUTED)
                        emptySub.gravity = Gravity.CENTER
                        empty.addView(emptySub, matchParams(6))
                        chatsListBox.addView(empty)
                    }
                    for (i in 0 until chats.length()) {
                        val c = chats.optJSONObject(i) ?: continue
                        val id = c.optString("id")
                        val title = c.optString("title").ifEmpty { "Новый чат" }
                        val count = c.optInt("messageCount")
                        val row = LinearLayout(this)
                        row.orientation = LinearLayout.HORIZONTAL
                        row.gravity = Gravity.CENTER_VERTICAL
                        row.setPadding(dp(4), dp(14), dp(4), dp(14))
                        row.addView(heroBadge(38, 18f))
                        val textCol = LinearLayout(this)
                        textCol.orientation = LinearLayout.VERTICAL
                        textCol.addView(label(title, 16f, C_TEXT, true))
                        textCol.addView(label("$count сообщений", 12f, C_MUTED), matchParams(3))
                        row.addView(textCol, LinearLayout.LayoutParams(0, -2, 1f))
                        row.addView(label("›", 22f, C_MUTED))
                        row.isClickable = true
                        row.setOnClickListener { openChat(id, title) }
                        val lp = LinearLayout.LayoutParams(-1, -2)
                        chatsListBox.addView(row, lp)
                        val divider = View(this)
                        divider.setBackgroundColor(Color.parseColor("#232938"))
                        val dlp = LinearLayout.LayoutParams(-1, dp(1)).apply {
                            leftMargin = dp(56); bottomMargin = dp(10)
                        }
                        chatsListBox.addView(divider, dlp)
                    }
                }
            } catch (e: ApiException) {
                runOnUiThread {
                    if (e.status == 401 || e.status == 403) {
                        prefs.clearSession()
                        showPair("Компьютер отключил этот телефон. Введите новый код с экрана компьютера.")
                    } else {
                        chatsListBox.removeAllViews()
                        chatsListBox.addView(label("Нет связи с компьютером: ${e.message}", 15f, C_MUTED))
                    }
                }
            } catch (e: Exception) {
                runOnUiThread {
                    chatsListBox.removeAllViews()
                    chatsListBox.addView(label("Нет связи с компьютером. Проверьте, что Nexus запущен и плагин «Телефон» включён.", 15f, C_MUTED))
                }
            }
        }.start()
    }

    private fun createChat() {
        Thread {
            try {
                val id = Api.createChat(prefs)
                runOnUiThread { if (id.isNotEmpty()) openChat(id, "Новый чат") }
            } catch (e: Exception) {
                runOnUiThread { refreshChats() }
            }
        }.start()
    }

    // ---------- Chat screen ----------
    private fun buildChatScreen(): LinearLayout {
        val col = LinearLayout(this)
        col.orientation = LinearLayout.VERTICAL
        col.background = gradientBg()

        val header = LinearLayout(this)
        header.orientation = LinearLayout.HORIZONTAL
        header.setPadding(dp(12), dp(12), dp(16), dp(8))
        val back = button("←", C_PANEL)
        back.background = roundBg(Color.parseColor("#1C2230"), Color.parseColor("#343D52"), 999)
        back.textSize = 18f
        back.setPadding(dp(15), dp(8), dp(15), dp(8))
        back.setOnClickListener { showMain(); showTab(true) }
        header.addView(back)
        chatTitleTv = label("Чат", 17f, C_TEXT, true)
        chatTitleTv.gravity = Gravity.CENTER
        chatTitleTv.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        header.addView(chatTitleTv)
        header.addView(View(this), LinearLayout.LayoutParams(dp(48), dp(2)))
        col.addView(header)

        messagesScroll = ScrollView(this)
        messagesBox = LinearLayout(this)
        messagesBox.orientation = LinearLayout.VERTICAL
        messagesBox.setPadding(dp(16), dp(14), dp(16), dp(10))
        messagesScroll.addView(messagesBox)
        col.addView(messagesScroll, LinearLayout.LayoutParams(-1, 0, 1f))

        // Composer как на десктопе/в Claude: одна карточка, внутри поле и ряд действий
        val composer = LinearLayout(this)
        composerLayout = composer
        composer.elevation = dp(10).toFloat()
        composer.orientation = LinearLayout.VERTICAL
        composer.setPadding(dp(14), dp(10), dp(12), dp(10))
        composer.background = roundBg(Color.parseColor("#181D28"), Color.parseColor("#343D52"), 20)

        inputEt = EditText(this)
        inputEt.hint = "Напиши, что сделать…"
        inputEt.setHintTextColor(Color.parseColor("#727C92"))
        inputEt.setTextColor(C_TEXT)
        inputEt.textSize = 16f
        inputEt.background = roundBg(Color.TRANSPARENT, null, 12)
        inputEt.setPadding(dp(4), dp(6), dp(4), dp(6))
        inputEt.minLines = 1
        inputEt.maxLines = 4
        composer.addView(inputEt, LinearLayout.LayoutParams(-1, -2))

        val bottomRow = LinearLayout(this)
        bottomRow.orientation = LinearLayout.HORIZONTAL
        bottomRow.gravity = Gravity.CENTER_VERTICAL
        val photoBtn = button("📷", C_PANEL)
        photoBtn.background = roundBg(Color.parseColor("#232A3A"), Color.parseColor("#323B52"), 999)
        photoBtn.setPadding(dp(12), dp(9), dp(12), dp(9))
        photoBtn.setOnClickListener {
            Toast.makeText(this, "Фото добавим позже — пока только текст и код", Toast.LENGTH_LONG).show()
        }
        bottomRow.addView(photoBtn, LinearLayout.LayoutParams(-2, -2).apply { rightMargin = dp(8) })

        // Спиннеры остаются скрытой логикой выбора, пользователю показываем пилюли как в Claude
        modelSpinner = Spinner(this)
        modelSpinner.visibility = View.GONE
        effortSpinner = Spinner(this)
        effortSpinner.visibility = View.GONE
        effortSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, EFFORT_LABELS).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        bottomRow.addView(modelSpinner)
        bottomRow.addView(effortSpinner)

        modelPill = pillButton("Модель…")
        modelPill.setOnClickListener { showModelPicker() }
        bottomRow.addView(modelPill, LinearLayout.LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) })

        effortPill = pillButton(EFFORT_LABELS[0])
        effortPill.setOnClickListener { showEffortPicker() }
        bottomRow.addView(effortPill, LinearLayout.LayoutParams(-2, -2))

        sendBtn = button("↑", Color.parseColor("#5F73E6"))
        sendBtn.background = ovalGradient(Color.parseColor("#5F73E6"), Color.parseColor("#7C8CFF"))
        sendBtn.textSize = 20f
        sendBtn.setTypeface(sendBtn.typeface, android.graphics.Typeface.BOLD)
        sendBtn.setPadding(dp(4), dp(4), dp(4), dp(4))
        sendBtn.setOnClickListener { sendCurrentMessage() }
        bottomRow.addView(sendBtn, LinearLayout.LayoutParams(dp(44), dp(44)).apply { leftMargin = dp(8) })

        val bottomParams = LinearLayout.LayoutParams(-1, -2)
        bottomParams.topMargin = dp(6)
        composer.addView(bottomRow, bottomParams)
        col.addView(composer)
        return col
    }

    /** Сообщение как на десктопе: аватар 30dp + текст. Модель — без пузыря, пользователь — в тёмном пузыре справа. */
    private fun bubble(text: String, isUser: Boolean): TextView {
        val t = TextView(this)
        t.text = text
        t.textSize = 15f
        t.setLineSpacing(0f, 1.35f)
        val row = LinearLayout(this)
        row.orientation = LinearLayout.HORIZONTAL
        row.gravity = Gravity.TOP
        row.setPadding(0, 0, 0, dp(4))
        val rowParams = LinearLayout.LayoutParams(-1, -2)
        rowParams.bottomMargin = dp(14)
        messagesBox.addView(row, rowParams)
        if (isUser) {
            row.gravity = Gravity.END
            t.setTextColor(Color.parseColor("#E7EAF1"))
            t.setPadding(dp(16), dp(12), dp(16), dp(12))
            t.background = userBubbleBg()
            row.addView(t, LinearLayout.LayoutParams(-2, -2))
            row.addView(avatarView("Вы", true))
        } else {
            t.setTextColor(Color.parseColor("#DFE3EB"))
            t.setPadding(0, dp(4), 0, 0)
            row.addView(avatarView("N", false))
            val content = LinearLayout(this)
            content.orientation = LinearLayout.VERTICAL
            content.addView(t, LinearLayout.LayoutParams(-1, -2))
            row.addView(content, LinearLayout.LayoutParams(0, -2, 1f))
        }
        scrollMessagesDown()
        return t
    }

    private fun assistantContainer(): LinearLayout {
        val c = LinearLayout(this)
        c.orientation = LinearLayout.VERTICAL
        return c
    }

    private fun assistantParams(): LinearLayout.LayoutParams {
        val lp = LinearLayout.LayoutParams(-1, -2)
        lp.bottomMargin = dp(14)
        return lp
    }

    /** Текст с ```-блоками: текст — абзацами, код — карточкой со строками, зеленеющими по одной. */
    private fun renderRichInto(container: LinearLayout, text: String) {
        var delayIndex = 0
        val segments = text.split("```")
        segments.forEachIndexed { idx, seg ->
            if (idx % 2 == 1) {
                var codeLines = seg.removePrefix("\n").lines()
                if (codeLines.isNotEmpty() && codeLines[0].trim().matches(Regex("[A-Za-z0-9_+#-]+"))) {
                    codeLines = codeLines.drop(1)
                }
                while (codeLines.isNotEmpty() && codeLines.last().isBlank()) codeLines = codeLines.dropLast(1)
                val card = LinearLayout(this)
                card.orientation = LinearLayout.VERTICAL
                card.background = roundBg(Color.parseColor("#121620"), Color.parseColor("#2A3142"), 10)
                card.setPadding(dp(12), dp(12), dp(12), dp(12))
                val cardParams = LinearLayout.LayoutParams(-1, -2).apply {
                    topMargin = dp(6); bottomMargin = dp(6)
                }
                container.addView(card, cardParams)
                codeLines.forEach { line ->
                    val tv = TextView(this)
                    tv.text = line.ifEmpty { " " }
                    tv.typeface = android.graphics.Typeface.MONOSPACE
                    tv.textSize = 13f
                    tv.setTextColor(Color.parseColor("#CBD5E1"))
                    tv.setPadding(dp(8), dp(3), dp(8), dp(3))
                    tv.background = roundBg(Color.TRANSPARENT, null, 8)
                    card.addView(tv)
                    val warn = Regex("TODO|FIXME|XXX", RegexOption.IGNORE_CASE).containsMatchIn(line)
                    val myIndex = delayIndex++
                    mainHandler.postDelayed({
                        tv.background = roundBg(
                            if (warn) Color.parseColor("#3A2A08") else Color.parseColor("#0E2E1F"),
                            if (warn) C_WARN else C_GREEN, 8)
                        tv.setTextColor(if (warn) Color.parseColor("#FCD34D") else Color.parseColor("#86EFAC"))
                        tv.text = line + if (warn) "  !" else "  ✓"
                    }, myIndex * 90L)
                }
            } else {
                val t = seg.trim()
                if (t.isNotEmpty()) {
                    val tv = label(t, 15f)
                    tv.setTextColor(Color.parseColor("#DFE3EB"))
                    tv.setLineSpacing(0f, 1.35f)
                    tv.setPadding(0, 0, 0, dp(4))
                    container.addView(tv)
                }
            }
        }
    }

    private fun addRichAssistant(text: String) {
        val row = LinearLayout(this)
        row.orientation = LinearLayout.HORIZONTAL
        row.gravity = Gravity.TOP
        row.setPadding(0, 0, 0, dp(4))
        messagesBox.addView(row, assistantParams())
        row.addView(avatarView("N", false))
        val content = assistantContainer()
        row.addView(content, LinearLayout.LayoutParams(0, -2, 1f))
        renderRichInto(content, text)
        scrollMessagesDown()
    }

    private fun replaceBubbleWithRich(old: TextView, text: String) {
        val parent = old.parent as? ViewGroup ?: return
        val idx = parent.indexOfChild(old)
        parent.removeView(old)
        val container = assistantContainer()
        parent.addView(container, idx)
        container.layoutParams = LinearLayout.LayoutParams(-1, -2)
        renderRichInto(container, text)
        scrollMessagesDown()
    }

    private fun scrollMessagesDown() {
        messagesScroll.post { messagesScroll.fullScroll(View.FOCUS_DOWN) }
    }

    private fun openChat(id: String, title: String) {
        currentChatId = id
        chatTitleTv.text = title
        messagesBox.removeAllViews()
        showChat()
        loadModels()
        Thread {
            try {
                val msgs = Api.chatMessages(prefs, id)
                runOnUiThread {
                    messagesBox.removeAllViews()
                    if (msgs.length() == 0) {
                        messagesBox.addView(label("Новый чат пуст. Напиши ниже, что сделать.", 15f, C_MUTED))
                    }
                    for (i in 0 until msgs.length()) {
                        val m = msgs.optJSONObject(i) ?: continue
                        val role = m.optString("role")
                        val content = m.optString("content")
                        if (role == "assistant" && content.contains("```")) addRichAssistant(content)
                        else bubble(content, role == "user")
                    }
                    scrollMessagesDown()
                }
            } catch (e: Exception) {
                runOnUiThread { messagesBox.addView(label("Не удалось открыть чат: ${e.message}", 15f, C_RED)) }
            }
        }.start()
    }

    private fun showModelPicker() {
        val labels = modelKeys.map { it.substringAfter("::") }
        if (labels.isEmpty()) {
            Toast.makeText(this, "Модели ещё загружаются…", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Модель")
            .setItems(labels.toTypedArray()) { _, which ->
                modelSpinner.setSelection(which)
                modelPill.text = if (labels.isNotEmpty() && which in labels.indices) labels[which] else "Модель"
            }
            .show()
    }

    private fun showEffortPicker() {
        AlertDialog.Builder(this)
            .setTitle("Усилие reasoning")
            .setSingleChoiceItems(EFFORT_LABELS, effortSpinner.selectedItemPosition) { dialog, which ->
                effortSpinner.setSelection(which)
                effortPill.text = EFFORT_LABELS[which]
                dialog.dismiss()
            }
            .show()
    }

    private fun loadModels() {
        if (modelsLoaded) return
        Thread {
            try {
                val data = Api.models(prefs)
                val providers = data.optJSONArray("providers") ?: return@Thread
                val pairs = mutableListOf<Pair<String, String>>() // label, key "provider::model"
                val activeKey = mutableListOf<String>()
                val activeProvider = data.optString("activeProvider")
                val activeModel = data.optString("activeModel")
                for (pi in 0 until providers.length()) {
                    val p = providers.optJSONObject(pi) ?: continue
                    val models = p.optJSONArray("models") ?: continue
                    val pid = p.optString("id")
                    for (mi in 0 until models.length()) {
                        val m = models.optString(mi)
                        if (pid == activeProvider && m == activeModel) activeKey.add("${pid}::${m}")
                        pairs.add(m to "${pid}::${m}")
                    }
                }
                // Сортировка по данным: мощные модели (pro/opus/max, reasoning) сначала,
                // среди равных — дешёвые/малые (mini/lite/small/nano/-free и т.п.).
                val sorted = pairs.sortedWith(compareByDescending<Pair<String, String>> { modelSmartness(it.first) })
                val labels = sorted.map { it.first }
                val keys = sorted.map { it.second }
                val selected = if (activeKey.isNotEmpty()) keys.indexOf(activeKey[0]) else -1
                val effort = data.optString("effort")
                runOnUiThread {
                    modelKeys.clear()
                    modelKeys.addAll(keys)
                    modelSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels).apply {
                        setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                    }
                    if (selected >= 0) modelSpinner.setSelection(selected)
                    modelPill.text = if (selected >= 0) labels[selected] else "Модель…"
                    val ei = EFFORT_IDS.indexOf(effort)
                    if (ei >= 0) effortSpinner.setSelection(ei)
                    modelsLoaded = true
                }
            } catch (e: Exception) { /* спиннеры просто останутся пустыми */ }
        }.start()
    }

    /** Оценка «мощности» модели по её имени: pro/opus/ultra/max, reasoning-модели (o-серия, gpt-5, deepseek-r1, qwq) — сильные; mini/lite/small/nano, -free и т.п. — слабые/дешёвые. */
    private fun modelSmartness(m: String): Int {
        val low = m.lowercase()
        var s = 0
        if (Regex("pro|opus|ultra|max").containsMatchIn(low)) s += 10
        if (Regex("(^|[/-])o[1-9]").containsMatchIn(low) || low.contains("gpt-5") || low.contains("deepseek-r1") || low.contains("qwq")) s += 8
        if (low.contains("reasoning")) s += 6
        if (Regex("(^|[-/])(mini|nano|lite|small|8b|instant)$").containsMatchIn(low) || low.contains("-free")) s -= 6
        return s
    }

    private fun sendCurrentMessage() {
        if (sending || currentChatId.isEmpty()) return
        val text = inputEt.text.toString().trim()
        if (text.isEmpty()) return
        inputEt.text.clear()
        sending = true
        sendBtn.isEnabled = false
        sendBtn.text = "…"
        bubble(text, true)
        val assistantBubble = bubble("", false)
        val selectedKey = modelKeys.getOrElse(modelSpinner.selectedItemPosition) { "" }
        val parts = selectedKey.split("::", limit = 2)
        val provider = parts.getOrElse(0) { "" }
        val model = parts.getOrElse(1) { "" }
        val effort = EFFORT_IDS.getOrElse(effortSpinner.selectedItemPosition) { "default" }
        Thread {
            var acc = ""
            try {
                Api.sendMessage(prefs, currentChatId, text, effort, provider, model,
                    onToken = { delta ->
                        acc += delta
                        runOnUiThread { assistantBubble.text = acc; scrollMessagesDown() }
                    },
                    onError = { msg ->
                        acc = if (acc.isEmpty()) "Ошибка: $msg" else acc + "\n\n⚠ $msg"
                        runOnUiThread { assistantBubble.text = acc }
                    })
                if (acc.isEmpty()) runOnUiThread { assistantBubble.text = "(пустой ответ)" }
                else runOnUiThread { replaceBubbleWithRich(assistantBubble, acc) }
            } catch (e: Exception) {
                runOnUiThread {
                    if (acc.isEmpty()) assistantBubble.text = "Нет связи с компьютером во время ответа."
                    else replaceBubbleWithRich(assistantBubble, acc)
                }
            } finally {
                runOnUiThread { sending = false; sendBtn.isEnabled = true; sendBtn.text = "↑" }
            }
        }.start()
    }

    // ---------- Screen switching ----------
    private fun showPair(message: String) {
        (pairLayout.parent as? View)?.visibility = View.VISIBLE
        mainLayout.visibility = View.GONE
        chatLayout.visibility = View.GONE
        if (message.isNotEmpty()) {
            pairMsg.text = message
            pairMsg.setTextColor(C_MUTED)
        }
    }

    private fun showMain() {
        (pairLayout.parent as? View)?.visibility = View.GONE
        mainLayout.visibility = View.VISIBLE
        chatLayout.visibility = View.GONE
    }

    private fun showChat() {
        (pairLayout.parent as? View)?.visibility = View.GONE
        mainLayout.visibility = View.GONE
        chatLayout.visibility = View.VISIBLE
    }

    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (::chatLayout.isInitialized && chatLayout.visibility == View.VISIBLE) {
            showMain()
            showTab(true)
        } else {
            super.onBackPressed()
        }
    }
}
