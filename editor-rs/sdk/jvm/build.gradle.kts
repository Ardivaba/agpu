// The A&GPU editor SDK for JVM plugins (Java, Kotlin, Scala, ...). No dependencies.
// Plugins consume it as an included build: see README.md.
plugins {
    `java-library`
}

group = "dev.agpu"
version = "0.2.0"

java {
    sourceCompatibility = JavaVersion.VERSION_21
    targetCompatibility = JavaVersion.VERSION_21
}

tasks.withType<JavaCompile>().configureEach {
    options.encoding = "UTF-8"
    options.release.set(21)
}
