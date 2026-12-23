package com.nabrila.core

import org.json.JSONObject

/**
 * Keeps what the phone kept up with ([Pace]) in the SDK's private folder, so the replay begins there
 * the next time. Two numbers about the phone and nothing about the person. Never throws: a phone
 * without it begins like any other of its class. It touches the disk: any thread but the main one.
 */
internal class PaceStore(private val store: TextStore) {
  private var kept: Pace? = null

  /** What was kept the last time; `null` when there is nothing or it is broken. */
  @Synchronized
  fun load(): Pace? = runCatching {
    val json = JSONObject(store.read(NAME) ?: return null)
    val pace = Pace(json.getInt("step"), json.getInt("patience"))
    pace.takeIf { json.getInt("v") == 1 && it.step in ReplayGovernor.STEPS.indices }?.also { kept = it }
  }.getOrNull()

  /** Writes [pace] when it is not what the disk already has. */
  @Synchronized
  fun save(pace: Pace) {
    if (pace == kept) return
    runCatching {
      store.write(NAME, """{"v":1,"step":${pace.step},"patience":${pace.patience}}""")
      kept = pace
    }
  }

  companion object {
    const val NAME = "replay/pace.json"
  }
}
