// A Kotlin plugin: the same SDK jar, the same host. Gradle compiles it (the host's own javac cannot), so a reload
// takes as long as a Gradle build; see hosts/jvm/README.md.
plugins {
    kotlin("jvm") version "2.1.0"
}

repositories {
    mavenCentral()
}

dependencies {
    compileOnly("dev.agpu:agpu-editor-sdk:0.1.0")
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_21)
    }
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
}
