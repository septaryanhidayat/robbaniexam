package com.ryan.robbaniexam

import com.ryan.robbaniexam.data.model.ExamSession
import com.ryan.robbaniexam.data.repository.ExamRepository
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.nio.charset.StandardCharsets
import java.util.concurrent.atomic.AtomicBoolean

class ExamRepositoryTest {

    private lateinit var originalDbUrl: String

    @Before
    fun setUp() {
        originalDbUrl = ExamRepository.firebaseDbUrl
    }

    @After
    fun tearDown() {
        ExamRepository.firebaseDbUrl = originalDbUrl
    }

    @Test
    fun firebaseUrl_matchesConfiguredSchoolDatabase() {
        assertEquals("https://robbaniexam-default-rtdb.firebaseio.com", ExamRepository.firebaseDbUrl)
    }

    @Test
    fun parseExamSessionFromQr_parsesValidJsonAndRejectsPlainUrlsAndInvalidText() {
        val qrJson = """
            {
              "examCode": "RBN2026",
              "title": "PAS Matematika",
              "subject": "Matematika",
              "moodleUrl": "https://elearning.robbani.sch.id/mod/quiz/view.php?id=12",
              "durationMinutes": 90,
              "maxViolations": 4,
              "adminPin": "654321"
            }
        """.trimIndent()

        val session = ExamRepository.parseExamSessionFromQr(qrJson)
        assertNotNull(session)
        assertEquals("RBN2026", session?.examCode)
        assertEquals(4, session?.maxViolations)
        assertEquals("654321", session?.adminPin)

        // Plain URLs must never become valid QR exam sessions
        assertNull(ExamRepository.parseExamSessionFromQr("https://elearning.robbani.sch.id/quiz/1"))
        assertNull(ExamRepository.parseExamSessionFromQr("http://google.com"))
        assertNull(ExamRepository.parseExamSessionFromQr("not-json-and-not-url"))
        assertNull(ExamRepository.parseExamSessionFromQr("""{"title":"Missing Code","moodleUrl":"https://elearning.robbani.sch.id"}"""))
        assertNull(ExamRepository.parseExamSessionFromQr(""))
    }

    @Test
    fun isDirectUrlInput_flagsUrlsAndDomainsButAllowsCodesAndTokens() {
        assertTrue(ExamRepository.isDirectUrlInput("https://elearning.robbani.sch.id"))
        assertTrue(ExamRepository.isDirectUrlInput("http://google.com"))
        assertTrue(ExamRepository.isDirectUrlInput("elearning.robbani.sch.id"))
        assertTrue(ExamRepository.isDirectUrlInput("chatgpt.com"))
        assertTrue(ExamRepository.isDirectUrlInput("site/path"))

        assertFalse(ExamRepository.isDirectUrlInput("RBN2026"))
        assertFalse(ExamRepository.isDirectUrlInput("ROBBANI_PAS-7A"))
        assertFalse(ExamRepository.isDirectUrlInput(""))
    }

    @Test
    fun isClassAllowedForSession_normalizesWhitespaceAndCasingStrictly() {
        val targets = listOf("7A", "X IPA 1")
        assertTrue(ExamRepository.isClassAllowedForSession("7A", targets))
        assertTrue(ExamRepository.isClassAllowedForSession(" 7 a ", targets))
        assertTrue(ExamRepository.isClassAllowedForSession("x  ipa 1", targets))

        assertFalse(ExamRepository.isClassAllowedForSession("7B", targets))
        assertFalse(ExamRepository.isClassAllowedForSession("XI IPA 1", targets))
        assertFalse(ExamRepository.isClassAllowedForSession("", targets))

        assertTrue(ExamRepository.isClassAllowedForSession("8C", listOf("Semua Kelas")))
        assertTrue(ExamRepository.isClassAllowedForSession("8C", emptyList()))
    }

    @Test
    fun tokenVerificationHelpers_enforceConfiguredTokenCorrectly() {
        val withToken = ExamSession(
            examCode = "RBN1001",
            title = "Fiqih",
            moodleUrl = "https://elearning.robbani.sch.id/fiqih",
            token = "TOKEN77"
        )
        assertTrue(ExamRepository.requiresTokenInput(withToken, "RBN1001"))
        assertFalse(ExamRepository.requiresTokenInput(withToken, "token77"))
        assertTrue(ExamRepository.verifyExamToken("TOKEN77", withToken))
        assertTrue(ExamRepository.verifyExamToken(" token77 ", withToken))
        assertFalse(ExamRepository.verifyExamToken("SALAH", withToken))
        assertFalse(ExamRepository.verifyExamToken("", withToken))

        val withoutToken = withToken.copy(token = "")
        assertFalse(ExamRepository.requiresTokenInput(withoutToken, "RBN1001"))
        assertTrue(ExamRepository.verifyExamToken("", withoutToken))
    }

