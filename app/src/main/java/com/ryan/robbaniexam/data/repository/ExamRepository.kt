package com.ryan.robbaniexam.data.repository

import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.gson.Gson
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import com.ryan.robbaniexam.data.model.ExamSession
import com.ryan.robbaniexam.data.model.LiveStudentStatus
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

object ExamRepository {
    private val gson = Gson()
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }
    private val writeExecutor = Executors.newSingleThreadExecutor()

    // Standardized Firebase Realtime Database URL
    var firebaseDbUrl: String = "https://robbaniexam-default-rtdb.firebaseio.com"

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .build()

    private val sseClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .retryOnConnectionFailure(true)
        .build()

    enum class ExamResolveStatus {
        FOUND_REMOTE,
        DIRECT_URL_NOT_ALLOWED,
        CLASS_NOT_ALLOWED,
        NOT_FOUND,
        NETWORK_ERROR
    }

    data class ExamResolveResult(
        val session: ExamSession?,
        val status: ExamResolveStatus
    )

    data class RemoteCommandUpdate(
        val remoteCommand: String = "",
        val remoteMessage: String = "",
        val status: String? = null,
        val violationCount: Int? = null,
        val remoteCommandAt: Long = 0L
    )

    data class AnnouncementState(
        val message: String = "",
        val updatedAt: Long = 0L
    )

    class StreamHandle {
        private val cancelled = AtomicBoolean(false)
        @Volatile
        var isConnected: Boolean = false
        @Volatile
        var currentCall: Call? = null
        @Volatile
        var workerThread: Thread? = null

        val isCancelled: Boolean get() = cancelled.get()

        fun stop() {
            cancelled.set(true)
            isConnected = false
            try {
                currentCall?.cancel()
            } catch (_: Exception) {
            }
            try {
                workerThread?.interrupt()
            } catch (_: Exception) {
            }
        }
    }

    private fun normalizedBaseUrl(): String {
        return if (firebaseDbUrl.endsWith("/")) firebaseDbUrl.dropLast(1) else firebaseDbUrl
    }

    fun sanitizeId(rawId: String): String {
        return rawId.replace(Regex("[^a-zA-Z0-9_-]"), "_").ifEmpty { "STU_UNKNOWN" }
    }

    fun isDirectUrlInput(input: String): Boolean {
        val clean = input.trim()
        if (clean.isEmpty()) return false
        return clean.startsWith("http://", ignoreCase = true) ||
            clean.startsWith("https://", ignoreCase = true) ||
            clean.contains("://") ||
            clean.contains("/") ||
            clean.contains("\\") ||
            clean.contains(".")
    }

    fun normalizeClassName(name: String): String {
        return name.trim().replace(Regex("\\s+"), "").lowercase()
    }

    fun isClassAllowedForSession(studentClass: String, targetClasses: List<String>?): Boolean {
        val safeTargets = targetClasses?.map { it.trim() }?.filter { it.isNotEmpty() }.orEmpty()
        if (safeTargets.isEmpty()) return true
        if (safeTargets.any { it.equals("Semua Kelas", ignoreCase = true) || it.equals("ALL", ignoreCase = true) }) {
            return true
        }
        val cleanStudent = normalizeClassName(studentClass)
        if (cleanStudent.isEmpty()) return false
        return safeTargets.any { normalizeClassName(it) == cleanStudent }
    }

    fun requiresTokenInput(session: ExamSession, enteredCodeOrToken: String): Boolean {
        val expectedToken = session.token.trim()
        if (expectedToken.isEmpty()) return false
        return !enteredCodeOrToken.trim().equals(expectedToken, ignoreCase = true)
    }

    fun verifyExamToken(enteredToken: String, session: ExamSession): Boolean {
        val expectedToken = session.token.trim()
        if (expectedToken.isEmpty()) return true
        val actual = enteredToken.trim()
        return actual.isNotEmpty() && actual.equals(expectedToken, ignoreCase = true)
    }

    fun isValidExamSessionRecord(session: ExamSession?): Boolean {
        if (session == null) return false
        if (!session.isExamActive()) return false
        if (session.examCode.trim().isEmpty()) return false
        val url = session.moodleUrl.trim()
        return url.startsWith("http://", ignoreCase = true) || url.startsWith("https://", ignoreCase = true)
    }

    /**
     * Parses a QR code generated by the Admin Dashboard purely to extract its exam metadata/code.
     * Plain URLs and malformed strings are rejected; callers must still verify the exam live against Firebase.
     */
    fun parseExamSessionFromQr(qrContent: String): ExamSession? {
        val trimmed = qrContent.trim()
        if (!trimmed.startsWith("{")) return null

        return try {
            val session = gson.fromJson(trimmed, ExamSession::class.java)
            if (isValidExamSessionRecord(session)) session else null
        } catch (_: Exception) {
            null
        }
    }

    private enum class HttpLookupOutcome {
        FOUND,
        NOT_FOUND,
        NETWORK_ERROR
    }

    private data class HttpExamLookup(
        val outcome: HttpLookupOutcome,
        val session: ExamSession? = null
    )

    private fun fetchExamByDirectKey(cleanInput: String): HttpExamLookup {
        val targetUrl = "${normalizedBaseUrl()}/exams/${sanitizeId(cleanInput.uppercase())}.json"
        val request = Request.Builder().url(targetUrl).get().build()
        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                return HttpExamLookup(HttpLookupOutcome.NETWORK_ERROR)
            }
            val body = response.body?.string()?.trim()
            if (body == "null" || body.isNullOrBlank()) {
                return HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }
            val parsed = try {
                gson.fromJson(body, ExamSession::class.java)
            } catch (_: Exception) {
                null
            }
            return if (isValidExamSessionRecord(parsed)) {
                HttpExamLookup(HttpLookupOutcome.FOUND, parsed)
            } else {
                HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }
        }
    }

    private fun fetchExamFromCatalogByCodeOrToken(cleanInput: String, studentClass: String): HttpExamLookup {
        val catalogUrl = "${normalizedBaseUrl()}/exams.json"
        val request = Request.Builder().url(catalogUrl).get().build()
        httpClient.newCall(request).execute().use { response ->
            if (!response.isSuccessful) {
                return HttpExamLookup(HttpLookupOutcome.NETWORK_ERROR)
            }
            val body = response.body?.string()?.trim()
            if (body == "null" || body.isNullOrBlank()) {
                return HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }
            val root = try {
                JsonParser.parseString(body)
            } catch (_: Exception) {
                return HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }
            if (!root.isJsonObject) {
                return HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }

            val matches = mutableListOf<ExamSession>()
            root.asJsonObject.entrySet().forEach { (_, elem) ->
                if (elem.isJsonObject) {
                    val candidate = try {
                        gson.fromJson(elem, ExamSession::class.java)
                    } catch (_: Exception) {
                        null
                    }
                    if (isValidExamSessionRecord(candidate) && candidate != null) {
                        val codeMatches = candidate.examCode.trim().equals(cleanInput, ignoreCase = true)
                        val tokenMatches = candidate.token.trim().isNotEmpty() &&
                            candidate.token.trim().equals(cleanInput, ignoreCase = true)
                        if (codeMatches || tokenMatches) {
                            matches.add(candidate)
                        }
                    }
                }
            }

            if (matches.isEmpty()) {
                return HttpExamLookup(HttpLookupOutcome.NOT_FOUND)
            }

            val preferred = if (studentClass.isNotBlank()) {
                matches.firstOrNull { isClassAllowedForSession(studentClass, it.targetClasses) } ?: matches.first()
            } else {
                matches.first()
            }
            return HttpExamLookup(HttpLookupOutcome.FOUND, preferred)
        }
    }

    fun resolveExamSessionBlocking(input: String, studentClass: String = ""): ExamResolveResult {
        val cleanInput = input.trim()
        if (cleanInput.isEmpty()) {
            return ExamResolveResult(null, ExamResolveStatus.NOT_FOUND)
        }
        if (isDirectUrlInput(cleanInput)) {
            return ExamResolveResult(null, ExamResolveStatus.DIRECT_URL_NOT_ALLOWED)
        }

        var resolved: ExamSession? = null
        var status = ExamResolveStatus.NETWORK_ERROR

        for (attempt in 0..1) {
            try {
                val direct = fetchExamByDirectKey(cleanInput)
                when (direct.outcome) {
                    HttpLookupOutcome.FOUND -> {
                        resolved = direct.session
                        status = ExamResolveStatus.FOUND_REMOTE
                    }
                    HttpLookupOutcome.NETWORK_ERROR -> {
                        status = ExamResolveStatus.NETWORK_ERROR
                    }
                    HttpLookupOutcome.NOT_FOUND -> {
                        val catalog = fetchExamFromCatalogByCodeOrToken(cleanInput, studentClass)
                        when (catalog.outcome) {
                            HttpLookupOutcome.FOUND -> {
                                resolved = catalog.session
                                status = ExamResolveStatus.FOUND_REMOTE
                            }
                            HttpLookupOutcome.NOT_FOUND -> {
                                status = ExamResolveStatus.NOT_FOUND
                            }
                            HttpLookupOutcome.NETWORK_ERROR -> {
                                status = ExamResolveStatus.NETWORK_ERROR
                            }
                        }
                    }
                }
            } catch (_: Exception) {
                status = ExamResolveStatus.NETWORK_ERROR
            }

            if (status != ExamResolveStatus.NETWORK_ERROR) break
            if (attempt == 0) {
                try {
                    Thread.sleep(450L)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }

        if (status == ExamResolveStatus.FOUND_REMOTE && resolved != null && studentClass.isNotBlank()) {
            if (!isClassAllowedForSession(studentClass, resolved.targetClasses)) {
                return ExamResolveResult(resolved, ExamResolveStatus.CLASS_NOT_ALLOWED)
            }
        }

        return ExamResolveResult(resolved, status)
    }

    fun resolveExamSessionWithStatusAsync(
        input: String,
        studentClass: String = "",
        onResult: (ExamResolveResult) -> Unit
    ) {
        val cleanInput = input.trim()
        if (cleanInput.isEmpty()) {
            onResult(ExamResolveResult(null, ExamResolveStatus.NOT_FOUND))
            return
        }
        if (isDirectUrlInput(cleanInput)) {
            onResult(ExamResolveResult(null, ExamResolveStatus.DIRECT_URL_NOT_ALLOWED))
            return
        }

        Thread {
            val result = resolveExamSessionBlocking(cleanInput, studentClass)
            mainHandler.post {
                onResult(result)
            }
        }.start()
    }

    fun fetchBroadcastAnnouncement(onResult: (String?) -> Unit) {
        fetchBroadcastAnnouncementState { state ->
            onResult(state?.message?.takeIf { it.isNotEmpty() })
        }
    }

    fun fetchBroadcastAnnouncementState(onResult: (AnnouncementState?) -> Unit) {
        Thread {
            var state: AnnouncementState? = null
            try {
                val targetUrl = "${normalizedBaseUrl()}/settings/announcement.json"
                val request = Request.Builder().url(targetUrl).get().build()
                httpClient.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        val body = response.body?.string()?.trim()
                        if (body == "null") {
                            state = AnnouncementState(message = "", updatedAt = 0L)
                        } else if (!body.isNullOrBlank()) {
                            val elem = JsonParser.parseString(body)
                            if (elem.isJsonObject) {
                                val obj = elem.asJsonObject
                                val text = obj.get("message")?.takeIf { !it.isJsonNull }?.asString?.trim() ?: ""
                                val updatedAt = obj.get("updatedAt")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                                state = AnnouncementState(message = text, updatedAt = updatedAt)
                            } else if (elem.isJsonPrimitive) {
                                val text = elem.asString.trim()
                                state = AnnouncementState(message = text, updatedAt = 0L)
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
            mainHandler.post { onResult(state) }
        }.start()
    }

    fun parseAnnouncementSsePayload(eventType: String, rawJson: String): AnnouncementState? {
        if (eventType != "put" && eventType != "patch") return null
        if (rawJson.isBlank() || rawJson == "null") return null
        return try {
            val root = JsonParser.parseString(rawJson).asJsonObject
            val path = root.get("path")?.asString ?: "/"
            val dataElem = root.get("data") ?: return null
            if (dataElem.isJsonNull) {
                return if (path == "/" || path == "/message") {
                    AnnouncementState(message = "", updatedAt = 0L)
                } else {
                    null
                }
            }

            if (path == "/" && dataElem.isJsonObject) {
                val obj = dataElem.asJsonObject
                val msg = obj.get("message")?.takeIf { !it.isJsonNull }?.asString?.trim() ?: ""
                val updatedAt = obj.get("updatedAt")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                AnnouncementState(message = msg, updatedAt = updatedAt)
            } else if (path == "/" && dataElem.isJsonPrimitive) {
                AnnouncementState(message = dataElem.asString.trim(), updatedAt = 0L)
            } else if (path == "/message" && dataElem.isJsonPrimitive) {
                AnnouncementState(message = dataElem.asString.trim(), updatedAt = System.currentTimeMillis())
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Streams /settings/announcement.json via Firebase SSE so mass announcements reach
     * both MainActivity and active ExamActivity screens in real time.
     */
    fun startAnnouncementStream(onUpdate: (AnnouncementState) -> Unit): StreamHandle {
        val handle = StreamHandle()
        val streamUrl = "${normalizedBaseUrl()}/settings/announcement.json"

        val thread = Thread {
            while (!handle.isCancelled && !Thread.currentThread().isInterrupted) {
                try {
                    val request = Request.Builder()
                        .url(streamUrl)
                        .header("Accept", "text/event-stream")
                        .header("Accept-Encoding", "identity")
                        .header("Cache-Control", "no-cache")
                        .build()

                    val call = sseClient.newCall(request)
                    handle.currentCall = call

                    call.execute().use { response ->
                        val body = response.body
                        if (response.isSuccessful && body != null) {
                            val source = body.source()
                            var currentEvent = ""
                            while (!handle.isCancelled && !source.exhausted()) {
                                val line = source.readUtf8Line() ?: break
                                when {
                                    line.startsWith("event:") -> {
                                        currentEvent = line.removePrefix("event:").trim()
                                    }
                                    line.startsWith("data:") -> {
                                        val data = line.removePrefix("data:").trim()
                                        val state = parseAnnouncementSsePayload(currentEvent, data)
                                        if (state != null) {
                                            mainHandler.post {
                                                if (!handle.isCancelled) {
                                                    onUpdate(state)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (e: Exception) {
                    Log.w("RobbaniSSE", "Announcement stream error: ${e.message}")
                }

                if (!handle.isCancelled) {
                    try {
                        Thread.sleep(2000L)
                    } catch (_: InterruptedException) {
                        break
                    }
                }
            }
        }
        handle.workerThread = thread
        thread.start()
        return handle
    }

    /**
     * Fetches dynamic class list managed by Admin in Firebase /classes.json.
     */
    fun fetchAvailableClasses(onResult: (List<String>) -> Unit) {
        Thread {
            val classes = mutableListOf<String>()
            try {
                val targetUrl = "${normalizedBaseUrl()}/classes.json"
                val request = Request.Builder().url(targetUrl).get().build()
                httpClient.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        val body = response.body?.string()?.trim()
                        if (!body.isNullOrBlank() && body != "null") {
                            val root = JsonParser.parseString(body)
                            if (root.isJsonObject) {
                                root.asJsonObject.entrySet().forEach { entry ->
                                    val v = entry.value
                                    val name = if (v.isJsonObject) {
                                        v.asJsonObject.get("name")?.takeIf { !it.isJsonNull }?.asString?.trim()
                                    } else if (v.isJsonPrimitive) {
                                        v.asString.trim()
                                    } else null
                                    if (!name.isNullOrEmpty()) classes.add(name)
                                }
                            } else if (root.isJsonArray) {
                                root.asJsonArray.forEach { item ->
                                    val name = if (item.isJsonObject) {
                                        item.asJsonObject.get("name")?.takeIf { !it.isJsonNull }?.asString?.trim()
                                    } else if (item.isJsonPrimitive) {
                                        item.asString.trim()
                                    } else null
                                    if (!name.isNullOrEmpty()) classes.add(name)
                                }
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
            mainHandler.post { onResult(classes.distinct().sorted()) }
        }.start()
    }

    /**
     * Sends student status & violations via PATCH so heartbeats never overwrite pending remoteCommand from dashboard.
     */
    fun pushLiveStudentStatus(status: LiveStudentStatus, onComplete: ((Boolean) -> Unit)? = null) {
        writeExecutor.execute {
            var success = false
            try {
                val obj = gson.toJsonTree(status).asJsonObject
                obj.remove("remoteCommand")
                obj.remove("remoteMessage")
                obj.remove("remoteCommandAt")
                val body = obj.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
                val cleanStudentId = sanitizeId(status.studentId)
                val targetUrl = "${normalizedBaseUrl()}/students/$cleanStudentId.json"

                val request = Request.Builder()
                    .url(targetUrl)
                    .patch(body)
                    .build()

                httpClient.newCall(request).execute().use { response ->
                    success = response.isSuccessful
                }
            } catch (e: Exception) {
                e.printStackTrace()
            }
            if (onComplete != null) {
                mainHandler.post { onComplete(success) }
            }
        }
    }

    /**
     * Parses a Firebase RTDB SSE "put" or "patch" event payload into RemoteCommandUpdate.
     */
    fun parseSseEventPayload(eventType: String, rawJson: String): RemoteCommandUpdate? {
        if (eventType != "put" && eventType != "patch") return null
        if (rawJson.isBlank() || rawJson == "null") return null
        return try {
            val root = JsonParser.parseString(rawJson).asJsonObject
            val path = root.get("path")?.asString ?: "/"
            val dataElem = root.get("data") ?: return null
            if (dataElem.isJsonNull) return null

            if (path == "/" && dataElem.isJsonObject) {
                val obj: JsonObject = dataElem.asJsonObject
                val cmd = obj.get("remoteCommand")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val msg = obj.get("remoteMessage")?.takeIf { !it.isJsonNull }?.asString ?: ""
                val cmdAt = obj.get("remoteCommandAt")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                val st = obj.get("status")?.takeIf { !it.isJsonNull }?.asString
                val vc = obj.get("violationCount")?.takeIf { !it.isJsonNull }?.asInt
                RemoteCommandUpdate(cmd, msg, st, vc, cmdAt)
            } else if (path == "/remoteCommand" && dataElem.isJsonPrimitive) {
                RemoteCommandUpdate(remoteCommand = dataElem.asString)
            } else if (path == "/remoteMessage" && dataElem.isJsonPrimitive) {
                RemoteCommandUpdate(remoteMessage = dataElem.asString)
            } else if (path == "/status" && dataElem.isJsonPrimitive) {
                RemoteCommandUpdate(status = dataElem.asString)
            } else if (path == "/violationCount" && dataElem.isJsonPrimitive) {
                RemoteCommandUpdate(violationCount = dataElem.asInt)
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    /**
     * Opens a persistent Firebase RTDB SSE stream on /students/{studentId}.json
     * so remote teacher commands (MESSAGE, UNLOCK, FORCE_FINISH) arrive in <500ms.
     */
    fun startStudentCommandStream(
        studentId: String,
        onUpdate: (RemoteCommandUpdate) -> Unit
    ): StreamHandle {
        val handle = StreamHandle()
        val cleanId = sanitizeId(studentId)
        val streamUrl = "${normalizedBaseUrl()}/students/$cleanId.json"

        val thread = Thread {
            while (!handle.isCancelled && !Thread.currentThread().isInterrupted) {
                try {
                    val request = Request.Builder()
                        .url(streamUrl)
                        .header("Accept", "text/event-stream")
                        .header("Accept-Encoding", "identity")
                        .header("Cache-Control", "no-cache")
                        .build()

                    val call = sseClient.newCall(request)
                    handle.currentCall = call

                    call.execute().use { response ->
                        val body = response.body
                        Log.d("RobbaniSSE", "Connected HTTP ${response.code} to $streamUrl")
                        if (response.isSuccessful && body != null) {
                            handle.isConnected = true
                            val source = body.source()
                            var currentEvent = ""
                            while (!handle.isCancelled && !source.exhausted()) {
                                val line = source.readUtf8Line() ?: break
                                when {
                                    line.startsWith("event:") -> {
                                        currentEvent = line.removePrefix("event:").trim()
                                    }
                                    line.startsWith("data:") -> {
                                        val data = line.removePrefix("data:").trim()
                                        val update = parseSseEventPayload(currentEvent, data)
                                        if (update != null && (
                                                update.remoteCommand.isNotEmpty() ||
                                                    update.remoteMessage.isNotEmpty() ||
                                                    update.status != null ||
                                                    update.violationCount != null
                                                )
                                        ) {
                                            Log.d("RobbaniSSE", "Event $currentEvent -> cmd=${update.remoteCommand}")
                                            mainHandler.post {
                                                if (!handle.isCancelled) {
                                                    onUpdate(update)
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                } catch (e: Exception) {
                    Log.w("RobbaniSSE", "Stream error: ${e.message}")
                } finally {
                    handle.isConnected = false
                }

                if (!handle.isCancelled) {
                    try {
                        Thread.sleep(1500L)
                    } catch (_: InterruptedException) {
                        break
                    }
                }
            }
        }
        handle.workerThread = thread
        thread.start()
        return handle
    }

    fun fetchStudentRemoteState(studentId: String, onResult: (LiveStudentStatus?) -> Unit) {
        Thread {
            var remoteState: LiveStudentStatus? = null
            try {
                val cleanStudentId = sanitizeId(studentId)
                val targetUrl = "${normalizedBaseUrl()}/students/$cleanStudentId.json"
                val request = Request.Builder().url(targetUrl).get().build()
                httpClient.newCall(request).execute().use { response ->
                    if (response.isSuccessful) {
                        val body = response.body?.string()
                        if (!body.isNullOrBlank() && body != "null") {
                            val elem = JsonParser.parseString(body)
                            if (elem.isJsonObject) {
                                val obj = elem.asJsonObject
                                remoteState = LiveStudentStatus(
                                    studentId = obj.get("studentId")?.takeIf { !it.isJsonNull }?.asString ?: cleanStudentId,
                                    studentName = obj.get("studentName")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    className = obj.get("className")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    nis = obj.get("nis")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    examCode = obj.get("examCode")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    status = obj.get("status")?.takeIf { !it.isJsonNull }?.asString ?: "SEDANG UJIAN",
                                    violationCount = obj.get("violationCount")?.takeIf { !it.isJsonNull }?.asInt ?: 0,
                                    lastViolationReason = obj.get("lastViolationReason")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    remainingSeconds = obj.get("remainingSeconds")?.takeIf { !it.isJsonNull }?.asInt ?: 0,
                                    lastUpdated = obj.get("lastUpdated")?.takeIf { !it.isJsonNull }?.asLong ?: 0L,
                                    remoteCommand = obj.get("remoteCommand")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    remoteMessage = obj.get("remoteMessage")?.takeIf { !it.isJsonNull }?.asString ?: "",
                                    remoteCommandAt = obj.get("remoteCommandAt")?.takeIf { !it.isJsonNull }?.asLong ?: 0L
                                )
                            }
                        }
                    }
                }
            } catch (_: Exception) {
            }
            mainHandler.post { onResult(remoteState) }
        }.start()
    }

    fun clearRemoteCommand(studentId: String) {
        writeExecutor.execute {
            try {
                val cleanStudentId = sanitizeId(studentId)
                val targetUrl = "${normalizedBaseUrl()}/students/$cleanStudentId.json"
                val payload = """{"remoteCommand":"","remoteMessage":""}"""
                val body = payload.toRequestBody("application/json; charset=utf-8".toMediaType())
                val request = Request.Builder().url(targetUrl).patch(body).build()
                httpClient.newCall(request).execute().use { resp ->
                    Log.d("RobbaniSSE", "Cleared command HTTP ${resp.code}")
                }
            } catch (e: Exception) {
                Log.w("RobbaniSSE", "Clear command failed: ${e.message}")
            }
        }
    }
}
