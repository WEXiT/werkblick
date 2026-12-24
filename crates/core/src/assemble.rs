//! Turns imported triangle meshes into the parts of a scene.

use crate::entity::Entity;
use crate::import::RawScene;
use crate::model::{Node, Part, PartInfo, SceneFile, CACHE_VERSION};
use crate::segment;
use anyhow::{ensure, Result};
use rayon::prelude::*;

/// Complete import of a mesh file.
pub fn mesh_scene(raw: RawScene, name: &str, format: &str) -> Result<(SceneFile, Vec<Part>)> {
    let mut scene = SceneFile {
        version: CACHE_VERSION,
        name: name.to_owned(),
        format: format.to_owned(),
        exact: false,
        nodes: vec![],
        parts: vec![],
        warnings: raw.warnings,
    };
    let parts = from_soups(raw.nodes, &raw.meshes, &mut scene)?;
    describe(&mut scene, &parts);
    Ok((scene, parts))
}

/// Fills in the figures shown for each part.
pub fn describe(scene: &mut SceneFile, parts: &[Part]) {
    for (info, p) in scene.parts.iter_mut().zip(parts) {
        (info.min, info.max) = p.bounds();
        info.faces = p.face_count() as u32;
        info.edges = p.edge_start.len().saturating_sub(1) as u32;
        info.triangles = p.triangle_count() as u32;
    }
}

/// Recognised primitives as stored beside the mesh.
pub fn fitted(parts: &[Part]) -> Result<Vec<u8>> {
    let list: Vec<(&[Entity], &[Entity])> = parts.iter().map(|p| (p.mesh_faces.as_slice(), p.mesh_edges.as_slice())).collect();
    Ok(serde_json::to_vec(&list)?)
}

/// Counterpart of [`fitted`].
pub fn restore(parts: &mut [Part], stored: &[u8]) -> Result<()> {
    let list: Vec<(Vec<Entity>, Vec<Entity>)> = serde_json::from_slice(stored)?;
    for (p, (f, e)) in parts.iter_mut().zip(list) {
        p.mesh_faces = f;
        p.mesh_edges = e;
    }
    Ok(())
}

/// Builds parts from triangle meshes; meshes without area are dropped.
pub fn from_soups(nodes: Vec<Node>, soups: &[segment::Soup], scene: &mut SceneFile) -> Result<Vec<Part>> {
    let built: Vec<Option<Part>> = soups.par_iter().map(segment::build_part).collect();
    let mut index = Vec::with_capacity(built.len());
    let mut parts = Vec::new();
    for p in built {
        index.push(p.is_some().then_some(parts.len() as u32));
        parts.extend(p);
    }
    ensure!(!parts.is_empty(), "The file contains no geometry that can be displayed");
    let mut remap: Vec<Option<u32>> = Vec::new();
    for mut n in nodes {
        n.parent = match n.parent.map(|p| remap[p as usize]) {
            Some(None) => {
                remap.push(None);
                continue;
            }
            Some(p) => p,
            None => None,
        };
        if let Some(p) = n.part {
            n.part = index[p as usize];
            if n.part.is_none() {
                remap.push(None);
                continue;
            }
        }
        remap.push(Some(scene.nodes.len() as u32));
        scene.nodes.push(n);
    }
    scene.parts = vec![PartInfo::default(); parts.len()];
    Ok(parts)
}
