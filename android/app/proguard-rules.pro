# Preserve debug line numbers cleanly without revealing local file paths
-keepattributes SourceFile,LineNumberTable,*Annotation*,Signature,InnerClasses,EnclosingMethod
-renamesourcefileattribute SourceFile

# Capacitor 8 Core & WebView JavaScript Bridge
-keep class com.getcapacitor.** { *; }
-keepclassmembers class * {
    @com.getcapacitor.PluginMethod <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    <init>();
    <methods>;
}

# Capacitor Official Plugins (@capacitor/app, @capacitor/browser)
-keep class com.capacitorjs.plugins.** { *; }

# @capgo/capacitor-updater (OTA bundle manager & rollback engine)
-keep class ee.forgr.capacitor_updater.** { *; }
-keepclassmembers class ee.forgr.capacitor_updater.** { *; }

# AndroidX SplashScreen, Custom Tabs Browser & Credential Manager Google Auth
-keep class androidx.core.splashscreen.** { *; }
-keep class androidx.browser.** { *; }
-keep class androidx.credentials.** { *; }
-keep class com.google.android.libraries.identity.googleid.** { *; }

# Keep MainActivity & app classes
-keep class com.meow.app.** { *; }

# Keep FirebaseApp and the APIs used by the crash-safe FCM readiness check.
-keep class com.google.firebase.FirebaseApp { *; }
# Keep both the class and its members for reflection safety.
-keep class com.google.firebase.FirebaseApp { public static java.util.List getApps(android.content.Context); }
-keepclassmembers class com.google.firebase.FirebaseApp {
    public static java.util.List getApps(android.content.Context);
}

# Preserve Firebase initialization and messaging components in release builds.
-keep class com.google.firebase.provider.FirebaseInitProvider { *; }
-keep class com.google.firebase.messaging.** { *; }
-keep class com.google.firebase.components.** { *; }

# OkHttp / Kotlin / CredentialManager optional warnings suppression
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn javax.annotation.**
-dontwarn javax.naming.**
-dontwarn javax.inject.**
-dontwarn org.conscrypt.**
-dontwarn org.bouncycastle.**
-dontwarn org.openjsse.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn com.google.errorprone.annotations.**
-dontwarn org.brotli.**
