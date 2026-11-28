plugins {
    java
}

repositories {
    mavenCentral()
}

dependencies {
    // The SDK is provided by the host at run time, so it is compile-only. The archive is read with java.util.jar:
    // nothing else is needed.
    compileOnly("dev.agpu:agpu-editor-sdk:0.2.0")
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
    options.encoding = "UTF-8"
}
