plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val secrets = rootProject.file(".secrets").readLines().filter { "=" in it }
    .associate { it.substringBefore("=") to it.substringAfter("=") }

android {
    namespace = "dev.kariem.gadalarm"
    compileSdk = 35
    defaultConfig {
        applicationId = "dev.kariem.gadalarm"
        minSdk = 29
        targetSdk = 34
        versionCode = 3
        versionName = "2.1"
        manifestPlaceholders["label"] = "أجندة جاد"
        buildConfigField("String", "SERVER", "\"wss://gad-alarm.kariem.dev/device/ws\"")
        buildConfigField("String", "TOKEN", "\"${secrets["DEVICE_TOKEN"]}\"")
    }
    signingConfigs {
        create("release") {
            storeFile = rootProject.file("release.jks")
            storePassword = secrets["KEYSTORE_PASS"]
            keyAlias = "gad"
            keyPassword = secrets["KEYSTORE_PASS"]
        }
    }
    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("release")
        }
        // installs beside the real app and talks only to the relay's test room
        create("trial") {
            initWith(getByName("release"))
            isDebuggable = true
            applicationIdSuffix = ".test"
            manifestPlaceholders["label"] = "أجندة تجربة"
            buildConfigField("String", "TOKEN", "\"${secrets["TEST_DEVICE_TOKEN"]}\"")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
}
