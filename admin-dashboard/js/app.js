// Robbani Exam Admin & Multi-Teacher Dashboard v2.0
document.addEventListener("DOMContentLoaded", function () {

    const DEFAULT_FIREBASE_URL = "https://robbaniexam-default-rtdb.firebaseio.com";
    const LEGACY_TYPO_URL = "https://robbani-exam-live-default-rtdb.firebaseio.com";
    const DEFAULT_CLASSES = [
        { id: "7A", name: "7A", level: "SMP" },
        { id: "7B", name: "7B", level: "SMP" },
        { id: "7C", name: "7C", level: "SMP" },
        { id: "8A", name: "8A", level: "SMP" },
        { id: "8B", name: "8B", level: "SMP" },
        { id: "9A", name: "9A", level: "SMP" },
        { id: "X_IPA_1", name: "X IPA 1", level: "SMA" },
        { id: "XI_IPS_1", name: "XI IPS 1", level: "SMA" },
        { id: "XII_IPA_1", name: "XII IPA 1", level: "SMA" }
    ];

    let savedUrl = (localStorage.getItem("robbani_firebase_db_url") || "").trim();
    if (!savedUrl || savedUrl === LEGACY_TYPO_URL || savedUrl === LEGACY_TYPO_URL + "/") {
        savedUrl = DEFAULT_FIREBASE_URL;
        localStorage.setItem("robbani_firebase_db_url", savedUrl);
    }
    const firebaseDbUrl = savedUrl.replace(/\/+$/, "");

    const dbInput = document.getElementById("firebaseDbUrl");
    if (dbInput) dbInput.value = firebaseDbUrl;

    let examsMap = {};
    try {
        const localExams = JSON.parse(localStorage.getItem("robbani_exams") || "[]");
        localExams.forEach(e => { if (e && e.examCode) examsMap[e.examCode] = e; });
    } catch (_) {}

    let classesMap = {};
    let teachersMap = {};
    let studentsStatusMap = {};
    let studentEntryMetaMap = {};
    let activityLogsMap = {};
    let activityLogsLoaded = false;
    let alertedViolationsMap = {};
    let adminPasswordSetting = "robbani2026";
    let currentUser = null;
    try {
        currentUser = JSON.parse(localStorage.getItem("robbani_auth_session") || "null");
    } catch (_) { currentUser = null; }

    let alarmMuted = localStorage.getItem("robbani_alarm_muted") === "true";
    let currentQrExamCode = "";

    const ACTION_META = {
        LOGIN: { label: "Login Dashboard", cls: "status-active" },
        LOGIN_FAILED: { label: "Login Gagal", cls: "status-locked" },
        LOGOUT: { label: "Keluar Dashboard", cls: "status-finished" },
        CREATE_EXAM: { label: "Buat Ujian", cls: "status-info" },
        EDIT_EXAM: { label: "Edit Ujian", cls: "status-warning" },
        DELETE_EXAM: { label: "Hapus Ujian", cls: "status-locked" },
        UNLOCK_STUDENT: { label: "Buka Kunci", cls: "status-info" },
        UNLOCK_ALL: { label: "Buka Kunci Masal", cls: "status-info" },
        SEND_MESSAGE: { label: "Kirim Pesan", cls: "status-info" },
        MASS_MESSAGE: { label: "Pesan Masal", cls: "status-info" },
        FORCE_FINISH: { label: "Akhiri Paksa", cls: "status-warning" },
        FORCE_FINISH_ALL: { label: "Akhiri Masal", cls: "status-locked" },
        REMOVE_STUDENT: { label: "Hapus Peserta", cls: "status-finished" },
        CLEAR_FINISHED: { label: "Bersihkan Selesai", cls: "status-finished" },
        PUBLISH_BROADCAST: { label: "Siarkan Pengumuman", cls: "status-info" },
        CLEAR_BROADCAST: { label: "Hapus Pengumuman", cls: "status-finished" },
        ADD_CLASS: { label: "Tambah Kelas", cls: "status-active" },
        DELETE_CLASS: { label: "Hapus Kelas", cls: "status-locked" },
        ADD_TEACHER: { label: "Tambah Guru", cls: "status-active" },
        EDIT_TEACHER: { label: "Edit Guru", cls: "status-warning" },
        DELETE_TEACHER: { label: "Hapus Guru", cls: "status-locked" },
        UPDATE_SERVER_CONFIG: { label: "Ubah Konfigurasi Server", cls: "status-warning" },
        EXPORT_CSV: { label: "Ekspor Laporan", cls: "status-finished" },
        CLEAR_LOGS: { label: "Bersihkan Log", cls: "status-warning" },
        STUDENT_JOIN: { label: "Siswa Masuk Ujian", cls: "status-active" },
        STUDENT_VIOLATION: { label: "Pelanggaran Siswa", cls: "status-warning" },
        STUDENT_LOCKED: { label: "Layar Siswa Terkunci", cls: "status-locked" },
        STUDENT_FINISH: { label: "Siswa Selesai Ujian", cls: "status-finished" }
    };

    const ROLE_BADGE_META = {
        ADMIN: { label: "ADMIN", cls: "role-admin", icon: "fa-user-shield" },
        TEACHER: { label: "GURU", cls: "role-teacher", icon: "fa-chalkboard-user" },
        STUDENT: { label: "SISWA", cls: "role-student", icon: "fa-user-graduate" },
        SYSTEM: { label: "SISTEM", cls: "role-system", icon: "fa-shield-halved" }
    };

    function escapeHtml(str) {
        return String(str || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function sanitizeKey(str) {
        return String(str || "").trim().replace(/[^a-zA-Z0-9_-]/g, "_");
    }

    function formatDateId(ms) {
        if (!ms || ms <= 0) return "-";
        return new Date(ms).toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" });
    }

    function formatTimeId(ms) {
        if (!ms || ms <= 0) return "-";
        return new Date(ms).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    }

    function formatDurationClock(seconds) {
        if (seconds === null || seconds === undefined || Number.isNaN(seconds)) return "-";
        const sNum = Math.max(0, Math.floor(seconds));
        const h = Math.floor(sNum / 3600);
        const m = Math.floor((sNum % 3600) / 60);
        const s = sNum % 60;
        return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }

    function makeChronoLogKey(ts, suffix) {
        const padded = String(Math.max(0, Math.floor(ts))).padStart(13, "0");
        return `T_${padded}_${suffix}`;
    }

    function computeStudentTiming(s) {
        const fbKey = s._fbKey || s.studentId || "";
        const exam = examsMap[s.examCode];
        const meta = studentEntryMetaMap[fbKey];
        const sameExamMeta = meta && meta.examCode === s.examCode ? meta : null;
        const durationMin = parseInt(exam?.durationMinutes || sameExamMeta?.durationMinutes || 0) || 0;
        const totalDurationSec = durationMin > 0 ? durationMin * 60 : 0;
        const remSec = parseInt(s.remainingSeconds);
        const lastUpd = parseInt(s.lastUpdated) || 0;
        const st = String(s.status || "").toUpperCase();

        let elapsedFromTimer = null;
        if (totalDurationSec > 0 && Number.isFinite(remSec) && remSec >= 0 && remSec <= totalDurationSec) {
            elapsedFromTimer = totalDurationSec - remSec;
        }

        let startedAt = 0;
        if (sameExamMeta && parseInt(sameExamMeta.startedAt) > 0) {
            startedAt = parseInt(sameExamMeta.startedAt);
            if (elapsedFromTimer !== null && lastUpd > 0) {
                const calcStart = lastUpd - elapsedFromTimer * 1000;
                if (Math.abs(calcStart - startedAt) > 120000) {
                    startedAt = calcStart;
                }
            }
        } else if (elapsedFromTimer !== null && lastUpd > 0) {
            startedAt = lastUpd - elapsedFromTimer * 1000;
        } else if (lastUpd > 0) {
            startedAt = lastUpd;
        }

        let elapsedSeconds = null;
        if (elapsedFromTimer !== null) {
            elapsedSeconds = elapsedFromTimer;
            if (st !== "SELESAI" && lastUpd > 0) {
                const ageSec = Math.floor((Date.now() - lastUpd) / 1000);
                if (ageSec > 0 && ageSec <= 90) {
                    elapsedSeconds = Math.min(totalDurationSec || (elapsedFromTimer + 90), elapsedFromTimer + ageSec);
                }
            }
        } else if (startedAt > 0 && lastUpd >= startedAt) {
            elapsedSeconds = Math.floor((lastUpd - startedAt) / 1000);
        }

        const startedBucket = startedAt > 0 ? Math.floor(startedAt / 120000) * 120000 : 0;
        return {
            startedAt,
            startedBucket,
            elapsedSeconds,
            durationMinutes: durationMin,
            totalDurationSec,
            lastUpdated: lastUpd
        };
    }

    function logActivity({
        action,
        category = "SYSTEM",
        targetName = "",
        className = "",
        examCode = "",
        details = "",
        severity = "info",
        actorRole,
        actorName,
        actorUsername,
        timestamp,
        deterministicKey
    }) {
        if (!fbDb) return;
        const ts = parseInt(timestamp) || Date.now();
        const role = actorRole || currentUser?.role || "SYSTEM";
        const name = actorName || currentUser?.name || "Sistem";
        const username = actorUsername !== undefined ? actorUsername : (currentUser?.username || "");
        const key = deterministicKey || makeChronoLogKey(ts, Math.random().toString(36).slice(2, 7).toUpperCase());

        if (deterministicKey && activityLogsMap[deterministicKey]) return;

        const entry = {
            id: key,
            timestamp: ts,
            actorRole: role,
            actorName: String(name || "-"),
            actorUsername: String(username || ""),
            action: String(action || "ACTIVITY"),
            category: String(category || "SYSTEM"),
            className: String(className || ""),
            examCode: String(examCode || ""),
            targetName: String(targetName || ""),
            details: String(details || "-"),
            severity: String(severity || "info")
        };

        activityLogsMap[key] = entry;
        fbDb.ref(`activityLogs/${key}`).set(entry);
    }

    function showCenterSwal({ title, html = "", text = "", icon = "success", timer = 2200, showConfirmButton = true, confirmButtonText = "Tutup" }) {
        if (!window.Swal) return;
        return Swal.fire({
            title,
            html: html || undefined,
            text: text || undefined,
            icon,
            width: "36rem",
            position: "center",
            confirmButtonText,
            confirmButtonColor: "#2563eb",
            showConfirmButton,
            timer: timer || undefined,
            timerProgressBar: Boolean(timer),
            customClass: { popup: "robbani-swal-wide" }
        });
    }

    function updateMuteButtonUI() {
        const btn = document.getElementById("btnToggleMute");
        const label = document.getElementById("muteLabel");
        if (!btn || !label) return;
        if (alarmMuted) {
            label.innerText = "Alarm Bisu";
            btn.querySelector("i").className = "fas fa-bell-slash me-1 text-warning";
        } else {
            label.innerText = "Alarm Aktif";
            btn.querySelector("i").className = "fas fa-bell me-1";
        }
    }
    updateMuteButtonUI();

    window.toggleAlarmMute = function () {
        alarmMuted = !alarmMuted;
        localStorage.setItem("robbani_alarm_muted", String(alarmMuted));
        updateMuteButtonUI();
    };

    window.playAlarmSound = function (forcePlay = false) {
        if (alarmMuted && !forcePlay) return;
        try {
            const AudioContext = window.AudioContext || window.webkitAudioContext;
            if (!AudioContext) return;
            const ctx = new AudioContext();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sawtooth";
            const now = ctx.currentTime;
            for (let i = 0; i < 6; i++) {
                osc.frequency.setValueAtTime(820, now + i * 0.6);
                osc.frequency.exponentialRampToValueAtTime(1280, now + i * 0.6 + 0.3);
                osc.frequency.exponentialRampToValueAtTime(820, now + (i + 1) * 0.6);
            }
            gain.gain.setValueAtTime(0.28, now);
            gain.gain.setValueAtTime(0.28, now + 3.2);
            gain.gain.exponentialRampToValueAtTime(0.005, now + 3.6);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(now);
            osc.stop(now + 3.65);
        } catch (e) {
            console.warn("Audio Context error:", e);
        }
    };

    window.testAlarmSound = function () {
        playAlarmSound(true);
        showCenterSwal({
            title: "Tes Alarm Pengawas",
            text: "Suara sirine 3,6 detik dan sistem notifikasi kecurangan siap digunakan.",
            icon: "info",
            timer: 3500
        });
    };

    // Firebase Setup
    let fbDb = null;
    function setConnectionStatus(state, text) {
        const badge = document.getElementById("firebaseConnBadge");
        const label = document.getElementById("firebaseConnText");
        if (!badge || !label) return;
        badge.className = "conn-pill " + state;
        label.innerText = text;
    }

    try {
        if (window.firebase) {
            if (!firebase.apps.length) {
                firebase.initializeApp({ databaseURL: firebaseDbUrl });
            }
            fbDb = firebase.database();

            fbDb.ref(".info/connected").on("value", (snap) => {
                setConnectionStatus(snap.val() === true ? "conn-online" : "conn-connecting",
                    snap.val() === true ? "Server Live" : "Menghubungkan...");
            });

            fbDb.ref("settings/adminAuth").on("value", (snap) => {
                const val = snap.val();
                if (val && val.password) adminPasswordSetting = String(val.password);
            });

            fbDb.ref("classes").on("value", (snap) => {
                const remote = snap.val();
                if (!remote) {
                    // Seed default classes once
                    const seed = {};
                    DEFAULT_CLASSES.forEach(c => { seed[c.id] = { ...c, createdAt: Date.now() }; });
                    classesMap = seed;
                    fbDb.ref("classes").set(seed);
                } else {
                    classesMap = remote;
                }
                refreshClassFilterOptions();
                renderClassesManager();
                renderTeacherClassesCheckboxes();
            });

            fbDb.ref("teachers").on("value", (snap) => {
                teachersMap = snap.val() || {};
                // Live sync updated class permissions for logged-in teacher
                if (currentUser && currentUser.role === "TEACHER") {
                    const updated = teachersMap[currentUser.id];
                    if (!updated || updated.active === false) {
                        logoutDashboard();
                        return;
                    }
                    currentUser.assignedClasses = Array.isArray(updated.assignedClasses) ? updated.assignedClasses : [];
                    currentUser.name = updated.name;
                    localStorage.setItem("robbani_auth_session", JSON.stringify(currentUser));
                    applyRoleUI();
                }
                renderTeachersTable();
                updateAllUI();
            });

            fbDb.ref("students").on("value", (snapshot) => {
                const raw = snapshot.val() || {};
                const normalized = {};
                Object.entries(raw).forEach(([fbKey, val]) => {
                    if (val && typeof val === "object") {
                        normalized[fbKey] = { ...val, _fbKey: fbKey, studentId: val.studentId || fbKey };
                    }
                });
                studentsStatusMap = normalized;
                syncStudentTelemetryAndLogs();
                checkViolationsAndTriggerAlerts();
                refreshClassFilterOptions();
                updateAllUI();
            });

            fbDb.ref("studentEntryMeta").on("value", (snapshot) => {
                studentEntryMetaMap = snapshot.val() || {};
                updateAllUI();
            });

            fbDb.ref("activityLogs").limitToLast(600).on("value", (snapshot) => {
                const raw = snapshot.val() || {};
                const nextMap = {};
                Object.entries(raw).forEach(([k, v]) => {
                    if (v && typeof v === "object") {
                        nextMap[k] = { ...v, id: v.id || k };
                    }
                });
                activityLogsMap = nextMap;
                activityLogsLoaded = true;
                syncStudentTelemetryAndLogs();
                renderActivityLogs();
            });

            fbDb.ref("exams").on("value", (snapshot) => {
                const remoteExams = snapshot.val();
                if (remoteExams && typeof remoteExams === "object") {
                    examsMap = remoteExams;
                    saveExamsLocal();
                    syncStudentTelemetryAndLogs();
                    refreshClassFilterOptions();
                    updateAllUI();
                }
            });

            fbDb.ref("settings/announcement").on("value", (snapshot) => {
                const val = snapshot.val();
                const input = document.getElementById("inputBroadcastMessage");
                if (input && val && typeof val.message === "string") {
                    input.value = val.message;
                }
            });
        } else {
            setConnectionStatus("conn-offline", "SDK Offline");
        }
    } catch (err) {
        console.warn("Firebase Error:", err);
        setConnectionStatus("conn-offline", "Gagal Terhubung");
    }

    // --- Role & Class Access Control ---
    function getAllClassesList() {
        return Object.values(classesMap).sort((a, b) => String(a.name).localeCompare(String(b.name)));
    }

    function getAllowedClasses() {
        if (!currentUser) return [];
        if (currentUser.role === "ADMIN") {
            return getAllClassesList().map(c => c.name);
        }
        return Array.isArray(currentUser.assignedClasses) ? currentUser.assignedClasses : [];
    }

    function isClassAllowed(className) {
        if (!currentUser) return false;
        if (currentUser.role === "ADMIN") return true;
        const target = String(className || "").trim().toLowerCase();
        return getAllowedClasses().some(c => String(c).trim().toLowerCase() === target);
    }

    function isExamAllowed(exam) {
        if (!currentUser) return false;
        if (currentUser.role === "ADMIN") return true;
        if (exam.teacherUsername && exam.teacherUsername === currentUser.username) return true;
        const targets = Array.isArray(exam.targetClasses) ? exam.targetClasses : [];
        return targets.some(c => isClassAllowed(c));
    }

    function applyRoleUI() {
        const gate = document.getElementById("loginGate");
        const shell = document.getElementById("dashboardShell");
        if (!currentUser) {
            gate.classList.remove("d-none");
            shell.classList.add("d-none");
            return;
        }
        gate.classList.add("d-none");
        shell.classList.remove("d-none");

        const isAdmin = currentUser.role === "ADMIN";
        document.getElementById("navTabAccess").classList.toggle("d-none", !isAdmin);
        document.getElementById("btnServerConfig").classList.toggle("d-none", !isAdmin);
        document.getElementById("broadcastSection").classList.toggle("d-none", !isAdmin);
        document.getElementById("btnClearActivityLogs")?.classList.toggle("d-none", !isAdmin);

        const logScopeSub = document.getElementById("logScopeSubtitle");
        if (logScopeSub) {
            logScopeSub.innerText = isAdmin
                ? "Jejak audit penuh: aktivitas Login, Admin, Guru, dan seluruh Siswa secara real-time"
                : "Jejak audit terisolasi: aktivitas Anda dan peserta ujian di kelas akses Anda";
        }

        const sub = document.getElementById("topbarUserSubtitle");
        const banner = document.getElementById("allowedClassesBanner");
        if (isAdmin) {
            sub.innerText = "Login sebagai: Super Admin • Akses Penuh Semua Kelas";
            banner.innerText = `Total Kelas Terdaftar: ${getAllClassesList().length}`;
        } else {
            const clsList = getAllowedClasses();
            sub.innerText = `Guru: ${currentUser.name} (${currentUser.username})`;
            banner.innerText = `Akses Kelas Anda: ${clsList.length > 0 ? clsList.join(", ") : "Belum ada kelas ditugaskan"}`;
        }

        if (!isAdmin) {
            const acc = document.getElementById("panelAccessControl");
            if (acc && !acc.classList.contains("d-none")) switchTab("monitoring");
        }
        syncStudentTelemetryAndLogs();
        refreshClassFilterOptions();
        updateAllUI();
    }

    window.switchTab = function (tab) {
        const mon = document.getElementById("panelMonitoring");
        const logs = document.getElementById("panelActivityLogs");
        const acc = document.getElementById("panelAccessControl");
        const btnMon = document.getElementById("navTabMonitoring");
        const btnLogs = document.getElementById("navTabLogs");
        const btnAcc = document.getElementById("navTabAccess");

        const targetTab = (tab === "access" && currentUser?.role !== "ADMIN") ? "monitoring" : tab;
        activeTabName = targetTab;

        mon?.classList.toggle("d-none", targetTab !== "monitoring");
        logs?.classList.toggle("d-none", targetTab !== "logs");
        acc?.classList.toggle("d-none", targetTab !== "access");

        btnMon?.classList.toggle("active", targetTab === "monitoring");
        btnLogs?.classList.toggle("active", targetTab === "logs");
        btnAcc?.classList.toggle("active", targetTab === "access");

        if (targetTab === "logs") renderActivityLogs();
    };

    document.getElementById("formLogin")?.addEventListener("submit", function (e) {
        e.preventDefault();
        const u = document.getElementById("loginUsername").value.trim();
        const p = document.getElementById("loginPassword").value;

        if (u.toLowerCase() === "admin" && p === adminPasswordSetting) {
            currentUser = { id: "ADMIN", role: "ADMIN", username: "admin", name: "Super Admin" };
            localStorage.setItem("robbani_auth_session", JSON.stringify(currentUser));
            logActivity({
                action: "LOGIN",
                category: "AUTH",
                targetName: "Dashboard Admin",
                details: "Super Admin masuk ke Portal Pengawas & Admin",
                severity: "success"
            });
            applyRoleUI();
            return;
        }

        const matchedTeacher = Object.entries(teachersMap).find(([, t]) =>
            t && t.active !== false &&
            String(t.username || "").toLowerCase() === u.toLowerCase() &&
            String(t.password || "") === p
        );

        if (matchedTeacher) {
            const [tid, t] = matchedTeacher;
            currentUser = {
                id: tid,
                role: "TEACHER",
                username: t.username,
                name: t.name,
                assignedClasses: Array.isArray(t.assignedClasses) ? t.assignedClasses : []
            };
            localStorage.setItem("robbani_auth_session", JSON.stringify(currentUser));
            logActivity({
                action: "LOGIN",
                category: "AUTH",
                className: currentUser.assignedClasses.join(", "),
                targetName: "Dashboard Guru",
                details: `Guru ${t.name} (@${t.username}) masuk • Akses kelas: ${currentUser.assignedClasses.join(", ") || "-"}`,
                severity: "success"
            });
            applyRoleUI();
        } else {
            logActivity({
                action: "LOGIN_FAILED",
                category: "AUTH",
                actorRole: "SYSTEM",
                actorName: "Keamanan Login",
                actorUsername: u || "-",
                targetName: u || "-",
                details: `Percobaan login gagal untuk username "${u || "-"}"`,
                severity: "danger"
            });
            showCenterSwal({
                title: "Login Gagal",
                text: "Username atau password salah, atau akun guru belum aktif.",
                icon: "error",
                timer: 2600
            });
        }
    });

    window.logoutDashboard = function () {
        if (currentUser) {
            logActivity({
                action: "LOGOUT",
                category: "AUTH",
                targetName: "Dashboard",
                details: `${currentUser.name} (${currentUser.role === "ADMIN" ? "Admin" : currentUser.username}) keluar dari dashboard`,
                severity: "info"
            });
        }
        currentUser = null;
        localStorage.removeItem("robbani_auth_session");
        document.getElementById("formLogin")?.reset();
        applyRoleUI();
    };

    // --- Class & Teacher Management (Admin Only) ---
    document.getElementById("formAddClass")?.addEventListener("submit", function (e) {
        e.preventDefault();
        if (currentUser?.role !== "ADMIN" || !fbDb) return;
        const name = document.getElementById("newClassName").value.trim();
        const level = document.getElementById("newClassLevel").value;
        if (!name) return;

        const cid = sanitizeKey(name.toUpperCase());
        const obj = { id: cid, name, level, createdAt: Date.now() };
        classesMap[cid] = obj;
        fbDb.ref(`classes/${cid}`).set(obj);
        logActivity({
            action: "ADD_CLASS",
            category: "SYSTEM",
            className: name,
            targetName: name,
            details: `Menambahkan kelas ${name} (${level}) ke daftar kelas sekolah`,
            severity: "success"
        });
        document.getElementById("newClassName").value = "";
        showCenterSwal({ title: "Kelas Ditambahkan", text: `Kelas ${name} (${level}) siap digunakan.`, icon: "success", timer: 1800 });
    });

    window.deleteClassItem = function (cid, className) {
        if (currentUser?.role !== "ADMIN" || !fbDb) return;
        Swal.fire({
            title: `Hapus Kelas ${className}?`,
            text: "Kelas akan dihapus dari daftar master.",
            icon: "warning",
            width: "32rem",
            showCancelButton: true,
            confirmButtonColor: "#dc2626",
            confirmButtonText: "Hapus",
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                delete classesMap[cid];
                fbDb.ref(`classes/${cid}`).remove();
                logActivity({
                    action: "DELETE_CLASS",
                    category: "SYSTEM",
                    className,
                    targetName: className,
                    details: `Menghapus kelas ${className} dari daftar master`,
                    severity: "danger"
                });
            }
        });
    };

    function renderClassesManager() {
        const container = document.getElementById("classesListContainer");
        if (!container) return;
        const list = getAllClassesList();
        if (list.length === 0) {
            container.innerHTML = `<span class="text-muted small">Belum ada kelas terdaftar.</span>`;
            return;
        }
        container.innerHTML = list.map(c => `
            <div class="class-badge-item">
                <span>${escapeHtml(c.name)}</span>
                <span class="badge bg-primary-subtle text-primary">${escapeHtml(c.level || "SMP")}</span>
                <button type="button" class="btn btn-sm p-0 text-danger border-0" onclick="deleteClassItem('${escapeHtml(c.id)}', '${escapeHtml(c.name)}')" title="Hapus kelas">
                    <i class="fas fa-xmark"></i>
                </button>
            </div>
        `).join("");
    }

    function renderTeacherClassesCheckboxes(selected = []) {
        const container = document.getElementById("teacherClassesCheckboxes");
        if (!container) return;
        const list = getAllClassesList();
        container.innerHTML = list.map(c => `
            <label class="class-chip">
                <input type="checkbox" value="${escapeHtml(c.name)}" ${selected.includes(c.name) ? "checked" : ""}>
                <span>${escapeHtml(c.name)}</span>
            </label>
        `).join("");
    }

    window.prepareTeacherModal = function () {
        document.getElementById("editingTeacherId").value = "";
        document.getElementById("teacherModalTitle").innerHTML = '<i class="fas fa-user-plus me-2"></i>Tambah Guru &amp; Hak Akses';
        document.getElementById("formTeacher").reset();
        renderTeacherClassesCheckboxes([]);
        new bootstrap.Modal(document.getElementById("modalTeacher")).show();
    };

    window.editTeacher = function (tid) {
        const t = teachersMap[tid];
        if (!t) return;
        document.getElementById("editingTeacherId").value = tid;
        document.getElementById("teacherModalTitle").innerHTML = `<i class="fas fa-pen me-2"></i>Edit Guru: ${escapeHtml(t.name)}`;
        document.getElementById("teacherFullName").value = t.name || "";
        document.getElementById("teacherUsername").value = t.username || "";
        document.getElementById("teacherPassword").value = t.password || "";
        renderTeacherClassesCheckboxes(Array.isArray(t.assignedClasses) ? t.assignedClasses : []);
        new bootstrap.Modal(document.getElementById("modalTeacher")).show();
    };

    document.getElementById("formTeacher")?.addEventListener("submit", function (e) {
        e.preventDefault();
        if (currentUser?.role !== "ADMIN" || !fbDb) return;
        const existingId = document.getElementById("editingTeacherId").value.trim();
        const name = document.getElementById("teacherFullName").value.trim();
        const username = document.getElementById("teacherUsername").value.trim();
        const password = document.getElementById("teacherPassword").value.trim();
        const assignedClasses = Array.from(document.querySelectorAll("#teacherClassesCheckboxes input:checked")).map(cb => cb.value);

        if (username.toLowerCase() === "admin") {
            showCenterSwal({ title: "Username Tidak Valid", text: "Username 'admin' khusus untuk Super Admin.", icon: "error", timer: 2400 });
            return;
        }

        const tid = existingId || ("TCH-" + Date.now());
        const obj = { id: tid, name, username, password, assignedClasses, active: true, createdAt: Date.now() };
        teachersMap[tid] = obj;
        fbDb.ref(`teachers/${tid}`).set(obj);
        logActivity({
            action: existingId ? "EDIT_TEACHER" : "ADD_TEACHER",
            category: "SYSTEM",
            className: assignedClasses.join(", "),
            targetName: name,
            details: `${existingId ? "Memperbarui" : "Menambahkan"} akun guru ${name} (@${username}) • Kelas: ${assignedClasses.join(", ") || "-"}`,
            severity: existingId ? "warning" : "success"
        });

        const modal = bootstrap.Modal.getInstance(document.getElementById("modalTeacher"));
        if (modal) modal.hide();
        showCenterSwal({
            title: "Data Guru Disimpan",
            html: `<strong>${escapeHtml(name)}</strong> memiliki akses ke kelas: <b>${escapeHtml(assignedClasses.join(", ") || "Belum dipilih")}</b>`,
            icon: "success",
            timer: 2500
        });
    });

    window.deleteTeacher = function (tid, name) {
        if (currentUser?.role !== "ADMIN" || !fbDb) return;
        Swal.fire({
            title: `Hapus Akun ${name}?`,
            icon: "warning",
            width: "32rem",
            showCancelButton: true,
            confirmButtonColor: "#dc2626",
            confirmButtonText: "Hapus",
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                const deletedTeacher = teachersMap[tid];
                delete teachersMap[tid];
                fbDb.ref(`teachers/${tid}`).remove();
                logActivity({
                    action: "DELETE_TEACHER",
                    category: "SYSTEM",
                    className: Array.isArray(deletedTeacher?.assignedClasses) ? deletedTeacher.assignedClasses.join(", ") : "",
                    targetName: name,
                    details: `Menghapus akun guru ${name}${deletedTeacher?.username ? ` (@${deletedTeacher.username})` : ""}`,
                    severity: "danger"
                });
            }
        });
    };

    function renderTeachersTable() {
        const tbody = document.getElementById("teachersTableBody");
        if (!tbody) return;
        const list = Object.entries(teachersMap);
        if (list.length === 0) {
            tbody.innerHTML = `<tr><td colspan="4" class="text-center py-4 text-muted">Belum ada akun guru. Klik "Tambah Guru" untuk membuat akses per kelas.</td></tr>`;
            return;
        }
        tbody.innerHTML = list.map(([tid, t]) => {
            const cls = Array.isArray(t.assignedClasses) ? t.assignedClasses : [];
            return `
                <tr>
                    <td class="fw-bold">${escapeHtml(t.name)}</td>
                    <td><span class="font-mono small">${escapeHtml(t.username)}</span></td>
                    <td>${cls.length ? cls.map(c => `<span class="badge bg-primary-subtle text-primary me-1">${escapeHtml(c)}</span>`).join("") : '<span class="text-muted small">Tidak ada kelas</span>'}</td>
                    <td class="text-end text-nowrap">
                        <button class="btn btn-sm btn-outline-secondary rounded-pill me-1" onclick="editTeacher('${escapeHtml(tid)}')"><i class="fas fa-pen"></i></button>
                        <button class="btn btn-sm btn-outline-danger rounded-pill" onclick="deleteTeacher('${escapeHtml(tid)}', '${escapeHtml(t.name)}')"><i class="fas fa-trash"></i></button>
                    </td>
                </tr>`;
        }).join("");
    }

    // --- Filtered Exams & Students ---
    function getExamsArray() {
        return Object.values(examsMap)
            .filter(isExamAllowed)
            .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    }

    function getVisibleStudents() {
        return Object.values(studentsStatusMap)
            .filter(s => isClassAllowed(s.className))
            .sort((a, b) => (b.lastUpdated || 0) - (a.lastUpdated || 0));
    }

    function saveExamsLocal() {
        localStorage.setItem("robbani_exams", JSON.stringify(Object.values(examsMap)));
    }

    function syncStudentTelemetryAndLogs() {
        if (!currentUser || !fbDb || !activityLogsLoaded) return;

        getVisibleStudents().forEach(s => {
            const fbKey = s._fbKey || s.studentId;
            if (!fbKey) return;
            const name = s.studentName || s.name || "Siswa";
            const cls = s.className || "";
            const code = s.examCode || "";
            const st = String(s.status || "SEDANG UJIAN").toUpperCase();
            const vCount = parseInt(s.violationCount) || 0;
            const timing = computeStudentTiming(s);

            if (timing.startedAt > 0) {
                const prevMeta = studentEntryMetaMap[fbKey];
                const metaChanged = !prevMeta ||
                    prevMeta.examCode !== code ||
                    (timing.durationMinutes > 0 && prevMeta.durationMinutes !== timing.durationMinutes) ||
                    Math.abs((parseInt(prevMeta.startedAt) || 0) - timing.startedAt) > 120000;

                if (metaChanged) {
                    const metaObj = {
                        startedAt: timing.startedAt,
                        examCode: code,
                        durationMinutes: timing.durationMinutes || prevMeta?.durationMinutes || 0,
                        lastUpdated: timing.lastUpdated || Date.now()
                    };
                    studentEntryMetaMap[fbKey] = metaObj;
                    fbDb.ref(`studentEntryMeta/${fbKey}`).set(metaObj);
                }

                const joinKey = makeChronoLogKey(timing.startedBucket, `JOIN_${sanitizeKey(fbKey)}_${sanitizeKey(code || "NONE")}`);
                if (!activityLogsMap[joinKey]) {
                    logActivity({
                        action: "STUDENT_JOIN",
                        category: "STUDENT",
                        actorRole: "STUDENT",
                        actorName: name,
                        actorUsername: s.nis || fbKey,
                        className: cls,
                        examCode: code,
                        targetName: code || "Sesi Ujian",
                        details: `Masuk aplikasi ujian${code ? ` (Kode: ${code})` : ""}${s.nis ? ` • NIS: ${s.nis}` : ""}`,
                        severity: "info",
                        timestamp: timing.startedAt,
                        deterministicKey: joinKey
                    });
                }
            }

            const vLogs = Array.isArray(s.violationLogs) ? s.violationLogs : [];
            vLogs.forEach(v => {
                const vTs = parseInt(v?.timestamp) || 0;
                if (vTs <= 0) return;
                const vioKey = makeChronoLogKey(vTs, `VIO_${sanitizeKey(fbKey)}`);
                if (!activityLogsMap[vioKey]) {
                    logActivity({
                        action: "STUDENT_VIOLATION",
                        category: "STUDENT",
                        actorRole: "STUDENT",
                        actorName: name,
                        actorUsername: s.nis || fbKey,
                        className: cls,
                        examCode: code,
                        targetName: v.violationType || "Pelanggaran",
                        details: `${v.violationType || "Pelanggaran"}: ${v.details || "-"}`,
                        severity: "warning",
                        timestamp: vTs,
                        deterministicKey: vioKey
                    });
                }
            });

            if (st === "TERKUNCI" && timing.startedBucket > 0) {
                const lockKey = makeChronoLogKey(timing.startedBucket + vCount, `LOCK_${sanitizeKey(fbKey)}_${sanitizeKey(code || "NONE")}_${vCount}`);
                if (!activityLogsMap[lockKey]) {
                    logActivity({
                        action: "STUDENT_LOCKED",
                        category: "STUDENT",
                        actorRole: "STUDENT",
                        actorName: name,
                        actorUsername: s.nis || fbKey,
                        className: cls,
                        examCode: code,
                        targetName: name,
                        details: `Layar siswa terkunci (${vCount}x pelanggaran) • ${s.lastViolationReason || "Batas pelanggaran terlampaui"}`,
                        severity: "danger",
                        timestamp: timing.lastUpdated || Date.now(),
                        deterministicKey: lockKey
                    });
                }
            }

            if (st === "SELESAI" && timing.startedBucket > 0) {
                const finKey = makeChronoLogKey(timing.startedBucket + 900, `FIN_${sanitizeKey(fbKey)}_${sanitizeKey(code || "NONE")}`);
                if (!activityLogsMap[finKey]) {
                    const durText = timing.elapsedSeconds !== null ? ` • Durasi di aplikasi: ${formatDurationClock(timing.elapsedSeconds)}` : "";
                    logActivity({
                        action: "STUDENT_FINISH",
                        category: "STUDENT",
                        actorRole: "STUDENT",
                        actorName: name,
                        actorUsername: s.nis || fbKey,
                        className: cls,
                        examCode: code,
                        targetName: name,
                        details: `${s.lastViolationReason || "Selesai ujian"}${durText}`,
                        severity: "success",
                        timestamp: timing.lastUpdated || Date.now(),
                        deterministicKey: finKey
                    });
                }
            }
        });
    }

    function getVisibleActivityLogs() {
        const list = Object.values(activityLogsMap);
        if (!currentUser) return [];
        const scoped = currentUser.role === "ADMIN"
            ? list
            : list.filter(log => {
                if (log.actorRole === "STUDENT") return isClassAllowed(log.className);
                if (log.actorRole === "TEACHER" && log.actorUsername === currentUser.username) return true;
                return false;
            });
        return scoped.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }

    function getFilteredActivityLogs() {
        const roleFilter = document.getElementById("filterLogRole")?.value || "ALL";
        const catFilter = document.getElementById("filterLogCategory")?.value || "ALL";
        const query = (document.getElementById("searchActivityLog")?.value || "").trim().toLowerCase();

        return getVisibleActivityLogs().filter(log => {
            if (roleFilter !== "ALL" && log.actorRole !== roleFilter) return false;
            if (catFilter !== "ALL" && log.category !== catFilter) return false;
            if (query) {
                const meta = ACTION_META[log.action]?.label || log.action || "";
                const hay = `${log.actorName || ""} ${log.actorUsername || ""} ${log.className || ""} ${log.examCode || ""} ${log.targetName || ""} ${meta} ${log.details || ""}`.toLowerCase();
                if (!hay.includes(query)) return false;
            }
            return true;
        });
    }

    function renderActivityLogs() {
        const visible = getVisibleActivityLogs();
        const badge = document.getElementById("badgeLogCount");
        if (badge) badge.innerText = visible.length;

        const statTotal = document.getElementById("statLogsTotal");
        const statAdmin = document.getElementById("statLogsAdmin");
        const statTeacher = document.getElementById("statLogsTeacher");
        const statStudent = document.getElementById("statLogsStudent");
        if (statTotal) statTotal.innerText = visible.length;
        if (statAdmin) statAdmin.innerText = visible.filter(l => l.actorRole === "ADMIN").length;
        if (statTeacher) statTeacher.innerText = visible.filter(l => l.actorRole === "TEACHER").length;
        if (statStudent) statStudent.innerText = visible.filter(l => l.actorRole === "STUDENT").length;

        const tbody = document.getElementById("activityLogsTableBody");
        if (!tbody) return;

        const filtered = getFilteredActivityLogs();
        if (filtered.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="5" class="text-center py-5 text-muted">
                        <i class="fas fa-clock-rotate-left fa-2x mb-2 opacity-50 d-block"></i>
                        Belum ada catatan aktivitas yang sesuai dengan filter saat ini.
                    </td>
                </tr>`;
            return;
        }

        tbody.innerHTML = filtered.slice(0, 300).map(log => {
            const roleMeta = ROLE_BADGE_META[log.actorRole] || ROLE_BADGE_META.SYSTEM;
            const actionMeta = ACTION_META[log.action] || { label: log.action || "Aktivitas", cls: "status-info" };
            const dateStr = formatDateId(log.timestamp);
            const timeStr = formatTimeId(log.timestamp);
            const subActor = log.actorUsername ? `@${log.actorUsername}` : (log.actorRole || "");

            return `
                <tr>
                    <td class="text-nowrap">
                        <div class="fw-bold text-dark small">${escapeHtml(dateStr)}</div>
                        <div class="font-mono text-primary fw-semibold" style="font-size:0.75rem;">${escapeHtml(timeStr)}</div>
                    </td>
                    <td>
                        <div class="d-flex align-items-center gap-2">
                            <span class="role-pill ${roleMeta.cls}">
                                <i class="fas ${roleMeta.icon}"></i> ${roleMeta.label}
                            </span>
                            <div>
                                <div class="fw-bold text-dark small">${escapeHtml(log.actorName || "-")}</div>
                                <div class="text-muted" style="font-size:0.72rem;">${escapeHtml(subActor)}</div>
                            </div>
                        </div>
                    </td>
                    <td><span class="status-pill ${actionMeta.cls}">${escapeHtml(actionMeta.label)}</span></td>
                    <td>
                        ${log.className ? `<span class="badge bg-light text-dark border fw-semibold me-1">${escapeHtml(log.className)}</span>` : ""}
                        ${log.examCode ? `<span class="font-mono small fw-bold text-primary">${escapeHtml(log.examCode)}</span>` : (!log.className ? `<span class="text-muted small">-</span>` : "")}
                    </td>
                    <td>
                        <div class="small text-dark">${escapeHtml(log.details || "-")}</div>
                        ${log.targetName && log.targetName !== log.actorName ? `<div class="text-muted" style="font-size:0.72rem;">Target: ${escapeHtml(log.targetName)}</div>` : ""}
                    </td>
                </tr>`;
        }).join("");
    }

    window.exportActivityLogsToCsv = function () {
        const rowsData = getFilteredActivityLogs();
        if (rowsData.length === 0) {
            showCenterSwal({ title: "Belum Ada Log", text: "Belum ada log aktivitas yang dapat diekspor.", icon: "info", timer: 2200 });
            return;
        }
        const headers = ["Tanggal", "Waktu", "Peran", "Nama Aktor", "Username / NIS", "Aktivitas", "Kelas", "Kode Ujian", "Target", "Detail"];
        const rows = rowsData.map(log => [
            formatDateId(log.timestamp),
            formatTimeId(log.timestamp),
            ROLE_BADGE_META[log.actorRole]?.label || log.actorRole || "",
            log.actorName || "",
            log.actorUsername || "",
            ACTION_META[log.action]?.label || log.action || "",
            log.className || "",
            log.examCode || "",
            log.targetName || "",
            log.details || ""
        ].map(val => `"${String(val).replace(/"/g, '""')}"`).join(","));

        const csv = "\uFEFF" + [headers.join(","), ...rows].join("\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `Log_Activity_RobbaniExam_${Date.now()}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        logActivity({
            action: "EXPORT_CSV",
            category: "SYSTEM",
            targetName: "Log Activity CSV",
            details: `Mengekspor ${rowsData.length} baris Log Activity ke CSV`,
            severity: "info"
        });
    };

    window.clearActivityLogs = function () {
        if (currentUser?.role !== "ADMIN" || !fbDb || !window.Swal) return;
        Swal.fire({
            title: "Bersihkan Seluruh Log Activity?",
            text: "Semua riwayat log aktivitas lama akan dihapus dari server dan pencatatan baru akan dimulai ulang.",
            icon: "warning",
            width: "36rem",
            position: "center",
            showCancelButton: true,
            confirmButtonColor: "#dc2626",
            confirmButtonText: "Ya, Bersihkan Log",
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                activityLogsMap = {};
                fbDb.ref("activityLogs").remove().then(() => {
                    logActivity({
                        action: "CLEAR_LOGS",
                        category: "SYSTEM",
                        targetName: "Log Activity",
                        details: "Super Admin membersihkan riwayat Log Activity lama",
                        severity: "warning"
                    });
                    renderActivityLogs();
                    showCenterSwal({ title: "Log Dibersihkan", text: "Riwayat log lama telah dihapus.", icon: "success", timer: 2000 });
                });
            }
        });
    };

    function checkViolationsAndTriggerAlerts() {
        if (!currentUser) return;
        getVisibleStudents().forEach(s => {
            const vCount = parseInt(s.violationCount) || 0;
            const fbKey = s._fbKey || s.studentId;
            if (!fbKey) return;
            const exam = examsMap[s.examCode];
            const maxAllowed = (exam && exam.maxViolations) ? parseInt(exam.maxViolations) : 3;

            if ((vCount >= maxAllowed || s.status === "TERKUNCI") && !alertedViolationsMap[fbKey]) {
                alertedViolationsMap[fbKey] = true;
                playAlarmSound(false);

                if (window.Swal) {
                    Swal.fire({
                        title: "PERINGATAN KECURANGAN SISWA!",
                        html: `<div class="text-start p-2">
                                <p class="mb-1"><strong>Nama:</strong> ${escapeHtml(s.studentName || s.name || "Siswa")}</p>
                                <p class="mb-1"><strong>Kelas:</strong> ${escapeHtml(s.className || "-")}</p>
                                <p class="mb-1"><strong>Kode Ujian:</strong> ${escapeHtml(s.examCode || "-")}</p>
                                <p class="mb-1 text-danger fw-bold"><strong>Pelanggaran:</strong> ${vCount} / ${maxAllowed}</p>
                                <p class="mb-0 text-muted"><strong>Catatan:</strong> ${escapeHtml(s.lastViolationReason || "Melebihi batas pelanggaran")}</p>
                               </div>
                               <div class="alert alert-danger mt-3 mb-0 small">
                                 <i class="fas fa-lock me-1"></i> Layar HP siswa TERKUNCI dan alarm berbunyi!
                               </div>`,
                        icon: "warning",
                        width: "38rem",
                        position: "center",
                        confirmButtonText: '<i class="fas fa-unlock me-1"></i> Buka Kunci Jarak Jauh',
                        showCancelButton: true,
                        cancelButtonText: "Tutup",
                        confirmButtonColor: "#2563eb",
                        cancelButtonColor: "#64748b",
                        customClass: { popup: "robbani-swal-wide" }
                    }).then((result) => {
                        if (result.isConfirmed) {
                            resetViolation(fbKey);
                        }
                    });
                }
            }
        });
    }

    function refreshClassFilterOptions() {
        const select = document.getElementById("filterClass");
        if (!select) return;
        const currentVal = select.value;
        const allowed = new Set(getAllowedClasses());
        if (currentUser?.role === "ADMIN") {
            Object.values(studentsStatusMap).forEach(s => { if (s.className) allowed.add(s.className); });
        }
        const sorted = Array.from(allowed).sort();
        select.innerHTML = `<option value="ALL">Semua Kelas Akses</option>` +
            sorted.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
        if ([...select.options].some(o => o.value === currentVal)) {
            select.value = currentVal;
        }
    }

    function updateStatCards() {
        const exams = getExamsArray();
        const studentList = getVisibleStudents();

        const activeStudents = studentList.filter(s =>
            s.status === "SEDANG UJIAN" || (s.status && s.status.startsWith("PERINGATAN"))
        ).length;
        const totalViolations = studentList.reduce((sum, s) => sum + (parseInt(s.violationCount) || 0), 0);
        const lockedStudents = studentList.filter(s => s.status === "TERKUNCI").length;

        document.getElementById("statActiveExams").innerText = exams.length;
        document.getElementById("statActiveStudents").innerText = activeStudents;
        document.getElementById("statTotalViolations").innerText = totalViolations;
        document.getElementById("statLockedStudents").innerText = lockedStudents;
    }

    function renderExamsList() {
        const container = document.getElementById("examsContainer");
        if (!container) return;
        const exams = getExamsArray();

        if (exams.length === 0) {
            container.innerHTML = `
                <div class="col-12">
                    <div class="panel-card text-center p-5">
                        <i class="fas fa-folder-plus fa-3x text-primary opacity-50 mb-3"></i>
                        <h5 class="fw-bold mb-1">Belum Ada Ujian pada Kelas Akses Anda</h5>
                        <p class="text-muted small mb-3">Klik <strong>Buat Ujian</strong> untuk mendaftarkan link ujian dan menghasilkan QR Code siswa.</p>
                        <button class="btn btn-primary btn-sm rounded-pill px-4" data-bs-toggle="modal" data-bs-target="#modalCreateExam" onclick="prepareCreateExamModal()">
                            <i class="fas fa-plus me-1"></i> Buat Ujian Pertama
                        </button>
                    </div>
                </div>`;
            return;
        }

        container.innerHTML = exams.map(exam => {
            const classesLabel = Array.isArray(exam.targetClasses) ? exam.targetClasses.join(", ") : "Semua Kelas";
            const tokenHtml = exam.token
                ? `<span class="badge bg-warning-subtle text-dark border border-warning-subtle font-mono" style="cursor:pointer;" onclick="copyExamToken('${escapeHtml(exam.token)}')" title="Klik untuk salin token">${escapeHtml(exam.token)} <i class="fas fa-copy ms-1 small"></i></span>`
                : `<span class="text-muted">Tanpa Token</span>`;
            return `
                <div class="col-md-6 col-xl-4">
                    <div class="exam-card">
                        <div class="d-flex justify-content-between align-items-center mb-2">
                            <span class="badge bg-primary-subtle text-primary rounded-pill px-3 py-1 fw-semibold">${escapeHtml(exam.subject || "Ujian")}</span>
                            <span class="code-pill" onclick="copyExamCode('${escapeHtml(exam.examCode)}')" title="Klik untuk salin kode">
                                ${escapeHtml(exam.examCode)} <i class="fas fa-copy ms-1 small"></i>
                            </span>
                        </div>
                        <h6 class="fw-800 text-dark mb-2">${escapeHtml(exam.title)}</h6>
                        <div class="small text-muted mb-1"><i class="fas fa-chalkboard-user me-2 text-primary"></i>${escapeHtml(exam.teacherName || "-")}</div>
                        <div class="small text-muted mb-1"><i class="fas fa-users me-2 text-primary"></i>Kelas: ${escapeHtml(classesLabel)}</div>
                        <div class="small text-muted mb-1"><i class="fas fa-ticket me-2 text-primary"></i>Token: ${tokenHtml}</div>
                        <div class="small text-muted mb-2"><i class="fas fa-stopwatch me-2 text-primary"></i>${exam.durationMinutes || 90} menit • Maks ${exam.maxViolations || 3}x • PIN: <span class="font-mono fw-bold">${escapeHtml(exam.adminPin || "123456")}</span></div>
                        <div class="small bg-light p-2 rounded-3 text-break mb-3 border">
                            <i class="fas fa-link me-1 text-primary"></i>
                            <a href="${escapeHtml(exam.moodleUrl)}" target="_blank" rel="noopener" class="text-decoration-none">${escapeHtml(exam.moodleUrl)}</a>
                        </div>
                        <div class="mt-auto d-flex gap-2">
                            <button class="btn btn-primary btn-sm rounded-pill flex-fill fw-semibold" onclick="showQrModal('${escapeHtml(exam.examCode)}')">
                                <i class="fas fa-qrcode me-1"></i> QR &amp; Kartu
                            </button>
                            <button class="btn btn-outline-secondary btn-sm rounded-pill px-3" onclick="editExam('${escapeHtml(exam.examCode)}')" title="Edit Ujian">
                                <i class="fas fa-pen"></i>
                            </button>
                            <button class="btn btn-outline-danger btn-sm rounded-pill px-3" onclick="deleteExam('${escapeHtml(exam.examCode)}')" title="Hapus Ujian">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </div>
                </div>`;
        }).join("");
    }

    function formatTime(seconds) {
        const sNum = parseInt(seconds) || 0;
        if (sNum <= 0) return "-";
        const h = Math.floor(sNum / 3600);
        const m = Math.floor((sNum % 3600) / 60);
        const s = sNum % 60;
        if (h > 0) return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
        return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
    }

    function getInitials(name) {
        const parts = String(name || "S").trim().split(/\s+/);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return (parts[0] || "S").slice(0, 2).toUpperCase();
    }

    function renderStudentsTable() {
        const tbody = document.getElementById("studentsTableBody");
        if (!tbody) return;

        const classFilter = document.getElementById("filterClass")?.value || "ALL";
        const statusFilter = document.getElementById("filterStatus")?.value || "ALL";
        const searchQuery = (document.getElementById("searchStudent")?.value || "").trim().toLowerCase();

        const filtered = getVisibleStudents().filter(s => {
            if (classFilter !== "ALL" && s.className !== classFilter) return false;
            const st = String(s.status || "").toUpperCase();
            if (statusFilter === "ACTIVE" && st !== "SEDANG UJIAN") return false;
            if (statusFilter === "WARNING" && !st.startsWith("PERINGATAN")) return false;
            if (statusFilter === "LOCKED" && st !== "TERKUNCI") return false;
            if (statusFilter === "FINISHED" && st !== "SELESAI") return false;
            if (searchQuery) {
                const hay = `${s.studentName || ""} ${s.nis || ""} ${s.examCode || ""} ${s.className || ""}`.toLowerCase();
                if (!hay.includes(searchQuery)) return false;
            }
            return true;
        });

        if (filtered.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="9" class="text-center py-5 text-muted">
                        <i class="fas fa-user-clock fa-2x mb-2 opacity-50 d-block"></i>
                        Belum ada peserta ujian pada kelas akses Anda.
                    </td>
                </tr>`;
            return;
        }

        tbody.innerHTML = filtered.map(s => {
            const fbKey = s._fbKey || s.studentId || "";
            const name = s.studentName || s.name || "Siswa";
            const vCount = parseInt(s.violationCount) || 0;
            const exam = examsMap[s.examCode];
            const maxAllowed = (exam && exam.maxViolations) ? parseInt(exam.maxViolations) : 3;
            const st = String(s.status || "SEDANG UJIAN");
            const timing = computeStudentTiming(s);

            let pillClass = "status-active";
            if (st === "SELESAI") pillClass = "status-finished";
            else if (st === "TERKUNCI" || vCount >= maxAllowed) pillClass = "status-locked";
            else if (vCount > 0 || st.startsWith("PERINGATAN")) pillClass = "status-warning";

            const entryDateStr = formatDateId(timing.startedAt);
            const entryTimeStr = formatTimeId(timing.startedAt);
            const durasiStr = formatDurationClock(timing.elapsedSeconds);
            const lastTime = s.lastUpdated ? formatTimeId(s.lastUpdated) : "";

            return `
                <tr>
                    <td>
                        <div class="d-flex align-items-center gap-2">
                            <div class="avatar-circle">${escapeHtml(getInitials(name))}</div>
                            <div>
                                <div class="fw-bold text-dark">${escapeHtml(name)}</div>
                                <div class="text-muted" style="font-size:0.75rem;">${s.nis ? "NIS: " + escapeHtml(s.nis) : escapeHtml(fbKey)}</div>
                            </div>
                        </div>
                    </td>
                    <td><span class="badge bg-light text-dark border fw-semibold">${escapeHtml(s.className || "-")}</span></td>
                    <td><span class="font-mono small fw-bold text-primary">${escapeHtml(s.examCode || "-")}</span></td>
                    <td class="text-nowrap">
                        <div class="small fw-semibold text-dark"><i class="fas fa-calendar-day text-primary me-1"></i>${escapeHtml(entryDateStr)}</div>
                        <div class="text-muted font-mono" style="font-size:0.72rem;">Masuk: ${escapeHtml(entryTimeStr)}</div>
                        <div class="mt-1">
                            <span class="entry-duration-pill" title="Durasi siswa di aplikasi ujian">
                                <i class="fas fa-stopwatch"></i> ${escapeHtml(durasiStr)}
                            </span>
                        </div>
                    </td>
                    <td><span class="status-pill ${pillClass}">${escapeHtml(st)}</span></td>
                    <td class="text-center">
                        <span class="fw-800 ${vCount > 0 ? "text-danger" : "text-success"}">${vCount} / ${maxAllowed}</span>
                    </td>
                    <td>
                        <div class="small text-dark">${escapeHtml(s.lastViolationReason || "-")}</div>
                        <div class="text-muted" style="font-size:0.72rem;">${lastTime ? "Update " + lastTime : ""}</div>
                    </td>
                    <td class="font-mono fw-bold text-primary">${formatTime(s.remainingSeconds)}</td>
                    <td class="text-end text-nowrap">
                        <button class="btn btn-sm ${(st === "TERKUNCI" || vCount >= maxAllowed) ? "btn-danger fw-semibold" : "btn-outline-primary"} rounded-pill me-1" onclick="resetViolation('${escapeHtml(fbKey)}')" title="Buka Kunci Jarak Jauh">
                            <i class="fas fa-unlock"></i>${(st === "TERKUNCI" || vCount >= maxAllowed) ? " Buka" : ""}
                        </button>
                        <button class="btn btn-sm btn-outline-info rounded-pill me-1" onclick="sendMessageToStudent('${escapeHtml(fbKey)}', '${escapeHtml(name)}')" title="Kirim Pesan ke HP Siswa">
                            <i class="fas fa-comment-dots"></i>
                        </button>
                        <button class="btn btn-sm btn-outline-secondary rounded-pill me-1" onclick="showStudentLogs('${escapeHtml(fbKey)}')" title="Riwayat Pelanggaran">
                            <i class="fas fa-list-ul"></i>
                        </button>
                        <button class="btn btn-sm btn-outline-warning rounded-pill me-1" onclick="forceFinishStudent('${escapeHtml(fbKey)}', '${escapeHtml(name)}')" title="Akhiri Ujian Paksa">
                            <i class="fas fa-stop"></i>
                        </button>
                        <button class="btn btn-sm btn-outline-danger rounded-pill" onclick="removeStudentSession('${escapeHtml(fbKey)}')" title="Hapus Baris">
                            <i class="fas fa-trash"></i>
                        </button>
                    </td>
                </tr>`;
        }).join("");
    }

    function updateAllUI() {
        updateStatCards();
        renderExamsList();
        renderStudentsTable();
        renderActivityLogs();
    }

    function renderExamTargetClassesCheckboxes(selected = []) {
        const container = document.getElementById("examClasses");
        if (!container) return;
        const allowed = getAllowedClasses();
        if (allowed.length === 0) {
            container.innerHTML = `<span class="text-danger small">Belum ada kelas yang ditugaskan untuk akun Anda. Hubungi Admin.</span>`;
            return;
        }
        container.innerHTML = allowed.map((cls, idx) => {
            const isChecked = selected.length > 0 ? selected.includes(cls) : idx === 0;
            return `<label class="class-chip"><input type="checkbox" value="${escapeHtml(cls)}" ${isChecked ? "checked" : ""}><span>${escapeHtml(cls)}</span></label>`;
        }).join("");
    }

    window.prepareCreateExamModal = function () {
        document.getElementById("editingExamCode").value = "";
        document.getElementById("examModalTitle").innerHTML = '<i class="fas fa-plus-circle me-2"></i>Buat Sesi Ujian';
        document.getElementById("formCreateExam").reset();
        document.getElementById("examDuration").value = 90;
        document.getElementById("examMaxViolations").value = 3;
        document.getElementById("examPin").value = "123456";
        if (currentUser && currentUser.role === "TEACHER") {
            document.getElementById("examTeacher").value = currentUser.name;
        }
        renderExamTargetClassesCheckboxes([]);
    };

    window.editExam = function (examCode) {
        const exam = examsMap[examCode];
        if (!exam || !isExamAllowed(exam)) return;
        document.getElementById("editingExamCode").value = exam.examCode;
        document.getElementById("examModalTitle").innerHTML = '<i class="fas fa-pen me-2"></i>Edit Ujian: ' + escapeHtml(exam.examCode);
        document.getElementById("examTitle").value = exam.title || "";
        document.getElementById("examSubject").value = exam.subject || "";
        document.getElementById("examTeacher").value = exam.teacherName || "";
        document.getElementById("examToken").value = exam.token || "";
        document.getElementById("examMoodleUrl").value = exam.moodleUrl || "";
        document.getElementById("examDuration").value = exam.durationMinutes || 90;
        document.getElementById("examMaxViolations").value = exam.maxViolations || 3;
        document.getElementById("examPin").value = exam.adminPin || "123456";
        renderExamTargetClassesCheckboxes(Array.isArray(exam.targetClasses) ? exam.targetClasses : []);
        new bootstrap.Modal(document.getElementById("modalCreateExam")).show();
    };

    document.getElementById("formCreateExam")?.addEventListener("submit", function (e) {
        e.preventDefault();
        const existingCode = document.getElementById("editingExamCode").value.trim();
        const examCode = existingCode || ("RBN" + Math.floor(1000 + Math.random() * 9000));
        const selectedClasses = Array.from(document.querySelectorAll("#examClasses input:checked")).map(cb => cb.value);

        if (selectedClasses.length === 0) {
            showCenterSwal({ title: "Pilih Target Kelas", text: "Centang minimal 1 kelas untuk ujian ini.", icon: "warning", timer: 2200 });
            return;
        }

        const examObj = {
            id: existingCode ? (examsMap[existingCode]?.id || "EXAM-" + Date.now()) : "EXAM-" + Date.now(),
            examCode: examCode,
            title: document.getElementById("examTitle").value.trim(),
            subject: document.getElementById("examSubject").value.trim(),
            teacherName: document.getElementById("examTeacher").value.trim(),
            teacherUsername: existingCode ? (examsMap[existingCode]?.teacherUsername || currentUser?.username || "") : (currentUser?.username || ""),
            targetClasses: selectedClasses,
            moodleUrl: document.getElementById("examMoodleUrl").value.trim(),
            token: document.getElementById("examToken").value.trim(),
            durationMinutes: parseInt(document.getElementById("examDuration").value) || 90,
            maxViolations: parseInt(document.getElementById("examMaxViolations").value) || 3,
            adminPin: document.getElementById("examPin").value.trim() || "123456",
            active: true,
            createdAt: existingCode ? (examsMap[existingCode]?.createdAt || Date.now()) : Date.now()
        };

        examsMap[examCode] = examObj;
        saveExamsLocal();
        if (fbDb) fbDb.ref(`exams/${examCode}`).set(examObj);
        logActivity({
            action: existingCode ? "EDIT_EXAM" : "CREATE_EXAM",
            category: "EXAM",
            className: selectedClasses.join(", "),
            examCode,
            targetName: examObj.title,
            details: `${existingCode ? "Mengubah" : "Membuat"} sesi ujian "${examObj.title}" (${examObj.subject || "-"}) • Kelas: ${selectedClasses.join(", ")}${examObj.token ? " • Pakai Token" : ""}`,
            severity: "info"
        });

        const modal = bootstrap.Modal.getInstance(document.getElementById("modalCreateExam"));
        if (modal) modal.hide();
        updateAllUI();
        showQrModal(examCode);
    });

    window.showQrModal = function (examCode) {
        const exam = examsMap[examCode];
        if (!exam) return;
        currentQrExamCode = exam.examCode;

        document.getElementById("qrModalTitle").innerText = exam.title;
        document.getElementById("qrExamCodeDisplay").innerText = exam.examCode;
        document.getElementById("qrExamPinDisplay").innerText = exam.adminPin;
        const tokenStatusEl = document.getElementById("qrExamTokenStatusDisplay");
        if (tokenStatusEl) {
            tokenStatusEl.innerText = exam.token ? "Wajib diisi siswa saat masuk" : "Tanpa Token";
        }
        document.getElementById("qrExamMaxViolationsDisplay").innerText = (exam.maxViolations || 3) + "x";
        document.getElementById("qrMoodleUrlDisplay").innerText = exam.moodleUrl;

        const qrContainer = document.getElementById("qrCodeCanvas");
        qrContainer.innerHTML = "";
        const payload = JSON.stringify({
            examCode: exam.examCode,
            title: exam.title,
            subject: exam.subject || "",
            teacherName: exam.teacherName || "",
            moodleUrl: exam.moodleUrl,
            durationMinutes: exam.durationMinutes || 90,
            maxViolations: exam.maxViolations || 3,
            adminPin: exam.adminPin || "123456"
        });
        if (window.QRCode) new QRCode(qrContainer, { text: payload, width: 210, height: 210 });
        new bootstrap.Modal(document.getElementById("modalQrDisplay")).show();
    };

    window.copyExamCode = function (code) {
        navigator.clipboard?.writeText(code);
        showCenterSwal({
            title: "Kode Ujian Disalin",
            html: `<div class="fs-5 fw-bold text-primary font-mono">${escapeHtml(code)}</div><p class="text-muted small mb-0 mt-1">Bagikan kode ini kepada siswa untuk masuk ujian.</p>`,
            icon: "success",
            timer: 1800
        });
    };

    window.copyExamToken = function (token) {
        navigator.clipboard?.writeText(token);
        showCenterSwal({
            title: "Token Ujian Disalin",
            html: `<div class="fs-5 fw-bold text-warning-emphasis font-mono">${escapeHtml(token)}</div><p class="text-muted small mb-0 mt-1">Bagikan token ini saat ujian siap dimulai.</p>`,
            icon: "success",
            timer: 1800
        });
    };

    window.copyCurrentQrCode = function () {
        if (currentQrExamCode) copyExamCode(currentQrExamCode);
    };

    window.deleteExam = function (examCode) {
        const exam = examsMap[examCode];
        if (!exam || !isExamAllowed(exam)) return;
        Swal.fire({
            title: `Hapus Ujian ${examCode}?`,
            text: "Ujian akan dihapus dari daftar dan server.",
            icon: "warning",
            width: "34rem",
            position: "center",
            showCancelButton: true,
            confirmButtonColor: "#dc2626",
            confirmButtonText: "Ya, Hapus",
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                delete examsMap[examCode];
                saveExamsLocal();
                if (fbDb) fbDb.ref(`exams/${examCode}`).remove();
                logActivity({
                    action: "DELETE_EXAM",
                    category: "EXAM",
                    className: Array.isArray(exam.targetClasses) ? exam.targetClasses.join(", ") : "",
                    examCode,
                    targetName: exam.title || examCode,
                    details: `Menghapus sesi ujian "${exam.title || examCode}" (${examCode})`,
                    severity: "danger"
                });
                updateAllUI();
            }
        });
    };

    // Remote Student Actions
    window.resetViolation = function (fbKey) {
        if (!fbDb || !fbKey) return;
        const targetStudent = studentsStatusMap[fbKey];
        delete alertedViolationsMap[fbKey];
        const now = Date.now();
        fbDb.ref(`students/${fbKey}`).update({
            status: "SEDANG UJIAN",
            violationCount: 0,
            lastViolationReason: "Buka Kunci Jarak Jauh Pengawas",
            remoteCommand: "UNLOCK",
            remoteMessage: "",
            remoteCommandAt: now
        });
        logActivity({
            action: "UNLOCK_STUDENT",
            category: "SUPERVISION",
            className: targetStudent?.className || "",
            examCode: targetStudent?.examCode || "",
            targetName: targetStudent?.studentName || targetStudent?.name || fbKey,
            details: `Membuka kunci layar ${targetStudent?.studentName || fbKey} (${targetStudent?.className || "-"}) secara jarak jauh`,
            severity: "info"
        });
        showCenterSwal({
            title: "Perintah Buka Kunci Terkirim",
            text: "Layar ujian di HP siswa akan langsung terbuka secara real-time.",
            icon: "success",
            timer: 2000
        });
    };

    window.sendMessageToStudent = function (fbKey, studentName) {
        if (!fbDb || !fbKey || !window.Swal) return;
        const targetStudent = studentsStatusMap[fbKey];
        Swal.fire({
            title: `Kirim Notifikasi ke ${studentName}`,
            html: `<p class="text-muted small mb-2">Pesan ini akan langsung muncul di tengah layar HP siswa beserta bunyi peringatan.</p>`,
            input: "textarea",
            inputPlaceholder: "Contoh: Harap fokus ke layar ujian!",
            width: "38rem",
            position: "center",
            showCancelButton: true,
            confirmButtonText: '<i class="fas fa-paper-plane me-1"></i> Kirim Sekarang',
            cancelButtonText: "Batal",
            confirmButtonColor: "#2563eb",
            customClass: { popup: "robbani-swal-wide" }
        }).then(result => {
            if (result.isConfirmed && result.value && result.value.trim()) {
                const msgText = result.value.trim();
                fbDb.ref(`students/${fbKey}`).update({
                    remoteCommand: "MESSAGE",
                    remoteMessage: msgText,
                    remoteCommandAt: Date.now()
                });
                logActivity({
                    action: "SEND_MESSAGE",
                    category: "SUPERVISION",
                    className: targetStudent?.className || "",
                    examCode: targetStudent?.examCode || "",
                    targetName: studentName,
                    details: `Mengirim pesan ke ${studentName}: "${msgText.slice(0, 100)}"`,
                    severity: "info"
                });
                showCenterSwal({
                    title: `Notifikasi Terkirim ke ${studentName}`,
                    html: `<div class="p-3 bg-light rounded-3 border text-dark fw-semibold">${escapeHtml(msgText)}</div>`,
                    icon: "success",
                    timer: 2200
                });
            }
        });
    };

    function getFilteredActiveTargets({ onlyLocked = false } = {}) {
        const classFilter = document.getElementById("filterClass")?.value || "ALL";
        const statusFilter = document.getElementById("filterStatus")?.value || "ALL";
        const searchQuery = (document.getElementById("searchStudent")?.value || "").trim().toLowerCase();

        return {
            classFilter,
            targets: getVisibleStudents().filter(s => {
                const st = String(s.status || "").toUpperCase();
                if (st === "SELESAI") return false;
                if (onlyLocked) {
                    const exam = examsMap[s.examCode];
                    const maxAllowed = (exam && exam.maxViolations) ? parseInt(exam.maxViolations) : 3;
                    const vCount = parseInt(s.violationCount) || 0;
                    if (st !== "TERKUNCI" && vCount < maxAllowed) return false;
                }
                if (classFilter !== "ALL" && s.className !== classFilter) return false;
                if (statusFilter === "ACTIVE" && st !== "SEDANG UJIAN") return false;
                if (statusFilter === "WARNING" && !st.startsWith("PERINGATAN")) return false;
                if (statusFilter === "LOCKED" && st !== "TERKUNCI") return false;
                if (statusFilter === "FINISHED") return false;
                if (searchQuery) {
                    const hay = `${s.studentName || ""} ${s.nis || ""} ${s.examCode || ""} ${s.className || ""}`.toLowerCase();
                    if (!hay.includes(searchQuery)) return false;
                }
                return Boolean(s._fbKey);
            })
        };
    }

    window.sendMassMessageToStudents = function () {
        if (!fbDb || !window.Swal) return;
        const { classFilter, targets } = getFilteredActiveTargets();

        if (targets.length === 0) {
            showCenterSwal({
                title: "Tidak Ada Siswa Aktif",
                text: "Belum ada siswa yang sedang mengerjakan ujian pada filter/kelas saat ini.",
                icon: "info",
                timer: 2400
            });
            return;
        }

        const scopeLabel = classFilter === "ALL" ? "Semua Kelas Akses" : `Kelas ${classFilter}`;
        Swal.fire({
            title: "Kirim Pesan Info Masal",
            html: `<p class="text-muted small mb-2">Pesan akan langsung muncul di layar ujian <strong>${targets.length} siswa aktif</strong> (${escapeHtml(scopeLabel)}) beserta bunyi peringatan.</p>`,
            input: "textarea",
            inputPlaceholder: "Contoh: Waktu ujian tersisa 15 menit, periksa kembali jawaban Anda!",
            width: "38rem",
            position: "center",
            showCancelButton: true,
            confirmButtonText: `<i class="fas fa-bullhorn me-1"></i> Kirim ke ${targets.length} Siswa`,
            cancelButtonText: "Batal",
            confirmButtonColor: "#0284c7",
            customClass: { popup: "robbani-swal-wide" }
        }).then(result => {
            if (result.isConfirmed && result.value && result.value.trim()) {
                const msgText = result.value.trim();
                const now = Date.now();
                const updates = {};
                targets.forEach(s => {
                    updates[`${s._fbKey}/remoteCommand`] = "MESSAGE";
                    updates[`${s._fbKey}/remoteMessage`] = msgText;
                    updates[`${s._fbKey}/remoteCommandAt`] = now;
                });
                fbDb.ref("students").update(updates).then(() => {
                    logActivity({
                        action: "MASS_MESSAGE",
                        category: "SUPERVISION",
                        className: classFilter === "ALL" ? "Semua Kelas" : classFilter,
                        targetName: `${targets.length} Siswa`,
                        details: `Mengirim pesan masal ke ${targets.length} siswa (${scopeLabel}): "${msgText.slice(0, 100)}"`,
                        severity: "info"
                    });
                    showCenterSwal({
                        title: `Pesan Masal Terkirim (${targets.length} Siswa)`,
                        html: `<div class="p-3 bg-light rounded-3 border text-dark fw-semibold">${escapeHtml(msgText)}</div>`,
                        icon: "success",
                        timer: 2500
                    });
                }).catch(err => {
                    showCenterSwal({
                        title: "Gagal Mengirim Pesan Masal",
                        text: err?.message || "Periksa koneksi server Anda.",
                        icon: "error",
                        timer: 2800
                    });
                });
            }
        });
    };

    window.unlockAllStudents = function () {
        if (!fbDb || !window.Swal) return;
        const { classFilter, targets } = getFilteredActiveTargets({ onlyLocked: true });

        if (targets.length === 0) {
            showCenterSwal({
                title: "Tidak Ada Layar Terkunci",
                text: "Saat ini tidak ada siswa berstatus terkunci pada filter/kelas yang dipilih.",
                icon: "info",
                timer: 2400
            });
            return;
        }

        const scopeLabel = classFilter === "ALL" ? "Semua Kelas Akses" : `Kelas ${classFilter}`;
        Swal.fire({
            title: `Buka Kunci ${targets.length} Siswa?`,
            html: `<p class="text-muted small mb-0">Semua siswa terkunci pada <strong>${escapeHtml(scopeLabel)}</strong> akan dibuka kembali layarnya secara real-time dan pelanggarannya direset ke 0.</p>`,
            icon: "question",
            width: "36rem",
            position: "center",
            showCancelButton: true,
            confirmButtonColor: "#2563eb",
            confirmButtonText: `<i class="fas fa-unlock me-1"></i> Buka Kunci (${targets.length} Siswa)`,
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                const now = Date.now();
                const updates = {};
                targets.forEach(s => {
                    delete alertedViolationsMap[s._fbKey];
                    updates[`${s._fbKey}/status`] = "SEDANG UJIAN";
                    updates[`${s._fbKey}/violationCount`] = 0;
                    updates[`${s._fbKey}/lastViolationReason`] = "Buka Kunci Masal Pengawas";
                    updates[`${s._fbKey}/remoteCommand`] = "UNLOCK";
                    updates[`${s._fbKey}/remoteMessage`] = "";
                    updates[`${s._fbKey}/remoteCommandAt`] = now;
                });
                fbDb.ref("students").update(updates).then(() => {
                    logActivity({
                        action: "UNLOCK_ALL",
                        category: "SUPERVISION",
                        className: classFilter === "ALL" ? "Semua Kelas" : classFilter,
                        targetName: `${targets.length} Siswa`,
                        details: `Membuka kunci masal untuk ${targets.length} siswa terkunci (${scopeLabel})`,
                        severity: "info"
                    });
                    showCenterSwal({
                        title: `Buka Kunci Masal Terkirim (${targets.length} Siswa)`,
                        text: "Layar ujian di HP siswa yang terkunci akan langsung terbuka.",
                        icon: "success",
                        timer: 2400
                    });
                }).catch(err => {
                    showCenterSwal({
                        title: "Gagal Membuka Kunci Masal",
                        text: err?.message || "Periksa koneksi server Anda.",
                        icon: "error",
                        timer: 2800
                    });
                });
            }
        });
    };

    window.forceFinishAllStudents = function () {
        if (!fbDb || !window.Swal) return;
        const { classFilter, targets } = getFilteredActiveTargets();

        if (targets.length === 0) {
            showCenterSwal({
                title: "Tidak Ada Siswa Aktif",
                text: "Belum ada siswa yang sedang ujian atau terkunci pada filter/kelas saat ini.",
                icon: "info",
                timer: 2400
            });
            return;
        }

        const classesSummary = Array.from(new Set(targets.map(s => s.className || "-"))).sort().join(", ");
        const scopeLabel = classFilter === "ALL" ? "Semua Kelas Akses" : `Kelas ${classFilter}`;
        Swal.fire({
            title: `Akhiri Ujian Masal (${targets.length} Siswa)?`,
            html: `<div class="text-start small">
                    <p class="mb-2">Perintah ini akan langsung <strong>mengakhiri sesi ujian &amp; melepas pin layar HP</strong> untuk <strong>${targets.length} siswa</strong> (${escapeHtml(scopeLabel)}).</p>
                    <p class="mb-2"><strong>Kelas terdampak:</strong> ${escapeHtml(classesSummary)}</p>
                    <div class="alert alert-warning mb-0 py-2">
                        <i class="fas fa-triangle-exclamation me-1"></i> Pastikan siswa sudah menyelesaikan &amp; mengirim jawaban di halaman soal sebelum mengakhiri ujian.
                    </div>
                   </div>`,
            icon: "warning",
            width: "38rem",
            position: "center",
            showCancelButton: true,
            confirmButtonColor: "#dc2626",
            confirmButtonText: `<i class="fas fa-power-off me-1"></i> Ya, Akhiri &amp; Lepas Pin (${targets.length})`,
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                const now = Date.now();
                const actorLabel = currentUser?.role === "ADMIN" ? "Admin" : (currentUser?.name || "Pengawas");
                const updates = {};
                targets.forEach(s => {
                    delete alertedViolationsMap[s._fbKey];
                    updates[`${s._fbKey}/status`] = "SELESAI";
                    updates[`${s._fbKey}/remoteCommand`] = "FORCE_FINISH";
                    updates[`${s._fbKey}/remoteCommandAt`] = now;
                    updates[`${s._fbKey}/lastViolationReason`] = `Diakhiri masal oleh ${actorLabel}`;
                });
                fbDb.ref("students").update(updates).then(() => {
                    logActivity({
                        action: "FORCE_FINISH_ALL",
                        category: "SUPERVISION",
                        className: classesSummary,
                        targetName: `${targets.length} Siswa`,
                        details: `Mengakhiri ujian masal & melepas pin untuk ${targets.length} siswa (${scopeLabel})`,
                        severity: "danger"
                    });
                    showCenterSwal({
                        title: `Ujian Masal Diakhiri (${targets.length} Siswa)`,
                        text: "Aplikasi di HP seluruh siswa target otomatis melepas pin dan menutup sesi ujian.",
                        icon: "success",
                        timer: 2600
                    });
                }).catch(err => {
                    showCenterSwal({
                        title: "Gagal Mengakhiri Ujian Masal",
                        text: err?.message || "Periksa koneksi server Anda.",
                        icon: "error",
                        timer: 2800
                    });
                });
            }
        });
    };

    window.forceFinishStudent = function (fbKey, studentName) {
        if (!fbDb || !fbKey) return;
        Swal.fire({
            title: `Akhiri Ujian ${studentName}?`,
            text: "Aplikasi di HP siswa akan langsung menutup sesi ujian.",
            icon: "warning",
            width: "36rem",
            position: "center",
            showCancelButton: true,
            confirmButtonColor: "#d97706",
            confirmButtonText: "Akhiri Sekarang",
            cancelButtonText: "Batal",
            customClass: { popup: "robbani-swal-wide" }
        }).then(res => {
            if (res.isConfirmed) {
                const targetStudent = studentsStatusMap[fbKey];
                fbDb.ref(`students/${fbKey}`).update({
                    status: "SELESAI",
                    remoteCommand: "FORCE_FINISH",
                    remoteCommandAt: Date.now(),
                    lastViolationReason: "Diakhiri paksa oleh Pengawas"
                });
                logActivity({
                    action: "FORCE_FINISH",
                    category: "SUPERVISION",
                    className: targetStudent?.className || "",
                    examCode: targetStudent?.examCode || "",
                    targetName: studentName,
                    details: `Mengakhiri paksa sesi ujian ${studentName} (${targetStudent?.className || "-"})`,
                    severity: "warning"
                });
                showCenterSwal({
                    title: "Perintah Akhiri Ujian Terkirim",
                    text: `Sesi ujian ${studentName} telah dihentikan dari jarak jauh.`,
                    icon: "info",
                    timer: 2000
                });
            }
        });
    };

    window.showStudentLogs = function (fbKey) {
        const s = studentsStatusMap[fbKey];
        const body = document.getElementById("violationLogsBody");
        if (!s || !body) return;

        const logs = Array.isArray(s.violationLogs) ? s.violationLogs : [];
        if (logs.length === 0) {
            body.innerHTML = `<div class="text-center text-muted py-4"><i class="fas fa-check-circle fa-2x text-success mb-2 d-block"></i>Belum ada catatan pelanggaran untuk ${escapeHtml(s.studentName || "siswa ini")}.</div>`;
        } else {
            body.innerHTML = `<div class="mb-2 fw-bold">${escapeHtml(s.studentName)} (${escapeHtml(s.className)})</div>` +
                logs.slice().reverse().map(log => {
                    const t = log.timestamp ? new Date(log.timestamp).toLocaleTimeString("id-ID") : "-";
                    return `<div class="p-2 mb-2 rounded-3 bg-light border small">
                                <div class="d-flex justify-content-between fw-bold text-danger">
                                    <span>${escapeHtml(log.violationType || "Pelanggaran")}</span>
                                    <span class="font-mono text-muted">${t}</span>
                                </div>
                                <div class="text-muted">${escapeHtml(log.details || "-")}</div>
                            </div>`;
                }).join("");
        }
        new bootstrap.Modal(document.getElementById("modalViolationLogs")).show();
    };

    window.removeStudentSession = function (fbKey) {
        if (fbDb && fbKey) {
            const targetStudent = studentsStatusMap[fbKey];
            delete alertedViolationsMap[fbKey];
            delete studentEntryMetaMap[fbKey];
            fbDb.ref(`students/${fbKey}`).remove();
            fbDb.ref(`studentEntryMeta/${fbKey}`).remove();
            logActivity({
                action: "REMOVE_STUDENT",
                category: "SUPERVISION",
                className: targetStudent?.className || "",
                examCode: targetStudent?.examCode || "",
                targetName: targetStudent?.studentName || targetStudent?.name || fbKey,
                details: `Menghapus baris peserta ${targetStudent?.studentName || fbKey} (${targetStudent?.className || "-"})`,
                severity: "info"
            });
        }
    };

    window.clearFinishedStudents = function () {
        if (!fbDb) return;
        const removed = [];
        getVisibleStudents().forEach(s => {
            if (s.status === "SELESAI" && s._fbKey) {
                delete alertedViolationsMap[s._fbKey];
                delete studentEntryMetaMap[s._fbKey];
                fbDb.ref(`students/${s._fbKey}`).remove();
                fbDb.ref(`studentEntryMeta/${s._fbKey}`).remove();
                removed.push(s.studentName || s._fbKey);
            }
        });
        if (removed.length > 0) {
            logActivity({
                action: "CLEAR_FINISHED",
                category: "SUPERVISION",
                targetName: `${removed.length} Peserta Selesai`,
                details: `Membersihkan ${removed.length} baris peserta berstatus SELESAI`,
                severity: "info"
            });
        }
    };

    window.publishBroadcast = function () {
        const msg = document.getElementById("inputBroadcastMessage")?.value.trim() || "";
        if (!fbDb) return;
        fbDb.ref("settings/announcement").set({
            message: msg,
            updatedAt: Date.now()
        });
        logActivity({
            action: msg ? "PUBLISH_BROADCAST" : "CLEAR_BROADCAST",
            category: "SYSTEM",
            targetName: "Pengumuman Beranda",
            details: msg ? `Menayangkan pengumuman beranda: "${msg.slice(0, 120)}"` : "Menghapus banner pengumuman beranda siswa",
            severity: "info"
        });
        showCenterSwal({
            title: msg ? "Pengumuman Ditayangkan" : "Pengumuman Dihapus",
            text: msg ? "Pengumuman sekarang tampil di beranda & layar ujian aplikasi siswa secara real-time." : "Banner pengumuman telah dihapus dari aplikasi siswa.",
            icon: "success",
            timer: 2200
        });
    };

    window.clearBroadcast = function () {
        const input = document.getElementById("inputBroadcastMessage");
        if (input) input.value = "";
        publishBroadcast();
    };

    window.exportReportToCsv = function () {
        const studentList = getVisibleStudents();
        if (studentList.length === 0) {
            showCenterSwal({ title: "Belum Ada Data", text: "Belum ada aktivitas siswa pada kelas akses Anda.", icon: "info", timer: 2200 });
            return;
        }
        const headers = ["Nama Siswa", "NIS", "Kelas", "Kode Ujian", "Tanggal Masuk", "Jam Masuk", "Durasi Masuk", "Status", "Pelanggaran", "Catatan Terakhir", "Sisa Waktu"];
        const rows = studentList.map(s => {
            const timing = computeStudentTiming(s);
            return [
                s.studentName || s.name || "",
                s.nis || "",
                s.className || "",
                s.examCode || "",
                formatDateId(timing.startedAt),
                formatTimeId(timing.startedAt),
                formatDurationClock(timing.elapsedSeconds),
                s.status || "",
                s.violationCount || 0,
                s.lastViolationReason || "",
                formatTime(s.remainingSeconds)
            ].map(val => `"${String(val).replace(/"/g, '""')}"`).join(",");
        });

        const csv = "\uFEFF" + [headers.join(","), ...rows].join("\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `Laporan_RobbaniExam_${Date.now()}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        logActivity({
            action: "EXPORT_CSV",
            category: "SYSTEM",
            targetName: "Laporan Peserta CSV",
            details: `Mengekspor laporan ${studentList.length} peserta ujian ke CSV`,
            severity: "info"
        });
    };

    window.saveServerAndAdminConfig = function () {
        const url = document.getElementById("firebaseDbUrl")?.value.trim();
        const newPass = document.getElementById("newAdminPassword")?.value.trim();
        const urlChanged = Boolean(url && url !== firebaseDbUrl);

        if (newPass && fbDb) {
            fbDb.ref("settings/adminAuth").set({ password: newPass, updatedAt: Date.now() });
        }
        if (urlChanged) {
            localStorage.setItem("robbani_firebase_db_url", url);
        }
        if (newPass || urlChanged) {
            logActivity({
                action: "UPDATE_SERVER_CONFIG",
                category: "SYSTEM",
                targetName: "Konfigurasi Server",
                details: `${newPass ? "Mengubah password Admin" : ""}${newPass && urlChanged ? " & " : ""}${urlChanged ? `Mengubah URL Server ke ${url}` : ""}`,
                severity: "warning"
            });
        }

        if (urlChanged) {
            setTimeout(() => location.reload(), 300);
        } else {
            const modalEl = document.getElementById("modalServerConfig");
            const modal = modalEl ? bootstrap.Modal.getInstance(modalEl) : null;
            if (modal) modal.hide();
            document.getElementById("newAdminPassword").value = "";
            showCenterSwal({ title: "Pengaturan Disimpan", text: "Konfigurasi berhasil diperbarui.", icon: "success", timer: 2000 });
        }
    };

    window.resetDefaultFirebase = function () {
        localStorage.setItem("robbani_firebase_db_url", DEFAULT_FIREBASE_URL);
        location.reload();
    };

    document.getElementById("filterClass")?.addEventListener("change", renderStudentsTable);
    document.getElementById("filterStatus")?.addEventListener("change", renderStudentsTable);
    document.getElementById("searchStudent")?.addEventListener("input", renderStudentsTable);

    document.getElementById("filterLogRole")?.addEventListener("change", renderActivityLogs);
    document.getElementById("filterLogCategory")?.addEventListener("change", renderActivityLogs);
    document.getElementById("searchActivityLog")?.addEventListener("input", renderActivityLogs);

    setInterval(() => {
        if (!currentUser || activeTabName !== "monitoring" || document.hidden) return;
        const hasLive = getVisibleStudents().some(s => String(s.status || "").toUpperCase() !== "SELESAI");
        if (hasLive) renderStudentsTable();
    }, 10000);

    applyRoleUI();
});
