package hellokt

import dev.agpu.editor.Command
import dev.agpu.editor.Plugin
import dev.agpu.editor.Service
import dev.agpu.editor.State
import dev.agpu.editor.Ui.*

/** What survives a hot reload. */
class Counter {
    var count = 0
    var say = ""
}

/** The JVM SDK from Kotlin: the builders are plain functions, the handlers trailing lambdas. */
class HelloKotlin : Plugin() {
    @State var state = Counter()

    override fun start() {
        editor.log.info("hello-kotlin started on Kotlin ${KotlinVersion.CURRENT}")
    }

    override fun render(view: String): Node {
        val dirty = editor.scene.isDirty()                       // a v0.1 scene method, typed: Editor.DirtyState
        return column(
            text("Hello from Kotlin").title(),
            text("count: ${state.count}"),
            button("inc", "+1").onClick { state.count++ },
            field("say", state.say).label("say").onChange { state.say = it },
            list("entities", editor.scene.entities().map { it.name }).onSelect { index ->
                editor.selection.set(editor.scene.entities()[index].id)
            },
            // v0.1 nodes from Kotlin: a section with a badge in its header, a vector, a value row
            section("about", "Kotlin ${KotlinVersion.CURRENT}",
                vector("axis", 0.0, 1.0, 0.0).label("Axis").onChange { editor.log.info("axis ${it.toList()}") },
                value("Scene", if (dirty.dirty()) "${dirty.unsavedEdits()} unsaved" else "saved"),
            ).header(badge("JVM").color("purple")),
        )
    }

    @Command("hello-kotlin.reset")
    fun reset() {
        state.count = 0
        editor.invalidate("main")
    }

    @Service("echo-kotlin")
    fun shout(params: Map<String, Any?>) = mapOf("text" to "${params["text"].toString().uppercase()} (kotlin)")
}
