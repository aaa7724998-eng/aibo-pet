package com.aibopet.app

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Encapsulates Android LocationManager fast last-known lookup + single fresh fix with timeout.
 */
object PetLocationHelper {
    fun hasAnyLocationPermission(context: Context): Boolean {
        val fine = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fine || coarse
    }

    @SuppressLint("MissingPermission")
    fun resolveCurrentLocation(context: Context, call: PluginCall) {
        try {
            val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
            val providers = listOf(
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.PASSIVE_PROVIDER
            )
            var bestLast: Location? = null
            for (p in providers) {
                try {
                    val loc = lm.getLastKnownLocation(p) ?: continue
                    if (bestLast == null || loc.time > bestLast.time) {
                        bestLast = loc
                    }
                } catch (_: Exception) {
                    // ignore unavailable provider
                }
            }

            val now = System.currentTimeMillis()
            if (bestLast != null && (now - bestLast.time) < 15 * 60 * 1000L && bestLast.accuracy <= 1000f) {
                call.resolve(locationToJs(bestLast))
                return
            }

            val activeProvider = when {
                lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
                lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
                else -> null
            }

            if (activeProvider == null) {
                if (bestLast != null) {
                    call.resolve(locationToJs(bestLast))
                } else {
                    call.reject("裝置尚未開啟定位服務")
                }
                return
            }

            val settled = AtomicBoolean(false)
            val mainHandler = Handler(Looper.getMainLooper())

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val cancelSignal = CancellationSignal()
                mainHandler.postDelayed({
                    if (settled.compareAndSet(false, true)) {
                        cancelSignal.cancel()
                        if (bestLast != null) {
                            call.resolve(locationToJs(bestLast))
                        } else {
                            call.reject("取得 GPS 定位逾時")
                        }
                    }
                }, 8000L)

                lm.getCurrentLocation(activeProvider, cancelSignal, context.mainExecutor) { loc ->
                    if (settled.compareAndSet(false, true)) {
                        val picked = loc ?: bestLast
                        if (picked != null) {
                            call.resolve(locationToJs(picked))
                        } else {
                            call.reject("暫時無法取得定位")
                        }
                    }
                }
            } else {
                val listener = object : LocationListener {
                    override fun onLocationChanged(loc: Location) {
                        if (settled.compareAndSet(false, true)) {
                            call.resolve(locationToJs(loc))
                        }
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
                }
                mainHandler.postDelayed({
                    if (settled.compareAndSet(false, true)) {
                        try {
                            lm.removeUpdates(listener)
                        } catch (_: Exception) {
                            // ignore
                        }
                        if (bestLast != null) {
                            call.resolve(locationToJs(bestLast))
                        } else {
                            call.reject("取得 GPS 定位逾時")
                        }
                    }
                }, 8000L)
                @Suppress("DEPRECATION")
                lm.requestSingleUpdate(activeProvider, listener, Looper.getMainLooper())
            }
        } catch (e: Exception) {
            call.reject("定位失敗：${e.message}")
        }
    }

    private fun locationToJs(loc: Location): JSObject {
        return JSObject()
            .put("lat", loc.latitude)
            .put("lon", loc.longitude)
            .put("accuracy", loc.accuracy.toDouble())
    }
}