    @Test
    fun resolveExamSessionBlocking_enforcesLiveServerRegistrationTokenAndClass() {
        val catalog = mapOf(
            "RBN1001" to """{"examCode":"RBN1001","title":"Matematika 7A","moodleUrl":"https://elearning.robbani.sch.id/mtk","token":"MTK2026","targetClasses":["7A"]}""",
            "RBN2002" to """{"examCode":"RBN2002","title":"IPA 8A","moodleUrl":"https://elearning.robbani.sch.id/ipa","token":"SHARED8","targetClasses":["8A"]}""",
            "RBN3003" to """{"examCode":"RBN3003","title":"IPS 7B","moodleUrl":"https://elearning.robbani.sch.id/ips","token":"SHARED8","targetClasses":["7B"]}""",
            "RBN9000" to """{"examCode":"RBN9000","title":"Ujian Nonaktif","moodleUrl":"https://elearning.robbani.sch.id/off","token":"OFFLINE","targetClasses":["7A"],"active":false}"""
        )
        val server = LocalExamServer(catalog)
        server.start()
        try {
            ExamRepository.firebaseDbUrl = "http://127.0.0.1:${server.port}"

            // Reject arbitrary URLs/domains even without hitting Firebase
            val directRes = ExamRepository.resolveExamSessionBlocking("https://google.com", "7A")
            assertEquals(ExamRepository.ExamResolveStatus.DIRECT_URL_NOT_ALLOWED, directRes.status)
            val domainRes = ExamRepository.resolveExamSessionBlocking("elearning.robbani.sch.id", "7A")
            assertEquals(ExamRepository.ExamResolveStatus.DIRECT_URL_NOT_ALLOWED, domainRes.status)

            // Reject empty / unregistered / inactive exams
            assertEquals(ExamRepository.ExamResolveStatus.NOT_FOUND, ExamRepository.resolveExamSessionBlocking("", "7A").status)
            assertEquals(ExamRepository.ExamResolveStatus.NOT_FOUND, ExamRepository.resolveExamSessionBlocking("NGASAL99", "7A").status)
            assertEquals(ExamRepository.ExamResolveStatus.NOT_FOUND, ExamRepository.resolveExamSessionBlocking("RBN9000", "7A").status)
            assertEquals(ExamRepository.ExamResolveStatus.NOT_FOUND, ExamRepository.resolveExamSessionBlocking("OFFLINE", "7A").status)

            // Resolve by registered examCode + valid class -> requires token confirmation
            val byCode = ExamRepository.resolveExamSessionBlocking("rbn1001", "7A")
            assertEquals(ExamRepository.ExamResolveStatus.FOUND_REMOTE, byCode.status)
            assertEquals("MTK2026", byCode.session?.token)
            assertTrue(ExamRepository.requiresTokenInput(byCode.session!!, "rbn1001"))

            // Resolve directly by registered token -> allowed without double-asking
            val byToken = ExamRepository.resolveExamSessionBlocking("mtk2026", "7A")
            assertEquals(ExamRepository.ExamResolveStatus.FOUND_REMOTE, byToken.status)
            assertEquals("RBN1001", byToken.session?.examCode)
            assertFalse(ExamRepository.requiresTokenInput(byToken.session!!, "mtk2026"))

            // Disambiguate shared token by student's class
            val sharedFor7B = ExamRepository.resolveExamSessionBlocking("SHARED8", "7B")
            assertEquals(ExamRepository.ExamResolveStatus.FOUND_REMOTE, sharedFor7B.status)
            assertEquals("RBN3003", sharedFor7B.session?.examCode)

            // Reject student whose class is not in targetClasses
            val wrongClass = ExamRepository.resolveExamSessionBlocking("RBN1001", "9C")
            assertEquals(ExamRepository.ExamResolveStatus.CLASS_NOT_ALLOWED, wrongClass.status)
        } finally {
            server.stop()
        }
    }

    @Test
    fun sanitizeId_stripsUnsafeFirebaseCharacters() {
        assertEquals("STU_123_abc", ExamRepository.sanitizeId("STU.123/abc"))
        assertEquals("STU_UNKNOWN", ExamRepository.sanitizeId(""))
    }

