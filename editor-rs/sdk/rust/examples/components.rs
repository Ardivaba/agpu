// A components panel: the selected entity's components, with the v0.1 scene methods and nodes.
use agpu_editor_sdk::{ui, Api, BusError, Cx, EntityId, Node, Plugin, SCENE_CHANGED, SCENE_SAVED, SELECTION_CHANGED};

#[derive(Default, serde::Serialize, serde::Deserialize)]
pub struct Panel {
    #[serde(skip)]
    entity: Option<EntityId>, // the entity on screen
}

pub fn panel() -> Plugin<Panel> {
    Plugin::new(Panel::default())
        .view("components", |cx| {
            let mut rows = Vec::new();
            if let Err(error) = draw(cx, &mut rows) {
                rows.push(ui::value("Scene", error.message).warn());
            }
            ui::column(rows).gap(6)
        })
        .on_click("save", |cx, _| cx.scene().save().map(drop))
        .on_change("add", |cx, event| match cx.state().entity.clone() {
            Some(entity) => cx.scene().add_component(&entity, event.text()).map(drop),
            None => Ok(()),
        })
        // ids made at run time: c<index>.<field>, c<index>.enabled, c<index>.remove
        .on_prefix("c", |cx, event| {
            let (Some((index, field)), Some(entity)) = (ui::indexed(&event.id, "c"), cx.state().entity.clone()) else {
                return Ok(());
            };
            match (field, event.kind.as_str()) {
                ("remove", "click") => cx.scene().remove_component(&entity, index),
                (field, "change") if !field.is_empty() => cx.scene().set_component(&entity, index, field, event.value.clone()),
                _ => Ok(()),
            }
        })
        .subscribe(SCENE_CHANGED, |cx, _| cx.invalidate("components"))
        .subscribe(SELECTION_CHANGED, |cx, _| cx.invalidate("components"))
        .subscribe(SCENE_SAVED, |cx, _| cx.invalidate("components"))
}

fn draw(cx: &mut Cx<Panel>, rows: &mut Vec<Node>) -> Result<(), BusError> {
    let dirty = cx.scene().is_dirty()?;
    rows.push(ui::row([
        ui::text("Components").title(),
        ui::spacer(),
        if dirty.dirty { ui::badge(format!("{} unsaved", dirty.unsaved_edits)).color("yellow") } else { ui::badge("saved").color("green") },
        ui::button("save", "Save").ghost(),
    ]));
    cx.state().entity = cx.selection().get()?.first().cloned();
    let Some(entity) = cx.state().entity.clone() else {
        rows.push(ui::value("Entity", "none selected").dim());
        return Ok(());
    };
    for c in cx.scene().components(&entity)? {
        let i = c.index;
        let mut fields: Vec<Node> = c.values.iter()
            .map(|(field, value)| match value.as_f64() {
                Some(number) => ui::number(&format!("c{i}.{field}"), number).label(field.as_str()),
                None => ui::value(field.as_str(), value.to_string()),
            })
            .collect();
        fields.push(ui::button(&format!("c{i}.remove"), "Remove").danger());
        let color = match c.runs.as_str() { "GPU" => "green", "CPU" => "blue", "Mixed" => "purple", _ => "gray" };
        rows.push(ui::section(&format!("c{i}"), c.title.clone(), fields)
            .header([ui::badge(c.runs.clone()).color(color), ui::toggle(&format!("c{i}.enabled"), "", c.enabled)]));
    }
    let types = cx.scene().component_types()?;
    rows.push(ui::picker("add", "Add component",
        types.into_iter().map(|t| ui::option(t.type_name).text(t.title).detail(t.category).badge(t.runs))));
    Ok(())
}

fn main() {
    panel().run()
}
