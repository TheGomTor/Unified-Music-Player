package io.github.thegomtor.unifiedplayer

import android.content.Intent
import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.tidal.sdk.auth.TidalAuth
import com.tidal.sdk.auth.model.AuthConfig
import com.tidal.sdk.auth.model.AuthResult
import com.tidal.sdk.auth.model.AuthorizationError
import com.tidal.sdk.auth.model.LoginConfig
import com.tidal.sdk.auth.model.QueryParameter
import com.tidal.sdk.common.NetworkError
import com.tidal.sdk.common.TidalError
import com.tidal.sdk.common.TidalMessage
import com.tidal.sdk.common.UnexpectedError
import com.tidal.sdk.eventproducer.EventProducer
import com.tidal.sdk.eventproducer.model.ConsentCategory
import com.tidal.sdk.eventproducer.model.EventsConfig
import com.tidal.sdk.player.Player
import com.tidal.sdk.player.common.model.AudioQuality
import com.tidal.sdk.player.common.model.MediaProduct
import com.tidal.sdk.player.common.model.ProductType
import com.tidal.sdk.player.playbackengine.model.Event
import com.tidal.sdk.player.playbackengine.model.PlaybackContext
import com.tidal.sdk.player.playbackengine.model.PlaybackState
import java.net.HttpURLConnection
import java.net.URL
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * TIDAL for the Android app, through TIDAL's official SDK (com.tidal.sdk).
 *
 * Sign-in: TIDAL's login page opens in the browser (Authorization Code with PKCE, handled by the auth
 * module); TIDAL redirects to unifiedplayer://tidal-callback, which opens this app again, and the
 * auth module finishes the login. The SDK keeps the tokens encrypted on the phone and refreshes them;
 * the page only ever gets a short-lived access token (token()).
 *
 * API calls (request) go through here so the WebView doesn't need TIDAL to allow its origin (CORS);
 * only https://openapi.tidal.com/ is allowed.
 *
 * Playback: TIDAL's player (ExoPlayer inside) plays our queue's TIDAL songs one at a time; state,
 * position, the end of a song and errors come back as "playerState", "ended" and "playerError" events.
 * Full songs need a TIDAL subscription; otherwise TIDAL plays a 30-second preview (reported as preview).
 */