    @Test
    fun parseSseEventPayload_parsesPutAndPatchCommands() {
        val patchPayload = """{"path":"/","data":{"remoteCommand":"MESSAGE","remoteMessage":"Harap fokus"}}"""
        val patchResult = ExamRepository.parseSseEventPayload("patch", patchPayload)
        assertNotNull(patchResult)
        assertEquals("MESSAGE", patchResult?.remoteCommand)
        assertEquals("Harap fokus", patchResult?.remoteMessage)

        val putPayload = """{"path":"/","data":{"status":"SEDANG UJIAN","violationCount":0,"remoteCommand":"UNLOCK","remoteMessage":"","remoteCommandAt":1795749000000}}"""
        val putResult = ExamRepository.parseSseEventPayload("put", putPayload)
        assertNotNull(putResult)
        assertEquals("UNLOCK", putResult?.remoteCommand)
        assertEquals("SEDANG UJIAN", putResult?.status)
        assertEquals(0, putResult?.violationCount)
        assertEquals(1795749000000L, putResult?.remoteCommandAt)

        val statusOnly = ExamRepository.parseSseEventPayload("put", """{"path":"/status","data":"SEDANG UJIAN"}""")
        assertEquals("SEDANG UJIAN", statusOnly?.status)
    }

    @Test
    fun parseAnnouncementSsePayload_parsesObjectMessageAndClear() {
        val putObj = ExamRepository.parseAnnouncementSsePayload(
            "put",
            """{"path":"/","data":{"message":"Waktu tersisa 10 menit","updatedAt":1795749111000}}"""
        )
        assertNotNull(putObj)
        assertEquals("Waktu tersisa 10 menit", putObj?.message)
        assertEquals(1795749111000L, putObj?.updatedAt)

        val cleared = ExamRepository.parseAnnouncementSsePayload(
            "put",
            """{"path":"/","data":null}"""
        )
        assertNotNull(cleared)
        assertEquals("", cleared?.message)
        assertEquals(0L, cleared?.updatedAt)
    }

    @Test
    fun streamHandle_tracksConnectionAndStopsCleanly() {
        val handle = ExamRepository.StreamHandle()
        assertFalse(handle.isConnected)
        assertFalse(handle.isCancelled)
        handle.isConnected = true
        assertTrue(handle.isConnected)
        handle.stop()
        assertFalse(handle.isConnected)
        assertTrue(handle.isCancelled)
    }

    private class LocalExamServer(private val exams: Map<String, String>) {
        private var serverSocket: ServerSocket? = null
        private val running = AtomicBoolean(false)

        val port: Int
            get() = serverSocket?.localPort ?: 0

        fun start() {
            serverSocket = ServerSocket(0, 20, InetAddress.getByName("127.0.0.1"))
            running.set(true)
            Thread {
                while (running.get()) {
                    val socket = try {
                        serverSocket?.accept()
                    } catch (_: Exception) {
                        null
                    } ?: break
                    Thread {
                        try {
                            socket.use { s ->
                                val reader = BufferedReader(InputStreamReader(s.getInputStream(), StandardCharsets.UTF_8))
                                val reqLine = reader.readLine() ?: return@Thread
                                while (true) {
                                    val h = reader.readLine() ?: break
                                    if (h.isEmpty()) break
                                }
                                val path = reqLine.split(" ").getOrNull(1) ?: "/"
                                val json = when {
                                    path == "/exams.json" -> {
                                        val entries = exams.entries.joinToString(",") { (k, v) -> "\"$k\":$v" }
                                        "{$entries}"
                                    }
                                    path.startsWith("/exams/") && path.endsWith(".json") -> {
                                        val key = path.removePrefix("/exams/").removeSuffix(".json")
                                        exams[key] ?: "null"
                                    }
                                    else -> "null"
                                }
                                sendJson(s.getOutputStream(), json)
                            }
                        } catch (_: Exception) {
                        }
                    }.start()
                }
            }.start()
        }

        fun stop() {
            running.set(false)
            try {
                serverSocket?.close()
            } catch (_: Exception) {
            }
        }

        private fun sendJson(os: OutputStream, json: String) {
            val bytes = json.toByteArray(StandardCharsets.UTF_8)
            val hdr = ("HTTP/1.1 200 OK\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: ${bytes.size}\r\n" +
                "Connection: close\r\n\r\n").toByteArray(StandardCharsets.UTF_8)
            os.write(hdr)
            os.write(bytes)
            os.flush()
        }
    }
}
