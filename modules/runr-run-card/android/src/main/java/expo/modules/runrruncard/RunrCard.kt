// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

package expo.modules.runrruncard

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.View
import android.widget.FrameLayout
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Where the card is drawn and what it is made of.
 *
 * From reading expo-location 58's LocationTaskService:
 *  - A, preferred: the foreground service posts its notification with `startForeground(mServiceId, ...)`, `mServiceId` a private counter that
 *    starts at 481756, on the channel "<appId>:<taskName>". We do not guess the id: `find()` looks in the active notifications for the one on a channel
 *    ending in ":runr-run-location" and re-posts the card with the SAME id and tag, which replaces the service's notification in place (one card).
 *  - B, fallback: when that notification is not there (yet, or a future expo-location changes its channel naming), the card is posted as a second ongoing
 *    notification on its own low-importance channel; the service's own "Runr · Recording" stays. Two cards for a moment. As soon as A is found
 *    the second one is removed.
 *  - The custom view (DecoratedCustomViewStyle + RemoteViews with a Chronometer) is tried first; if building it throws, the system template (title, text,
 *    a chronometer in the header, actions) is posted instead. [USE_CUSTOM_VIEW] switches the custom view off if a vendor skin clips it.
 */
object RunrCard {
  const val ACTION_PAUSE = "expo.modules.runrruncard.PAUSE"
  const val ACTION_RESUME = "expo.modules.runrruncard.RESUME"
  const val ACTION_LAP = "expo.modules.runrruncard.LAP"

  /** Flip to false to draw the system template only. */
  private const val USE_CUSTOM_VIEW = true

  /** The task name src/run/constants.ts RUN_TASK; expo-location builds the channel id "<appId>:<taskName>". */
  private const val TASK_NAME = "runr-run-location"
  // v2: a channel's importance cannot be raised once created, and the first one was low (the shade can file low notifications under "Silent", below the rest).
  private const val OWN_CHANNEL = "runr-run-card-2"
  private const val OLD_OWN_CHANNEL = "runr-run-card"
  private const val OWN_ID = 4712
  private const val AIR = 0xFF65CDF3.toInt()
  // The card is a black card on path A: ink 1, ink 2 (62% white on the card) and the card's own surface.
  private const val CARD_BG = 0xFF0C0C0C.toInt()
  private const val INK = 0xFFF5F5F5.toInt()
  private const val INK2 = 0xFF9E9E9E.toInt()
  private const val LAP_SHOWN_MS = 3000L
  private const val WAKE_TAG = "runr:run"
  private const val WAKE_MAX_MS = 12L * 60 * 60 * 1000

  private class State(
    var startedAt: Long,
    var title: String,
    var planLine: String?,
    var text: String,
    var kind: String = "running",
    var movingBaseAt: Long = 0,
    var distance: String = "",
    var pace: String = "",
    var laps: Int = 0,
    var lapShownUntil: Long = 0,
  )

  private var state: State? = null

  /** Set when the custom view failed to inflate in-process: the rest of the session draws the system template only. */
  private var customBroken = false
  private var wake: PowerManager.WakeLock? = null

  fun show(ctx: Context, startedAt: Long, pausedMs: Long, title: String, planLine: String?, text: String) {
    // A new run starts clean: taps left over from a run that was killed must not act on this one.
    RunrCardActions.clear(ctx)
    state = State(startedAt = startedAt, title = title, planLine = planLine, text = text, movingBaseAt = startedAt + pausedMs)
    post(ctx)
  }

  fun update(ctx: Context, kind: String, movingBaseAt: Long, distance: String, pace: String, text: String) {
    val s = state ?: State(startedAt = movingBaseAt, title = "Run", planLine = null, text = text).also { state = it }
    s.kind = kind
    s.movingBaseAt = movingBaseAt
    s.distance = distance
    s.pace = pace
    s.text = text
    post(ctx)
  }

