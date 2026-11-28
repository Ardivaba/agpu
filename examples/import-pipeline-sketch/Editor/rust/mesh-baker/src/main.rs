//! mesh-baker: the heavy geometry, in Rust. Simplifies each mesh into a chain of LODs and wraps every bone's
//! vertices in a convex hull for collision. Offers one service method, `bake`, and reports progress on a topic.
use agpu_editor_sdk::{json, BusError, Cx, Plugin};
use hullwright::ConvexHull;                       // crates.io: convex hulls from point clouds
use meshcut::{Mesh, Simplify};                    // crates.io: quadric mesh simplification
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize)]
struct Bake {
    meshes: Vec<MeshRef>,
    lods: usize,
    hull: bool,
    skeleton: Skeleton,
}

#[derive(Deserialize)]
struct MeshRef {
    name: String,
    buffer: PathBuf,
}

#[derive(Deserialize)]
struct Skeleton {
    bones: Vec<Bone>,
}

#[derive(Deserialize)]
struct Bone {
    name: String,
}

#[derive(Serialize)]
struct Baked {
    model: PathBuf,
    lods: Vec<Vec<PathBuf>>,
    hull: Option<PathBuf>,
    triangles: usize,
    bytes: u64,
}

fn main() {
    Plugin::new(())
        .service("mesh-baker", "bake", bake)
        .run()
}

fn bake(cx: &mut Cx<()>, request: Bake) -> Result<Baked, BusError> {
    let meshes = request
        .meshes
        .iter()
        .map(|mesh| Mesh::read(&mesh.buffer).map_err(|e| BusError::new("unreadable", format!("{}: {e}", mesh.name))))
        .collect::<Result<Vec<_>, _>>()?;

    // Each LOD keeps half the triangles of the one before it. Meshes are independent: one per core.
    let mut lods = Vec::new();
    for level in 0..request.lods {
        let keep = 0.5f32.powi(level as i32);
        let paths = meshes
            .par_iter()
            .zip(&request.meshes)
            .map(|(mesh, source)| {
                let simplified = mesh.simplify(Simplify::ratio(keep).lock_borders().keep_skin_weights());
                simplified.write(source.buffer.with_extension(format!("lod{level}.mesh")))
            })
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| BusError::new("write-failed", e.to_string()))?;
        lods.push(paths);

        cx.publish("mesh-baker.progress", json!({ "level": level + 1, "of": request.lods }));
    }

    // One hull per bone, from the vertices that bone moves the most.
    let hull = if request.hull {
        let hulls: Vec<ConvexHull> = request
            .skeleton
            .bones
            .par_iter()
            .enumerate()
            .filter_map(|(bone, _)| ConvexHull::of(meshes.iter().flat_map(|mesh| mesh.points_skinned_to(bone)), 24))
            .collect();
        Some(hullwright::write_compound(&hulls, cx.project().join(".cache/import/hull.col"))?)
    } else {
        None
    };

    let model = meshcut::pack_model(&lods, cx.project().join(".cache/import/character.model"))?;
    Ok(Baked {
        bytes: std::fs::metadata(&model).map(|m| m.len()).unwrap_or(0),
        triangles: meshes.iter().map(Mesh::triangle_count).sum(),
        model,
        lods,
        hull,
    })
}
