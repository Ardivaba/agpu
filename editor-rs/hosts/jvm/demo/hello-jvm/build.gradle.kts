plugins {
    java
}

repositories {
    mavenCentral()
}

dependencies {
    // The SDK is provided by the host at run time, so it is compile-only.
    compileOnly("dev.agpu:agpu-editor-sdk:0.1.0")
    // Any Maven artifact works here. Exact versions (also of what it pulls in) are pinned in gradle.lockfile.
    implementation("org.apache.commons:commons-text:1.12.0")
}

tasks.withType<JavaCompile>().configureEach {
    options.release.set(21)
    options.encoding = "UTF-8"
}

// `gradle dependencies --write-locks` rewrites gradle.lockfile after a version change.
dependencyLocking {
    lockAllConfigurations()
}
