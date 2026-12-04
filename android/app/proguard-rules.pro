# Aibo Pet ProGuard / R8 Rules

# Keep Capacitor bridge, plugin annotations, and plugin methods invoked via reflection
-keep class com.getcapacitor.** { *; }
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.annotation.PluginMethod <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
}

# Keep all Aibo Pet Android components (Activities, Services, Receivers, Workers, Plugins)
-keep class com.aibopet.app.** { *; }

# Keep WorkManager CoroutineWorker constructors
-keepclassmembers class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}

# Keep AndroidX Health Connect client & records
-keep class androidx.health.connect.** { *; }
-dontwarn androidx.health.connect.**

# Keep WebView JS bridge annotations if present
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Preserve line numbers for readable crash diagnostics
-keepattributes SourceFile,LineNumberTable
