package com.ryan.robbaniexam.ui.main

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.view.WindowManager
import android.widget.ArrayAdapter
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import com.google.android.material.button.MaterialButton
import com.google.android.material.textfield.TextInputEditText
import com.google.gson.Gson
import com.ryan.robbaniexam.R
import com.ryan.robbaniexam.data.model.ExamSession
import com.ryan.robbaniexam.data.model.StudentInfo
import com.ryan.robbaniexam.data.repository.ExamRepository
import com.ryan.robbaniexam.databinding.ActivityMainBinding
import com.ryan.robbaniexam.security.ExamAlarmPlayer
import com.ryan.robbaniexam.security.ExamSecurityManager
import com.ryan.robbaniexam.ui.exam.ExamActivity
import com.ryan.robbaniexam.ui.scan.QrScanActivity
import java.util.UUID

class MainActivity : AppCompatActivity() {

    private lateinit var binding: ActivityMainBinding
    private lateinit var securityManager: ExamSecurityManager
    private var isProgrammaticCodeChange: Boolean = false
    private var announcementStreamHandle: ExamRepository.StreamHandle? = null
    internal var activeDialog: AlertDialog? = null
        private set
    internal var activeDialogTitle: String = ""
        private set

    private val defaultClasses = listOf(
        "7A", "7B", "7C",
        "8A", "8B", "8C",
        "9A", "9B", "9C",
        "X IPA 1", "X IPA 2", "X IPS 1", "X IPS 2",
        "XI IPA 1", "XI IPA 2", "XI IPS 1", "XI IPS 2",
        "XII IPA 1", "XII IPA 2", "XII IPS 1", "XII IPS 2"
    )

