// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

package expo.modules.runrruncard

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** The Pause, Resume and Lap buttons of the card. Queues the tap with its time; never opens the app (a tap on a locked phone must not need an unlock). */
class RunrCardActionReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val type = when (intent.action) {
      RunrCard.ACTION_PAUSE -> "pause"
      RunrCard.ACTION_RESUME -> "resume"
      RunrCard.ACTION_LAP -> "lap"
      else -> return
    }
    RunrCardActions.push(context, type, System.currentTimeMillis())
    if (type == "lap") RunrCard.lapTapped(context)
  }
}

/** The queue of card taps, in SharedPreferences so it survives the JS runtime being absent. Each entry is "type|epochMs", newline separated. */
object RunrCardActions {
  private const val PREFS = "runr_run_card"
  private const val KEY = "queue"
  private val lock = Any()

  /** Set while JS listens (the module's Events). Called on the thread of the receiver. */
  @Volatile
  var listener: ((String, Long) -> Unit)? = null

  fun push(context: Context, type: String, at: Long) {
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val old = prefs.getString(KEY, "") ?: ""
      prefs.edit().putString(KEY, if (old.isEmpty()) "$type|$at" else "$old\n$type|$at").commit()
    }
    try {
      listener?.invoke(type, at)
    } catch (_: Exception) {
      // the queue still has it
    }
  }

  /** Taps since the last drain, in tap order. */
  fun drain(context: Context): List<Pair<String, Long>> {
    synchronized(lock) {
      val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val raw = prefs.getString(KEY, "") ?: ""
      if (raw.isEmpty()) return emptyList()
      prefs.edit().remove(KEY).commit()
      return raw.split('\n').mapNotNull {
        val i = it.indexOf('|')
        val at = if (i > 0) it.substring(i + 1).toLongOrNull() else null
        if (at == null) null else it.substring(0, i) to at
      }
    }
  }

  /** A new run starts with an empty queue (a tap left over from a run that was killed must not pause this one). */
  fun clear(context: Context) {
    synchronized(lock) {
      context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(KEY).commit()
    }
  }
}