  /** A tap on the card's Lap: say "LAP N MARKED" where the plan line is for three seconds, so the tap visibly did something (the lap itself is queued for JS). */
  fun lapTapped(ctx: Context) {
    val s = state ?: return
    if (s.kind != "running") return
    s.laps += 1
    s.lapShownUntil = SystemClock.elapsedRealtime() + LAP_SHOWN_MS
    post(ctx)
    val app = ctx.applicationContext
    Handler(Looper.getMainLooper()).postDelayed({ if (state === s) post(app) }, LAP_SHOWN_MS + 100)
  }

  fun hide(ctx: Context) {
    val nm = NotificationManagerCompat.from(ctx)
    nm.cancel(OWN_ID)
    // The service's own notification goes when the service stops; a card we re-posted over it shares its id, so cancel it too in case it outlives the service.
    find(ctx)?.let { nm.cancel(it.tag, it.id) }
    state = null
    setCpuAwake(ctx, false)
  }

  fun setCpuAwake(ctx: Context, on: Boolean) {
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
    if (on) {
      if (wake == null) wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_TAG).apply { setReferenceCounted(false) }
      // Held at most 12 hours: a run that never calls hide() cannot keep the CPU awake for ever.
      if (wake?.isHeld != true) wake?.acquire(WAKE_MAX_MS)
    } else {
      if (wake?.isHeld == true) wake?.release()
      wake = null
    }
  }

  fun isIgnoringBatteryOptimizations(ctx: Context): Boolean {
    val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
    return pm.isIgnoringBatteryOptimizations(ctx.packageName)
  }

  // ── where ────────────────────────────────────────────────────────────────────────────────────────────────

  private class Found(val id: Int, val tag: String?, val channelId: String)

  private fun find(ctx: Context): Found? {
    // Channels (and a channel id on a notification) exist from Android 8; below that the card is simply posted on its own.
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
    return try {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.activeNotifications
        .firstOrNull { it.packageName == ctx.packageName && it.id != OWN_ID && (it.notification.channelId ?: "").endsWith(":$TASK_NAME") }
        ?.let { Found(it.id, it.tag, it.notification.channelId) }
    } catch (_: Exception) {
      null
    }
  }

  private fun post(ctx: Context) {
    val s = state ?: return
    val manager = NotificationManagerCompat.from(ctx)
    if (!manager.areNotificationsEnabled()) return
    val found = find(ctx)
    val channelId = found?.channelId ?: ensureOwnChannel(ctx)
    val n = try {
      if (USE_CUSTOM_VIEW && !customBroken) buildCustom(ctx, channelId, s, found != null) else buildSystem(ctx, channelId, s)
    } catch (_: Throwable) {
      customBroken = true
      buildSystem(ctx, channelId, s)
    }
    try {
      if (found != null) {
        manager.notify(found.tag, found.id, n)
        manager.cancel(OWN_ID)
      } else {
        manager.notify(OWN_ID, n)
      }
    } catch (_: SecurityException) {
      // permission withdrawn between the check and the post: nothing to show
    }
  }

  private fun ensureOwnChannel(ctx: Context): String {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(OWN_CHANNEL) == null) {
        nm.deleteNotificationChannel(OLD_OWN_CHANNEL)
        // Default importance, made quiet by no sound, no vibration and setSilent on every post: a low channel can be hidden from the lock screen.
        val ch = NotificationChannel(OWN_CHANNEL, "Run card", NotificationManager.IMPORTANCE_DEFAULT)
        ch.setShowBadge(false)
        ch.enableVibration(false)
        ch.setSound(null, null)
        ch.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        nm.createNotificationChannel(ch)
      }
    }
    return OWN_CHANNEL
  }

  // ── what ─────────────────────────────────────────────────────────────────────────────────────────────────

  private fun id(ctx: Context, name: String, type: String): Int = ctx.resources.getIdentifier(name, type, ctx.packageName)

  /** The flock cutout silhouette (white, written at prebuild by @goose/app-icons); falls back to the app icon if the drawable is missing. */
  private fun smallIcon(ctx: Context): Int {
    val i = id(ctx, "ic_stat_flock", "drawable")
    return if (i != 0) i else ctx.applicationInfo.icon
  }

  /** The chronometer base on the elapsedRealtime clock: the card counts by itself, so it must not depend on the wall clock the JS side read. */
  private fun elapsedBase(movingBaseAt: Long): Long = SystemClock.elapsedRealtime() - (System.currentTimeMillis() - movingBaseAt)

  private fun open(ctx: Context, uri: String, code: Int): PendingIntent {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(uri))
      .setPackage(ctx.packageName)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(ctx, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private fun broadcast(ctx: Context, action: String, code: Int): PendingIntent {
    val intent = Intent(ctx, RunrCardActionReceiver::class.java).setAction(action)
    return PendingIntent.getBroadcast(ctx, code, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  private data class Action(val label: String, val pending: PendingIntent)

  /** Running and auto-paused: Pause and Lap. Paused: Resume and Finish. Finish is a content intent to runr://finish-run (opens runr after an unlock), never a broadcast. */
  private fun actions(ctx: Context, s: State): Pair<Action, Action> =
    if (s.kind == "paused") {
      Action("Resume", broadcast(ctx, ACTION_RESUME, 2)) to Action("Finish", open(ctx, "runr://finish-run", 3))
    } else {
      Action("Pause", broadcast(ctx, ACTION_PAUSE, 0)) to Action("Lap", broadcast(ctx, ACTION_LAP, 1))
    }

  /** The clock is stopped in every state but running (paused by hand, auto-paused). */
  private fun frozen(s: State): Boolean = s.kind != "running"

  private fun planOrState(s: State): String = if (s.kind == "running" && SystemClock.elapsedRealtime() < s.lapShownUntil) "LAP ${s.laps} MARKED" else when (s.kind) {
    "paused" -> "PAUSED"
    "auto" -> "AUTO-PAUSED"
    else -> s.planLine ?: "JUST RUN"
  }

  /** [dark]: replacing the foreground service's notification (path A), where the system allows a colorized card; elsewhere it draws on the shade's own surface. */
  private fun builder(ctx: Context, channelId: String, dark: Boolean): NotificationCompat.Builder =
    NotificationCompat.Builder(ctx, channelId)
      .setSmallIcon(smallIcon(ctx))
      .setColor(if (dark) CARD_BG else AIR)
      .setColorized(dark)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(open(ctx, "runr://run", 4))

  /** The custom card: decorated by the system, a one-row view collapsed, the full card expanded. */
  private fun buildCustom(ctx: Context, channelId: String, s: State, dark: Boolean): Notification {
    val layout = id(ctx, "runr_card", "layout")
    val small = id(ctx, "runr_card_small", "layout")
    require(layout != 0) { "runr_card layout missing" }
    require(small != 0) { "runr_card_small layout missing" }
    val frozen = frozen(s)
    val base = elapsedBase(s.movingBaseAt)

    // Expanded: plan or state, the time, distance and pace, two actions.
    val rv = RemoteViews(ctx.packageName, layout)
    val time = id(ctx, "runr_card_time", "id")
    val plan = id(ctx, "runr_card_plan", "id")
    rv.setTextViewText(plan, planOrState(s))
    rv.setTextViewText(id(ctx, "runr_card_dist", "id"), s.distance)
    rv.setTextViewText(id(ctx, "runr_card_pace", "id"), s.pace)
    // Running: the chronometer counts. Paused or auto-paused: it is hidden and a plain TextView shows the moving time at the moment of posting (ink 2 in
    // the design); a stopped Chronometer re-reads the clock whenever SystemUI re-inflates the view, so it would show a time that keeps growing.
    val timeFrozen = id(ctx, "runr_card_time_frozen", "id")
    val frozenText = clock(System.currentTimeMillis() - s.movingBaseAt)
    rv.setChronometer(time, base, null, !frozen)
    rv.setChronometerCountDown(time, false)
    rv.setViewVisibility(time, if (frozen) View.GONE else View.VISIBLE)
    rv.setViewVisibility(timeFrozen, if (frozen) View.VISIBLE else View.GONE)
    rv.setTextViewText(timeFrozen, frozenText)
    val (a1, a2) = actions(ctx, s)
    rv.setTextViewText(id(ctx, "runr_card_a1", "id"), a1.label)
    rv.setTextViewText(id(ctx, "runr_card_a2", "id"), a2.label)
    rv.setOnClickPendingIntent(id(ctx, "runr_card_a1", "id"), a1.pending)
    rv.setOnClickPendingIntent(id(ctx, "runr_card_a2", "id"), a2.pending)

    // Collapsed: one row, the time and the distance (the shade gives a collapsed notification about 48 dp).
    val sv = RemoteViews(ctx.packageName, small)
    val sTime = id(ctx, "runr_card_small_time", "id")
    val sTimeFrozen = id(ctx, "runr_card_small_time_frozen", "id")
    sv.setChronometer(sTime, base, null, !frozen)
    sv.setChronometerCountDown(sTime, false)
    sv.setViewVisibility(sTime, if (frozen) View.GONE else View.VISIBLE)
    sv.setViewVisibility(sTimeFrozen, if (frozen) View.VISIBLE else View.GONE)
    sv.setTextViewText(sTimeFrozen, frozenText)
    sv.setTextViewText(id(ctx, "runr_card_small_dist", "id"), s.distance)

    if (dark) {
      // The state is ink 2; Air is for the plan only, and only while running.
      rv.setTextColor(plan, if (s.kind == "running") AIR else INK2)
      rv.setTextColor(time, INK)
      rv.setTextColor(timeFrozen, INK2)
      rv.setTextColor(id(ctx, "runr_card_dist", "id"), INK)
      rv.setTextColor(id(ctx, "runr_card_pace", "id"), INK2)
      rv.setTextColor(id(ctx, "runr_card_a1", "id"), INK)
      rv.setTextColor(id(ctx, "runr_card_a2", "id"), INK)
      sv.setTextColor(sTime, INK)
      sv.setTextColor(sTimeFrozen, INK2)
      sv.setTextColor(id(ctx, "runr_card_small_dist", "id"), INK2)
    }
    // SystemUI inflates the view later, where a bad layout kills the app (the card shares the foreground service's id). Inflate both here first, inside the
    // caller's try, so a layout the system could not draw throws now and the system template is posted instead.
    rv.apply(ctx, FrameLayout(ctx))
    sv.apply(ctx, FrameLayout(ctx))
    return builder(ctx, channelId, dark)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .setCustomContentView(sv)
      .setCustomBigContentView(rv)
      .setShowWhen(false)
      .build()
  }

  /** The system template, the fallback: title, a chronometer in the header, "4.38 km · 6:42 /km", the same two actions. */
  private fun buildSystem(ctx: Context, channelId: String, s: State): Notification {
    val frozen = frozen(s)
    val movingMs = System.currentTimeMillis() - s.movingBaseAt
    val b = builder(ctx, channelId, dark = false)
      .setContentTitle(if (frozen) "${s.title} · ${if (s.kind == "auto") "auto-paused" else "paused"} · ${clock(movingMs)}" else s.title)
      .setContentText(s.text)
      .setShowWhen(!frozen)
      .setUsesChronometer(!frozen)
    if (!frozen) b.setWhen(s.movingBaseAt)
    val (a1, a2) = actions(ctx, s)
    b.addAction(0, a1.label, a1.pending)
    b.addAction(0, a2.label, a2.pending)
    return b.build()
  }

  private fun clock(ms: Long): String {
    val total = maxOf(0L, ms) / 1000
    val h = total / 3600
    val m = (total % 3600) / 60
    val sec = total % 60
    return if (h > 0) String.format("%d:%02d:%02d", h, m, sec) else String.format("%d:%02d", m, sec)
  }
}