    private val qrScanLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == RESULT_OK) {
            val qrCodeData = result.data?.getStringExtra("EXTRA_QR_RESULT")
            if (!qrCodeData.isNullOrBlank()) {
                val trimmedQr = qrCodeData.trim()
                val parsedSession = ExamRepository.parseExamSessionFromQr(trimmedQr)
                if (parsedSession != null) {
                    val candidateCode = parsedSession.examCode.trim()
                    isProgrammaticCodeChange = true
                    binding.etExamCode.setText(candidateCode)
                    isProgrammaticCodeChange = false
                    hideExamPreview()
                    verifyScannedQrAgainstServer(candidateCode)
                    return@registerForActivityResult
                }

                if (trimmedQr.startsWith("{") || ExamRepository.isDirectUrlInput(trimmedQr)) {
                    hideExamPreview()
                    isProgrammaticCodeChange = true
                    binding.etExamCode.setText("")
                    isProgrammaticCodeChange = false
                    showInfoDialog(
                        title = "QR Code Ditolak",
                        message = "QR Code berisi link bebas atau format tidak resmi. Pindai QR Code resmi dari Dashboard Pengawas."
                    )
                    return@registerForActivityResult
                }

                isProgrammaticCodeChange = true
                binding.etExamCode.setText(trimmedQr)
                isProgrammaticCodeChange = false
                hideExamPreview()
                verifyScannedQrAgainstServer(trimmedQr)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)

        securityManager = ExamSecurityManager(this)
        val prefs = getSharedPreferences("robbani_student_prefs", Context.MODE_PRIVATE)

        val savedName = prefs.getString("KEY_STUDENT_NAME", "")
        val savedNis = prefs.getString("KEY_STUDENT_NIS", "")
        val savedClass = prefs.getString("KEY_STUDENT_CLASS", "")
        if (!savedName.isNullOrEmpty()) binding.etStudentName.setText(savedName)
        if (!savedNis.isNullOrEmpty()) binding.etStudentNis.setText(savedNis)

        val classAdapter = ArrayAdapter(this, android.R.layout.simple_dropdown_item_1line, defaultClasses.toMutableList())
        binding.actClass.setAdapter(classAdapter)
        if (!savedClass.isNullOrEmpty()) binding.actClass.setText(savedClass, false)

        updateReadinessStatus()
        loadGlobalAnnouncement()
        loadDynamicClasses(classAdapter)

        binding.etExamCode.doAfterTextChanged {
            if (!isProgrammaticCodeChange) {
                hideExamPreview()
            }
        }

        binding.tvSecurityChip.setOnClickListener {
            if (!securityManager.canDrawOverlays(this)) {
                openOverlayPermissionSettings()
            }
        }

        binding.btnScanQr.setOnClickListener {
            qrScanLauncher.launch(Intent(this, QrScanActivity::class.java))
        }

        binding.btnTestAlarm.setOnClickListener {
            ExamAlarmPlayer.playWarningBeep(this)
            Toast.makeText(this, "Tes suara alarm & getar aktif!", Toast.LENGTH_SHORT).show()
        }

        binding.btnStartExam.setOnClickListener {
            val name = binding.etStudentName.text.toString().trim()
            val nis = binding.etStudentNis.text.toString().trim()
            val className = binding.actClass.text.toString().trim()
            val codeOrToken = binding.etExamCode.text.toString().trim()

            if (name.isEmpty()) {
                binding.etStudentName.error = "Nama siswa wajib diisi"
                return@setOnClickListener
            }
            if (className.isEmpty()) {
                binding.actClass.error = "Pilih / ketik kelas"
                return@setOnClickListener
            }
            if (codeOrToken.isEmpty()) {
                binding.etExamCode.error = "Kode / Token Ujian wajib diisi"
                return@setOnClickListener
            }

            if (!securityManager.isNetworkConnected(this)) {
                Toast.makeText(this, "Tidak ada koneksi internet! Aktifkan Wi-Fi atau data seluler.", Toast.LENGTH_LONG).show()
                updateReadinessStatus()
                return@setOnClickListener
            }

            var stableId = prefs.getString("KEY_STUDENT_DEVICE_ID", null)
            if (stableId.isNullOrBlank()) {
                stableId = "STU-" + UUID.randomUUID().toString().take(8).uppercase()
            }

            prefs.edit().apply {
                putString("KEY_STUDENT_NAME", name)
                putString("KEY_STUDENT_NIS", nis)
                putString("KEY_STUDENT_CLASS", className)
                putString("KEY_STUDENT_DEVICE_ID", stableId)
                apply()
            }

            val student = StudentInfo(
                studentId = stableId,
                name = name,
                className = className,
                nis = nis
            )

            setLoadingState(true)
            ExamRepository.resolveExamSessionWithStatusAsync(codeOrToken, className) { result ->
                if (isFinishing || isDestroyed) return@resolveExamSessionWithStatusAsync
                setLoadingState(false)
                when (result.status) {
                    ExamRepository.ExamResolveStatus.FOUND_REMOTE -> {
                        val resolved = result.session!!
                        showExamPreview(resolved)
                        if (ExamRepository.requiresTokenInput(resolved, codeOrToken)) {
                            showTokenVerificationDialog(student, resolved)
                        } else {
                            proceedWithOverlayCheckAndLaunch(student, resolved)
                        }
                    }
                    ExamRepository.ExamResolveStatus.DIRECT_URL_NOT_ALLOWED -> {
                        hideExamPreview()
                        showInfoDialog(
                            title = "Link / URL Bebas Ditolak",
                            message = "Siswa tidak diperbolehkan masuk memakai alamat website/link langsung.\n\nMasukkan Kode Ujian atau Token Ujian resmi dari Pengawas, atau pindai QR Code Ujian.",
                            positiveText = "Mengerti"
                        )
                    }
                    ExamRepository.ExamResolveStatus.CLASS_NOT_ALLOWED -> {
                        hideExamPreview()
                        val allowedText = result.session?.targetClasses.orEmpty().joinToString(", ").ifEmpty { "-" }
                        showInfoDialog(
                            title = "Kelas Tidak Terdaftar",
                            message = "Kelas \"$className\" tidak termasuk peserta untuk ujian \"${result.session?.title?.ifEmpty { resolvedCodeLabel(result.session, codeOrToken) }}\".\n\nKelas yang diizinkan: $allowedText",
                            positiveText = "Perbaiki Kelas"
                        )
                    }
                    ExamRepository.ExamResolveStatus.NOT_FOUND -> {
                        hideExamPreview()
                        showInfoDialog(
                            title = "Token / Kode Ujian Tidak Terdaftar",
                            message = "Kode atau token \"$codeOrToken\" belum terdaftar di server atau sudah tidak aktif.\n\nPastikan Anda memasukkan Kode/Token Ujian resmi dari Pengawas atau memindai QR Code yang aktif.",
                            positiveText = "Periksa Lagi"
                        )
                    }
                    ExamRepository.ExamResolveStatus.NETWORK_ERROR -> {
                        showInfoDialog(
                            title = "Koneksi Server Bermasalah",
                            message = "Gagal memverifikasi kode/token ujian ke server. Periksa koneksi Wi-Fi / data seluler Anda lalu coba lagi."
                        )
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        updateReadinessStatus()
        loadGlobalAnnouncement()
        startAnnouncementStream()
    }

    override fun onPause() {
        super.onPause()
        announcementStreamHandle?.stop()
        announcementStreamHandle = null
    }

    override fun onDestroy() {
        super.onDestroy()
        announcementStreamHandle?.stop()
        announcementStreamHandle = null
        activeDialog?.dismiss()
        activeDialog = null
    }

    private fun loadDynamicClasses(adapter: ArrayAdapter<String>) {
        ExamRepository.fetchAvailableClasses { remoteClasses ->
            if (!isFinishing && !isDestroyed && remoteClasses.isNotEmpty()) {
                adapter.clear()
                adapter.addAll(remoteClasses)
                adapter.notifyDataSetChanged()
            }
        }
    }

    private fun openOverlayPermissionSettings() {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:$packageName")
            )
            startActivity(intent)
        } catch (_: Exception) {
            Toast.makeText(this, "Buka Pengaturan -> Aplikasi -> Robbani Exam -> Tampilkan di atas aplikasi lain", Toast.LENGTH_LONG).show()
        }
    }

    private fun updateReadinessStatus() {
        val devActive = securityManager.checkDeveloperOptions(this)
        val overlayReady = securityManager.canDrawOverlays(this)

        when {
            devActive -> {
                binding.tvSecurityChip.text = "USB Debug Aktif"
                binding.tvSecurityChip.setTextColor(ContextCompat.getColor(this, R.color.robbani_yellow))
            }
            !overlayReady -> {
                binding.tvSecurityChip.text = "Aktifkan Izin Kunci"
                binding.tvSecurityChip.setTextColor(ContextCompat.getColor(this, R.color.robbani_yellow))
            }
            else -> {
                binding.tvSecurityChip.text = "Kunci Penuh Siap"
                binding.tvSecurityChip.setTextColor(0xFF6EE7B7.toInt())
            }
        }

        val online = securityManager.isNetworkConnected(this)
        if (online) {
            binding.tvNetworkChip.text = "Koneksi Online"
            binding.tvNetworkChip.setTextColor(0xFF7DD3FC.toInt())
        } else {
            binding.tvNetworkChip.text = "Offline"
            binding.tvNetworkChip.setTextColor(0xFFFCA5A5.toInt())
        }
    }

    private fun loadGlobalAnnouncement() {
        ExamRepository.fetchBroadcastAnnouncement { message ->
            if (!isFinishing && !isDestroyed) {
                applyAnnouncementBanner(message ?: "")
            }
        }
    }

    private fun startAnnouncementStream() {
        announcementStreamHandle?.stop()
        announcementStreamHandle = ExamRepository.startAnnouncementStream { state ->
            if (!isFinishing && !isDestroyed) {
                applyAnnouncementBanner(state.message)
            }
        }
    }

    private fun applyAnnouncementBanner(message: String) {
        if (message.isNotBlank()) {
            binding.tvAnnouncementText.text = message
            binding.cardAnnouncement.visibility = View.VISIBLE
        } else {
            binding.cardAnnouncement.visibility = View.GONE
        }
    }

    private fun showExamPreview(session: ExamSession) {
        binding.tvPreviewExamTitle.text = session.title.ifEmpty { "Sesi Ujian Siap" }
        val subjectText = if (session.subject.isNotEmpty()) "${session.subject} • " else ""
        val tokenBadge = if (session.token.trim().isNotEmpty()) " • Token Wajib" else ""
        binding.tvPreviewExamMeta.text =
            "${subjectText}Kode: ${session.examCode} • Durasi ${session.durationMinutes} menit • Batas ${session.maxViolations}x$tokenBadge"
        binding.layoutExamPreview.visibility = View.VISIBLE
    }

    private fun hideExamPreview() {
        binding.layoutExamPreview.visibility = View.GONE
    }

    private fun setLoadingState(loading: Boolean) {
        binding.btnStartExam.isEnabled = !loading
        binding.btnStartExam.text = if (loading) "Memverifikasi Kode & Token..." else getString(R.string.btn_start_exam)
    }

    private fun resolvedCodeLabel(session: ExamSession?, fallback: String): String {
        return session?.examCode?.takeIf { it.isNotBlank() } ?: fallback
    }

    private fun verifyScannedQrAgainstServer(candidateCode: String) {
        if (!securityManager.isNetworkConnected(this)) {
            Toast.makeText(this, "Offline: sambungkan internet untuk verifikasi QR Code ke server.", Toast.LENGTH_LONG).show()
            return
        }
        setLoadingState(true)
        ExamRepository.resolveExamSessionWithStatusAsync(candidateCode) { result ->
            if (isFinishing || isDestroyed) return@resolveExamSessionWithStatusAsync
            setLoadingState(false)
            when (result.status) {
                ExamRepository.ExamResolveStatus.FOUND_REMOTE -> {
                    val resolved = result.session!!
                    showExamPreview(resolved)
                    Toast.makeText(this, "QR Terverifikasi: ${resolved.title}", Toast.LENGTH_SHORT).show()
                }
                ExamRepository.ExamResolveStatus.DIRECT_URL_NOT_ALLOWED,
                ExamRepository.ExamResolveStatus.NOT_FOUND -> {
                    hideExamPreview()
                    showInfoDialog(
                        title = "QR / Kode Ujian Tidak Terdaftar",
                        message = "Kode \"$candidateCode\" tidak terdaftar di server atau ujian sudah dihapus Pengawas."
                    )
                }
                ExamRepository.ExamResolveStatus.CLASS_NOT_ALLOWED,
                ExamRepository.ExamResolveStatus.NETWORK_ERROR -> {
                    hideExamPreview()
                    showInfoDialog(
                        title = "Gagal Memverifikasi QR Code",
                        message = "Tidak dapat memeriksa QR Code ke server. Periksa koneksi internet Anda lalu coba lagi."
                    )
                }
            }
        }
    }

    private fun showInfoDialog(title: String, message: String, positiveText: String = "OK") {
        activeDialog?.dismiss()
        activeDialogTitle = title
        val dialog = AlertDialog.Builder(this)
            .setTitle(title)
            .setMessage(message)
            .setPositiveButton(positiveText, null)
            .create()
        dialog.setOnDismissListener {
            if (activeDialog === dialog) {
                activeDialog = null
                activeDialogTitle = ""
            }
        }
        activeDialog = dialog
        dialog.show()
    }

    private fun showTokenVerificationDialog(student: StudentInfo, session: ExamSession) {
        val dialogView = layoutInflater.inflate(R.layout.dialog_exam_token, null)
        val subtitle = dialogView.findViewById<TextView>(R.id.tvTokenDialogSubtitle)
        val etToken = dialogView.findViewById<TextInputEditText>(R.id.etExamTokenInput)
        val btnCancel = dialogView.findViewById<MaterialButton>(R.id.btnCancelToken)
        val btnConfirm = dialogView.findViewById<MaterialButton>(R.id.btnConfirmToken)

        subtitle.text = "Ujian \"${session.title.ifEmpty { session.examCode }}\" memerlukan Token Ujian resmi dari Pengawas."

        activeDialog?.dismiss()
        activeDialogTitle = getString(R.string.exam_token_dialog_title)
        val dialog = AlertDialog.Builder(this)
            .setView(dialogView)
            .setCancelable(false)
            .create()
        dialog.setOnDismissListener {
            if (activeDialog === dialog) {
                activeDialog = null
                activeDialogTitle = ""
            }
        }
        activeDialog = dialog

        btnCancel.setOnClickListener {
            dialog.dismiss()
        }

        btnConfirm.setOnClickListener {
            val enteredToken = etToken.text?.toString()?.trim() ?: ""
            if (enteredToken.isEmpty()) {
                etToken.error = "Token Ujian wajib diisi"
                return@setOnClickListener
            }
            if (!ExamRepository.verifyExamToken(enteredToken, session)) {
                etToken.error = "Token tidak terdaftar / tidak cocok!"
                Toast.makeText(this, "Token ditolak! Minta token resmi dari pengawas.", Toast.LENGTH_SHORT).show()
                return@setOnClickListener
            }
            dialog.dismiss()
            proceedWithOverlayCheckAndLaunch(student, session)
        }

        dialog.window?.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE)
        dialog.show()
        etToken.requestFocus()
    }

    private fun proceedWithOverlayCheckAndLaunch(student: StudentInfo, session: ExamSession) {
        if (!securityManager.canDrawOverlays(this)) {
            activeDialog?.dismiss()
            activeDialogTitle = "Aktifkan Kunci Layar Penuh"
            val dialog = AlertDialog.Builder(this)
                .setTitle("Aktifkan Kunci Layar Penuh")
                .setMessage("Izinkan 'Tampilkan di atas aplikasi lain' agar aplikasi tetap mengunci layar jika tombol Recent + Back ditekan.")
                .setPositiveButton("Aktifkan Izin") { _, _ ->
                    openOverlayPermissionSettings()
                }
                .setNegativeButton("Lanjutkan Ujian") { _, _ ->
                    launchExam(student, session)
                }
                .create()
            dialog.setOnDismissListener {
                if (activeDialog === dialog) {
                    activeDialog = null
                    activeDialogTitle = ""
                }
            }
            activeDialog = dialog
            dialog.show()
        } else {
            launchExam(student, session)
        }
    }

    private fun launchExam(student: StudentInfo, session: ExamSession) {
        val intent = Intent(this, ExamActivity::class.java).apply {
            putExtra("EXTRA_STUDENT_JSON", Gson().toJson(student))
            putExtra("EXTRA_SESSION_JSON", Gson().toJson(session))
        }
        startActivity(intent)
    }
}
