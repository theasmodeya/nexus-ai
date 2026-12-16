package com.nexusai.phone

import androidx.activity.ComponentActivity
import android.graphics.Color
import android.os.Bundle
import android.widget.FrameLayout
import android.widget.TextView
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScannerOptions
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class ScanActivity : ComponentActivity() {
    private var cameraExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private var finished = false

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun pillBg(color: Int, radiusDp: Int = 16): android.graphics.drawable.GradientDrawable {
        val d = android.graphics.drawable.GradientDrawable()
        d.shape = android.graphics.drawable.GradientDrawable.RECTANGLE
        d.cornerRadius = dp(radiusDp).toFloat()
        d.setColor(color)
        return d
    }

    /** Уголок рамки сканирования: градиентные «грани» как у Google Gemini. */
    private fun cornerBar(color: Int, horizontal: Boolean): android.view.View {
        val bar = android.view.View(this)
        val bg = android.graphics.drawable.GradientDrawable()
        bg.shape = android.graphics.drawable.GradientDrawable.RECTANGLE
        bg.cornerRadius = dp(3).toFloat()
        bg.setColor(color)
        bar.background = bg
        bar.layoutParams = if (horizontal) {
            FrameLayout.LayoutParams(dp(58), dp(4))
        } else {
            FrameLayout.LayoutParams(dp(4), dp(58))
        }
        return bar
    }

    private fun addCorner(root: FrameLayout, color: Int, verticalGravity: Int, horizontalGravity: Int, mLeft: Int, mTop: Int, mRight: Int, mBottom: Int) {
        val h = cornerBar(color, horizontal = true)
        val hp = h.layoutParams as FrameLayout.LayoutParams
        hp.gravity = verticalGravity or horizontalGravity
        hp.leftMargin = mLeft; hp.topMargin = mTop; hp.rightMargin = mRight; hp.bottomMargin = mBottom
        root.addView(h)
        val v = cornerBar(color, horizontal = false)
        val vp = v.layoutParams as FrameLayout.LayoutParams
        vp.gravity = verticalGravity or horizontalGravity
        vp.leftMargin = mLeft; vp.topMargin = mTop; vp.rightMargin = mRight; vp.bottomMargin = mBottom
        root.addView(v)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val root = FrameLayout(this)
        root.setBackgroundColor(Color.parseColor("#0F1115")) // фон как в десктопном Nexus
        val previewView = PreviewView(this)
        root.addView(previewView, FrameLayout.LayoutParams(-1, -1))

        // Рамка сканирования с градиентными гранями Gemini (синий -> фиолетовый -> розовый)
        val metrics = resources.displayMetrics
        val frameHalf = minOf(metrics.widthPixels, metrics.heightPixels) / 2 - dp(48)
        val frameLeft = metrics.widthPixels / 2 - frameHalf
        val frameRight = metrics.widthPixels / 2 - frameHalf
        val frameTop = metrics.heightPixels / 2 - frameHalf
        val frameBottom = metrics.heightPixels / 2 - frameHalf
        val blue = Color.parseColor("#4285F4")
        val purple = Color.parseColor("#9B72CB")
        val pink = Color.parseColor("#D96570")
        addCorner(root, blue, android.view.Gravity.TOP, android.view.Gravity.START, frameLeft, frameTop, 0, 0)
        addCorner(root, purple, android.view.Gravity.TOP, android.view.Gravity.END, 0, frameTop, frameRight, 0)
        addCorner(root, pink, android.view.Gravity.BOTTOM, android.view.Gravity.END, 0, 0, frameRight, frameBottom)
        addCorner(root, blue, android.view.Gravity.BOTTOM, android.view.Gravity.START, frameLeft, 0, 0, frameBottom)

        val sparkle = TextView(this)
        sparkle.text = "✦"
        sparkle.setTextColor(purple)
        sparkle.textSize = 30f
        sparkle.gravity = android.view.Gravity.CENTER
        val sparkleParams = FrameLayout.LayoutParams(-1, -2).apply {
            gravity = android.view.Gravity.CENTER
            topMargin = -dp(24)
        }
        root.addView(sparkle, sparkleParams)

        val hint = TextView(this)
        hint.text = "Наведи камеру на QR-код на компьютере"
        hint.setTextColor(Color.parseColor("#E6E9EF"))
        hint.textSize = 16f
        hint.gravity = android.view.Gravity.CENTER
        hint.setPadding(dp(18), dp(13), dp(18), dp(13))
        hint.background = pillBg(Color.parseColor("#E6171B24"))
        val hintParams = FrameLayout.LayoutParams(-1, -2).apply {
            gravity = android.view.Gravity.BOTTOM
            leftMargin = dp(20); rightMargin = dp(20); bottomMargin = dp(30)
        }
        root.addView(hint, hintParams)
        setContentView(root)
        startCamera(previewView)
    }

    private fun startCamera(previewView: PreviewView) {
        val cameraProviderFuture = ProcessCameraProvider.getInstance(this)
        cameraProviderFuture.addListener({
            val cameraProvider = cameraProviderFuture.get()
            val preview = Preview.Builder().build().also { it.setSurfaceProvider(previewView.surfaceProvider) }
            val options = BarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
            val scanner = BarcodeScanning.getClient(options)
            val analysis = ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
            analysis.setAnalyzer(cameraExecutor) { proxy: ImageProxy ->
                val mediaImage = proxy.image
                if (mediaImage != null) {
                    val input = InputImage.fromMediaImage(mediaImage, proxy.imageInfo.rotationDegrees)
                    scanner.process(input)
                        .addOnSuccessListener { barcodes ->
                            if (!finished) {
                                for (b in barcodes) {
                                    val raw = b.rawValue
                                    if (!raw.isNullOrEmpty()) {
                                        finished = true
                                        intent.putExtra("qr", raw)
                                        setResult(RESULT_OK, intent)
                                        finish()
                                        break
                                    }
                                }
                            }
                        }
                        .addOnCompleteListener { proxy.close() }
                } else {
                    proxy.close()
                }
            }
            try {
                cameraProvider.unbindAll()
                cameraProvider.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
            } catch (e: Exception) {
                finish()
            }
        }, ContextCompat.getMainExecutor(this))
    }

    override fun onDestroy() {
        cameraExecutor.shutdown()
        super.onDestroy()
    }
}
