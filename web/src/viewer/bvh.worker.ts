import { BufferAttribute, BufferGeometry } from 'three';
import { MeshBVH } from 'three-mesh-bvh';

onmessage = ({ data }: MessageEvent<{ id: number; position: Float32Array; index: Uint32Array }>) => {
  const g = new BufferGeometry().setAttribute('position', new BufferAttribute(data.position, 3)).setIndex(new BufferAttribute(data.index, 1));
  const bvh = MeshBVH.serialize(new MeshBVH(g, { indirect: true } as never), { cloneBuffers: false });
  postMessage({ id: data.id, bvh: { ...bvh, index: null } });
};
