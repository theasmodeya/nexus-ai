package com.nexusai.phone

import android.Manifest
import android.animation.ObjectAnimator
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.Editable
import android.text.InputFilter
import android.text.InputType
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Spinner
import android.widget.TextView
import org.json.JSONObject
import java.net.URL

private val C_BG = Color.parseColor("#0B1020")
private val C_PANEL = Color.parseColor("#121829")
private val C_BORDER = Color.parseColor("#26304D")
private val C_TEXT = Color.WHITE
private val C_MUTED = Color.parseColor("#9AA3B2")
private val C_ACCENT = Color.parseColor("#818CF8")
private val C_GREEN = Color.parseColor("#3ECF8E")
private val C_RED = Color.parseColor("#F06A6A")
private val C_USER_BUBBLE = Color.parseColor("#4F46E5")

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
    private lateinit var chatsContent: LinearLayout
    private lateinit var learnContent: LinearLayout
    private lateinit var chatsListBox: LinearLayout

    // Chat screen
    private lateinit var chatLayout: LinearLayout
    private lateinit var chatTitleTv: TextView
    private lateinit var messagesScroll: ScrollView
    private lateinit var messagesBox: LinearLayout
    private lateinit var modelSpinner: Spinner
    private lateinit var effortSpinner: Spinner
    private lateinit var inputEt: EditText
    private lateinit var sendBtn: Button
    private var currentChatId: String = ""
    private var sending = false
    private val modelKeys = mutableListOf<String>()
    private var modelsLoaded = false

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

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
        b.background = roundBg(bg)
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
        window.statusBarColor = C_BG

        val root = FrameLayout(this)
        root.setBackgroundColor(C_BG)
        pairLayout = buildPairScreen()
        mainLayout = buildMainScreen()
        chatLayout = buildChatScreen()
        root.addView(ScrollView(this).apply { addView(pairLayout); visibility = View.VISIBLE })
        // main/chat layouts are used directly (they manage their own scrolling inside)
        root.addView(mainLayout)
        root.addView(chatLayout)
        setContentView(root)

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
    }

    // ---------- Pair screen ----------
    private fun buildPairScreen(): LinearLayout {
        val col = LinearLayout(this)
        col.orientation = LinearLayout.VERTICAL
        col.setPadding(dp(24), dp(64), dp(24), dp(24))
        col.gravity = Gravity.CENTER_HORIZONTAL

        val title = label("Nexus AI на телефоне", 26f, C_ACCENT, true)
        title.gravity = Gravity.CENTER
        col.addView(title, matchParams())
        val sub = label("Компьютер — хозяин. Включи на нём плагин «Телефон» и введи код из пяти квадратиков (или наведи камеру на QR). Телефон останется на связи, пока ты не завершишь сессию на компьютере.", 15f, C_MUTED)
        sub.gravity = Gravity.CENTER
        col.addView(sub, matchParams(10))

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
        scanBtn.setOnClickListener { onScanClicked() }
        col.addView(scanBtn, matchParams(8))

        val hint = label("Нет камеры или QR не читается? Впиши адрес компьютера вручную и код пятью квадратиками выше.", 13f, C_MUTED)
        hint.gravity = Gravity.CENTER
        col.addView(hint, matchParams(16))
        return col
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
        col.setBackgroundColor(C_BG)

        val header = LinearLayout(this)
        header.orientation = LinearLayout.HORIZONTAL
        header.setPadding(dp(16), dp(14), dp(16), dp(10))
        val logo = label("Nexus AI", 19f, C_TEXT, true)
        logo.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        header.addView(logo)
        val disconnect = button("Отключить", C_PANEL)
        disconnect.textSize = 13f
        disconnect.setPadding(dp(12), dp(6), dp(12), dp(6))
        disconnect.setOnClickListener {
            prefs.clearSession()
            showPair("Телефон отключён. Чтобы снова подключиться, введите новый код с компьютера.")
        }
        header.addView(disconnect)
        col.addView(header)

        val tabs = LinearLayout(this)
        tabs.orientation = LinearLayout.HORIZONTAL
        tabs.setPadding(dp(16), 0, dp(16), dp(10))
        chatsTabBtn = button("💬 Чаты", C_ACCENT)
        chatsTabBtn.layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) }
        learnTabBtn = button("📚 Обучение", C_PANEL)
        learnTabBtn.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        chatsTabBtn.setOnClickListener { showTab(true) }
        learnTabBtn.setOnClickListener { showTab(false) }
        tabs.addView(chatsTabBtn)
        tabs.addView(learnTabBtn)
        col.addView(tabs)

        // Chats content
        chatsContent = LinearLayout(this)
        chatsContent.orientation = LinearLayout.VERTICAL
        chatsContent.setPadding(dp(16), dp(4), dp(16), dp(16))
        val newChatBtn = button("+ Новый чат")
        newChatBtn.setOnClickListener { createChat() }
        chatsContent.addView(newChatBtn, matchParams())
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

    private fun showTab(chats: Boolean) {
        chatsContent.visibility = if (chats) View.VISIBLE else View.GONE
        learnContent.visibility = if (chats) View.GONE else View.VISIBLE
        chatsTabBtn.background = roundBg(if (chats) C_ACCENT else C_PANEL)
        learnTabBtn.background = roundBg(if (chats) C_PANEL else C_ACCENT)
        if (chats) refreshChats()
    }

    private fun refreshChats() {
        Thread {
            try {
                val chats = Api.chats(prefs)
                runOnUiThread {
                    chatsListBox.removeAllViews()
                    if (chats.length() == 0) {
                        chatsListBox.addView(label("Чатов пока нет. Создай первый выше — или напиши с компьютера, он появится здесь.", 15f, C_MUTED))
                    }
                    for (i in 0 until chats.length()) {
                        val c = chats.optJSONObject(i) ?: continue
                        val id = c.optString("id")
                        val title = c.optString("title").ifEmpty { "Новый чат" }
                        val count = c.optInt("messageCount")
                        val row = LinearLayout(this)
                        row.orientation = LinearLayout.VERTICAL
                        row.background = roundBg(C_PANEL, C_BORDER, 14)
                        row.setPadding(dp(16), dp(13), dp(16), dp(13))
                        row.addView(label(title, 16f, C_TEXT, true))
                        row.addView(label("$count сообщений", 12f, C_MUTED), matchParams(3))
                        row.isClickable = true
                        row.setOnClickListener { openChat(id, title) }
                        val lp = LinearLayout.LayoutParams(-1, -2)
                        lp.bottomMargin = dp(10)
                        chatsListBox.addView(row, lp)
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
        col.setBackgroundColor(C_BG)

        val header = LinearLayout(this)
        header.orientation = LinearLayout.HORIZONTAL
        header.setPadding(dp(12), dp(12), dp(16), dp(8))
        val back = button("← Чаты", C_PANEL)
        back.textSize = 14f
        back.setPadding(dp(12), dp(7), dp(12), dp(7))
        back.setOnClickListener { showMain(); showTab(true) }
        header.addView(back)
        chatTitleTv = label("Чат", 17f, C_TEXT, true)
        chatTitleTv.setPadding(dp(12), dp(6), 0, 0)
        header.addView(chatTitleTv)
        col.addView(header)

        messagesScroll = ScrollView(this)
        messagesBox = LinearLayout(this)
        messagesBox.orientation = LinearLayout.VERTICAL
        messagesBox.setPadding(dp(14), dp(10), dp(14), dp(10))
        messagesScroll.addView(messagesBox)
        col.addView(messagesScroll, LinearLayout.LayoutParams(-1, 0, 1f))

        val composer = LinearLayout(this)
        composer.orientation = LinearLayout.VERTICAL
        composer.setPadding(dp(12), dp(8), dp(12), dp(12))
        composer.background = roundBg(Color.parseColor("#0D1322"), C_BORDER, 0)

        val selRow = LinearLayout(this)
        selRow.orientation = LinearLayout.HORIZONTAL
        modelSpinner = Spinner(this)
        modelSpinner.layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) }
        effortSpinner = Spinner(this)
        effortSpinner.layoutParams = LinearLayout.LayoutParams(0, -2, 1f)
        effortSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, EFFORT_LABELS).apply {
            setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        }
        selRow.addView(modelSpinner)
        selRow.addView(effortSpinner)
        composer.addView(selRow, matchParams())

        val inputRow = LinearLayout(this)
        inputRow.orientation = LinearLayout.HORIZONTAL
        inputEt = EditText(this)
        inputEt.hint = "Напиши, что сделать…"
        inputEt.setHintTextColor(C_MUTED)
        inputEt.setTextColor(C_TEXT)
        inputEt.textSize = 16f
        inputEt.background = roundBg(C_PANEL, C_BORDER, 14)
        inputEt.setPadding(dp(14), dp(10), dp(14), dp(10))
        inputEt.minLines = 1
        inputEt.maxLines = 4
        inputEt.layoutParams = LinearLayout.LayoutParams(0, -2, 1f).apply { rightMargin = dp(8) }
        sendBtn = button("Отправить")
        sendBtn.setPadding(dp(16), dp(10), dp(16), dp(10))
        sendBtn.setOnClickListener { sendCurrentMessage() }
        inputRow.addView(inputEt)
        inputRow.addView(sendBtn)
        val inputParams = LinearLayout.LayoutParams(-1, -2)
        inputParams.topMargin = dp(8)
        composer.addView(inputRow, inputParams)
        col.addView(composer)
        return col
    }

    private fun bubble(text: String, isUser: Boolean): TextView {
        val t = TextView(this)
        t.text = text
        t.textSize = 15f
        t.setTextColor(C_TEXT)
        t.setLineSpacing(0f, 1.25f)
        t.setPadding(dp(13), dp(10), dp(13), dp(10))
        t.background = roundBg(if (isUser) C_USER_BUBBLE else C_PANEL, if (isUser) null else C_BORDER, 16)
        val lp = LinearLayout.LayoutParams(-2, -2)
        lp.gravity = if (isUser) Gravity.END else Gravity.START
        lp.bottomMargin = dp(10)
        lp.marginStart = dp(28)
        lp.marginEnd = dp(28)
        messagesBox.addView(t, lp)
        scrollMessagesDown()
        return t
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
                        bubble(m.optString("content"), m.optString("role") == "user")
                    }
                    scrollMessagesDown()
                }
            } catch (e: Exception) {
                runOnUiThread { messagesBox.addView(label("Не удалось открыть чат: ${e.message}", 15f, C_RED)) }
            }
        }.start()
    }

    private fun loadModels() {
        if (modelsLoaded) return
        Thread {
            try {
                val data = Api.models(prefs)
                val providers = data.optJSONArray("providers") ?: return@Thread
                val labels = mutableListOf<String>()
                val keys = mutableListOf<String>()
                var selected = -1
                val activeProvider = data.optString("activeProvider")
                val activeModel = data.optString("activeModel")
                for (pi in 0 until providers.length()) {
                    val p = providers.optJSONObject(pi) ?: continue
                    val models = p.optJSONArray("models") ?: continue
                    for (mi in 0 until models.length()) {
                        val m = models.optString(mi)
                        labels.add(m)
                        keys.add("${p.optString("id")}::${m}")
                        if (p.optString("id") == activeProvider && m == activeModel) selected = labels.size - 1
                    }
                }
                val effort = data.optString("effort")
                runOnUiThread {
                    modelKeys.clear()
                    modelKeys.addAll(keys)
                    modelSpinner.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, labels).apply {
                        setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
                    }
                    if (selected >= 0) modelSpinner.setSelection(selected)
                    val ei = EFFORT_IDS.indexOf(effort)
                    if (ei >= 0) effortSpinner.setSelection(ei)
                    modelsLoaded = true
                }
            } catch (e: Exception) { /* спиннеры просто останутся пустыми */ }
        }.start()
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
            } catch (e: Exception) {
                runOnUiThread { assistantBubble.text = if (acc.isEmpty()) "Нет связи с компьютером во время ответа." else acc }
            } finally {
                runOnUiThread { sending = false; sendBtn.isEnabled = true; sendBtn.text = "Отправить" }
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