@CapacitorPlugin(name = "Tidal")
class TidalPlugin : Plugin() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var auth: TidalAuth? = null
    private var clientId: String? = null
    private var player: Player? = null
    private var eventsJob: Job? = null
    private var tickJob: Job? = null
    private var currentId: String? = null

    override fun load() {
        super.load()
        instance = this
        // The app may have been closed while the browser was open: the redirect then starts it.
        activity?.intent?.let { handleRedirect(it) }
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        handleRedirect(intent)
    }

    override fun handleOnDestroy() {
        if (instance === this) instance = null
        releasePlayer()
        scope.cancel()
        super.handleOnDestroy()
    }

    private fun handleRedirect(intent: Intent) {
        val data = intent.data ?: return
        if (data.scheme != REDIRECT_SCHEME || data.host != REDIRECT_HOST) return
        intent.data = null // handle it once
        val a = auth
        if (a == null) {
            notifyListeners("authResult", JSObject().put("ok", false).put("error", "TIDAL sign-in came back before the app was ready. Try again."))
            return
        }
        val query = data.query
        // auth 0.10.1 wants the whole return address (it reads the redirect URI before the "?" and the code after it);
        // newer SDKs take only the query. Passing the query here made TIDAL refuse the token swap (redirect mismatch).
        val returned = data.toString()
        if (query.isNullOrEmpty() || data.getQueryParameter("error") != null) {
            val why = data.getQueryParameter("error_description") ?: data.getQueryParameter("error") ?: "no answer"
            notifyListeners("authResult", JSObject().put("ok", false).put("error", if (why == "access_denied") "TIDAL sign-in was cancelled" else "TIDAL sign-in failed: $why"))
            return
        }
        scope.launch {
            val r = withContext(Dispatchers.IO) { runCatching { a.auth.finalizeLogin(returned) } }
            val res = r.getOrNull()
            val ok = res is AuthResult.Success
            val err = when {
                r.isFailure -> r.exceptionOrNull()?.message ?: "unknown error"
                res is AuthResult.Failure -> describeError(res.message)
                else -> null
            }
            notifyListeners("authResult", JSObject().put("ok", ok).put("error", if (ok) null else "TIDAL sign-in failed: $err"))
        }
    }

    /** A readable reason for a failed sign-in: the SDK's errors have no useful toString(). */
    private fun describeError(m: TidalMessage?): String {
        val e = m as? TidalError ?: return m?.javaClass?.simpleName ?: "unknown error"
        val http = e.code.toIntOrNull()
        val sub = (e as? UnexpectedError)?.subStatus?.let { " / $it" } ?: ""
        return when {
            e is AuthorizationError -> "the sign-in didn't match the one started in this app. Tap Sign in to TIDAL again."
            e is NetworkError -> "no connection to TIDAL. Check the internet and try again."
            http == 400 -> "TIDAL refused the request (400$sub). Check the Redirect URI and the four scopes in your TIDAL app."
            http == 401 || http == 403 -> "TIDAL didn't accept the client ID ($http$sub). Check it in your TIDAL app."
            http != null -> "TIDAL answered $http$sub. Try again."
            else -> e.javaClass.simpleName + (if (e.code.isNotEmpty()) " (${e.code})" else "")
        }
    }

    /** Sets up the auth module for this client ID. The SDK keeps one setup per app run. */
    @PluginMethod
    fun configure(call: PluginCall) {
        val id = call.getString("clientId")?.trim()
        if (id.isNullOrEmpty()) { call.reject("Missing client ID"); return }
        val existing = clientId
        if (auth != null && existing != null && existing != id) {
            // TidalAuth is a single instance per process: a new client ID takes effect after a restart.
            call.resolve(JSObject().put("restartNeeded", true))
            return
        }
        try {
            if (auth == null) {
                val scopes = call.getArray("scopes")?.toList<String>()?.toSet() ?: emptySet()
                auth = TidalAuth.getInstance(AuthConfig(clientId = id, credentialsKey = CREDENTIALS_KEY, scopes = scopes), context.applicationContext)
                clientId = id
            }
            call.resolve(JSObject().put("restartNeeded", false))
        } catch (e: Exception) {
            call.reject("TIDAL setup failed: ${e.message}")
        }
    }

    private fun requireAuth(call: PluginCall): TidalAuth? {
        val a = auth
        if (a == null) call.reject("Add your TIDAL client ID first", "NOT_CONFIGURED")
        return a
    }

    @PluginMethod
    fun status(call: PluginCall) {
        val a = auth
        call.resolve(JSObject().put("configured", a != null).put("signedIn", a?.credentialsProvider?.isUserLoggedIn() == true))
    }

    /** Opens TIDAL's login page in the browser. */
    @PluginMethod
    fun login(call: PluginCall) {
        val a = requireAuth(call) ?: return
        try {
            val uri: Uri = a.auth.initializeLogin("$REDIRECT_SCHEME://$REDIRECT_HOST", LoginConfig(customParams = setOf(QueryParameter("appMode", "android"))))
            val intent = Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            (activity ?: context).startActivity(intent)
            call.resolve()
        } catch (e: Exception) {
            call.reject("Couldn't open TIDAL sign-in: ${e.message}")
        }
    }

    @PluginMethod
    fun logout(call: PluginCall) {
        val a = auth ?: run { call.resolve(); return }
        releasePlayer()
        scope.launch {
            withContext(Dispatchers.IO) { runCatching { a.auth.logout() } }
            call.resolve()
        }
    }

    /** A current access token and the user's id (null when signed out). */
    @PluginMethod
    fun token(call: PluginCall) {
        val a = requireAuth(call) ?: return
        scope.launch {
            val creds = withContext(Dispatchers.IO) { runCatching { a.credentialsProvider.getCredentials() }.getOrNull()?.successData }
            val token = creds?.token
            val userId = creds?.userId
            call.resolve(JSObject().put("token", if (userId.isNullOrBlank()) null else token).put("userId", userId))
        }
    }

    /** GET on the TIDAL API with the user's token; returns the status and body text. */
    @PluginMethod
    fun request(call: PluginCall) {
        val url = call.getString("url") ?: run { call.reject("Missing url"); return }
        if (!url.startsWith("https://openapi.tidal.com/")) { call.reject("Only the TIDAL API can be called"); return }
        val a = requireAuth(call) ?: return
        scope.launch {
            val out = apiGet(a, url)
            out.fold(
                { (status, body) -> call.resolve(JSObject().put("status", status).put("body", body)) },
                { e -> call.reject("Couldn't reach TIDAL: ${e.message}", "NETWORK") },
            )
        }
    }

    /** GET on TIDAL's API with the signed-in user's token: (status, body). */
    private suspend fun apiGet(a: TidalAuth, url: String): Result<Pair<Int, String>> = withContext(Dispatchers.IO) {
        runCatching {
            val token = a.credentialsProvider.getCredentials().successData?.token
            val conn = URL(url).openConnection() as HttpURLConnection
            conn.connectTimeout = 15000
            conn.readTimeout = 20000
            conn.setRequestProperty("Accept", "application/vnd.api+json")
            if (token != null) conn.setRequestProperty("Authorization", "Bearer $token")
            val status = conn.responseCode
            val body = (if (status in 200..299) conn.inputStream else conn.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
            conn.disconnect()
            status to body
        }
    }

    /**
     * When TIDAL's server refused the song's stream (error code "0:<http status>:…"), ask for the same
     * stream ourselves and return TIDAL's own explanation, which the SDK drops. Null if there's nothing to add.
     */
    private suspend fun manifestProblem(id: String): String? {
        val a = auth ?: return null
        val url = "https://openapi.tidal.com/v2/trackManifests/" + Uri.encode(id) +
            "?manifestType=MPEG_DASH&formats=HEAACV1&formats=AACLC&uriScheme=HTTPS&usage=PLAYBACK&adaptive=false"
        val (status, body) = apiGet(a, url).getOrNull() ?: return null
        if (status in 200..299) return null
        val detail = runCatching {
            val err = org.json.JSONObject(body).optJSONArray("errors")?.optJSONObject(0)
            listOfNotNull(err?.optString("code")?.takeIf { it.isNotEmpty() }, err?.optString("detail")?.takeIf { it.isNotEmpty() }).joinToString(": ")
        }.getOrNull().orEmpty()
        return "TIDAL said $status" + (if (detail.isNotEmpty()) " – ${detail.take(200)}" else "")
    }

    // ---------- playback ----------

    private fun ensurePlayer(): Player? {
        player?.let { return it }
        val a = auth ?: return null
        val app = activity?.application ?: return null
        val events = EventProducer.getInstance(
            a.credentialsProvider,
            EventsConfig(maxDiskUsageBytes = 1_000_000, blockedConsentCategories = setOf(ConsentCategory.PERFORMANCE, ConsentCategory.TARGETING), appVersion = "1.0"),
            app,
            CoroutineScope(SupervisorJob() + Dispatchers.IO),
        )
        val p = Player(app, a.credentialsProvider, events.eventSender, version = "1.0.0")
        // The SDK asks for Dolby Atmos (immersive audio) and low quality by default. Ask for normal stereo
        // AAC 320 instead: Atmos streams aren't for apps like this one, and asking for them can be refused.
        p.playbackEngine.immersiveAudio = false
        p.playbackEngine.streamingWifiAudioQuality = AudioQuality.HIGH
        p.playbackEngine.streamingCellularAudioQuality = AudioQuality.HIGH
        player = p
        eventsJob = scope.launch {
            p.playbackEngine.events.collect { e ->
                when (e) {
                    is Event.MediaProductEnded -> {
                        if (e.mediaProduct.productId == currentId) notifyListeners("ended", JSObject().put("id", currentId))
                    }
                    is Event.PlaybackStateChange -> report()
                    is Event.MediaProductTransition -> report()
                    is Event.StreamingPrivilegesRevoked -> notifyListeners(
                        "playerError",
                        JSObject().put("id", currentId).put("code", "PRIVILEGES_REVOKED")
                            .put("message", "TIDAL is playing on another device${e.privilegedClientDisplayName?.let { " ($it)" } ?: ""}"),
                    )
                    is Event.Error -> {
                        val id = currentId
                        // The server refused the stream: add TIDAL's own reason, which the SDK leaves out.
                        val extra = if (id != null && e.errorCode.startsWith("0:")) manifestProblem(id) else null
                        notifyListeners(
                            "playerError",
                            JSObject().put("id", id).put("code", e.errorCode).put("message", errorText(e) + (extra?.let { ". $it" } ?: "")),
                        )
                    }
                    else -> {}
                }
            }
        }
        return p
    }

    /** Plain words plus TIDAL's own error code, so a screenshot says exactly what went wrong. */
    private fun errorText(e: Event.Error): String = when (e) {
        is Event.Error.ContentNotAvailableInLocation -> "This TIDAL song isn't available in your country"
        is Event.Error.ContentNotAvailableForSubscription -> "Your TIDAL subscription can't play this song"
        is Event.Error.MonthlyStreamQuotaExceeded -> "TIDAL's monthly streaming limit for this app is used up"
        is Event.Error.NotAllowed -> "TIDAL doesn't allow playing this song here"
        is Event.Error.Network -> "Couldn't reach TIDAL. Check your connection."
        else -> "TIDAL couldn't play this song"
    } + " (${e.errorCode})"

    /** Current state for the page; also ticks every 500 ms while playing. */
    private fun report() {
        val p = player ?: return
        val eng = p.playbackEngine
        val ctx = eng.playbackContext
        val state = eng.playbackState
        // TIDAL may serve a preview without saying why (its reason names changed): still report it.
        val preview = (ctx as? PlaybackContext.Track)?.previewReason?.name
            ?: if (ctx?.assetPresentation?.name == "PREVIEW") "PREVIEW" else null
        notifyListeners(
            "playerState",
            JSObject()
                .put("id", eng.mediaProduct?.productId)
                .put("state", state.name)
                .put("positionMs", (eng.assetPosition * 1000).toLong())
                .put("durationMs", ((ctx?.duration ?: 0f) * 1000).toLong())
                .put("preview", preview),
        )
        if (state == PlaybackState.PLAYING) startTicks() else stopTicks()
    }

    private fun startTicks() {
        if (tickJob?.isActive == true) return
        tickJob = scope.launch { while (isActive) { delay(500); report() } }
    }

    private fun stopTicks() { tickJob?.cancel(); tickJob = null }

    @PluginMethod
    fun play(call: PluginCall) {
        val id = call.getString("id") ?: run { call.reject("Missing id"); return }
        val startMs = call.data.optLong("positionMs", 0L)
        scope.launch {
            if (auth?.credentialsProvider?.isUserLoggedIn() != true) { call.reject("Sign in to TIDAL in Settings to play TIDAL songs", "NOT_SIGNED_IN"); return@launch }
            val p = ensurePlayer() ?: run { call.reject("TIDAL isn't set up", "NOT_CONFIGURED"); return@launch }
            try {
                currentId = id
                p.playbackEngine.load(MediaProduct(ProductType.TRACK, id))
                if (startMs > 1000) p.playbackEngine.seek(startMs.toFloat())
                p.playbackEngine.play()
                call.resolve()
            } catch (e: Exception) {
                call.reject("TIDAL couldn't play this song: ${e.message}")
            }
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        scope.launch { player?.playbackEngine?.pause(); stopTicks(); call.resolve() }
    }

    @PluginMethod
    fun resume(call: PluginCall) {
        scope.launch { player?.playbackEngine?.play(); call.resolve() }
    }

    /** Position in ms; read with optLong so any JSON number works (getLong only takes a Long). */
    @PluginMethod
    fun seekTo(call: PluginCall) {
        val ms = call.data.optLong("positionMs", 0L)
        scope.launch { player?.playbackEngine?.seek(ms.toFloat()); report(); call.resolve() }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        scope.launch { stopPlayback(); call.resolve() }
    }

    private fun stopPlayback() {
        currentId = null
        stopTicks()
        runCatching { player?.playbackEngine?.reset() }
    }

    private fun releasePlayer() {
        stopTicks()
        eventsJob?.cancel()
        eventsJob = null
        runCatching { player?.release() }
        player = null
        currentId = null
    }

    companion object {
        const val REDIRECT_SCHEME = "unifiedplayer"
        const val REDIRECT_HOST = "tidal-callback"
        /** Name the auth module stores its encrypted credentials under. */
        const val CREDENTIALS_KEY = "tunebridge.tidal"

        /** The live plugin, so closing the app can stop TIDAL (AppClose). */
        @Volatile private var instance: TidalPlugin? = null

        /** Stops TIDAL playback when the app is closed. */
        @JvmStatic
        fun stopForClose() {
            val p = instance ?: return
            p.scope.launch { p.releasePlayer() }
        }
    }
}
