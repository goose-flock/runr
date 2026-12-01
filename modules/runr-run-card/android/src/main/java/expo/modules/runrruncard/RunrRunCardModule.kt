// SPDX-License-Identifier: AGPL-3.0-only
// Additional permission: see ADDITIONAL-PERMISSION.md

package expo.modules.runrruncard

import android.content.Context
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

// A lock-screen chronometer card for a run.

class ShowOptions : Record {
  /** Epoch ms when the run started. */
  @Field val startedAt: Double = 0.0
  /** Paused time so far, ms. */
  @Field val pausedMs: Double = 0.0
  /** "Easy run": the system-template fallback's title. */
  @Field val title: String = ""
  /** "EASY · 5 KM", or null for Just run. */
  @Field val planLine: String? = null
  @Field val text: String = ""
}

class UpdateOptions : Record {
  /** "running", "paused" or "auto". */
  @Field val state: String = "running"
  /** Epoch ms the chronometer counts from while running: now - moving time. */
  @Field val movingBaseAt: Double = 0.0
  /** "4.38 km" */
  @Field val distance: String = ""
  /** "6:42 /km" */
  @Field val pace: String = ""
  /** The system template's text: "4.38 km · 6:42 /km". */
  @Field val text: String = ""
}

/**
 * The run's lock-screen card. An ongoing, silent notification whose clock is a Chronometer (counts with no JS work) with
 * Pause and Lap, or Resume and Finish while paused. Taps are queued with their tap time in SharedPreferences, so a tap reaches the run even when
 * no screen is alive: the location task drains the queue on every batch. See RunrCard for where the card is drawn.
 */
class RunrRunCardModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("RunrRunCard")

    Events("action")

    // A JS listener is attached (the app is in front): taps are also emitted as they happen. The queue is still the source of truth.
    OnStartObserving {
      RunrCardActions.listener = { type, at -> this@RunrRunCardModule.sendEvent("action", mapOf("type" to type, "at" to at.toDouble())) }
    }
    OnStopObserving {
      RunrCardActions.listener = null
    }

    Function("show") { o: ShowOptions ->
      RunrCard.show(context, o.startedAt.toLong(), o.pausedMs.toLong(), o.title, o.planLine, o.text)
    }

    Function("update") { o: UpdateOptions ->
      RunrCard.update(context, o.state, o.movingBaseAt.toLong(), o.distance, o.pace, o.text)
    }

    Function("hide") {
      RunrCard.hide(context)
    }

    // Taps since the last drain, in tap order, each with the time of the tap.
    Function("drainActions") {
      RunrCardActions.drain(context).map { mapOf("type" to it.first, "at" to it.second.toDouble()) }
    }

    // PARTIAL_WAKE_LOCK: the CPU keeps delivering fixes with the screen off. Released by hide().
    Function("setCpuAwake") { on: Boolean ->
      RunrCard.setCpuAwake(context, on)
    }

    Function("isIgnoringBatteryOptimizations") {
      RunrCard.isIgnoringBatteryOptimizations(context)
    }
  }
}
