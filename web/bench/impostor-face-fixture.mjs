// Two square-pyramid faces tilted 12 degrees from an edge-on view.
export function shallowFaces(template) {
  const fixture = {
    ...template,
    atoms: [],
    points: [],
    topologies: [],
    polyhedra: [],
    bonds: [],
    arrows: [],
    clusters: [],
    rules: { bonds: [], polyhedra: ["Shallow face"], clusters: [] },
    materials: {},
  };
  fixture.cell = fixture.display_box = {
    origin: [0, 0, 0],
    vectors: [
      [16, 0, 0],
      [0, 16, 0],
      [0, 0, 16],
    ],
  };
  fixture.materials.atom = { ...template.materials[template.atoms[0].material], base_color: [0.85, 0.25, 0.19, 1] };
  const faceMaterial = template.materials[template.polyhedra[0].material];
  const point = (position) => {
    const ref = String(fixture.points.length);
    const key = `${ref}@0,0,0`;
    fixture.points.push({ key, ref, label: "Mg", element: "Mg", position, fractional: position.map((v) => v / 16) });
    return key;
  };
  const z = 0.62 / Math.tan(Math.PI / 15);
  for (const [x, alpha] of [
    [-2.45, 1],
    [2.45, 0.35],
  ]) {
    const center = point([x + 0.18, 0.06, 0.1]);
    const face = `face-${alpha}`;
    fixture.materials[face] = { ...faceMaterial, alpha, base_color: [0.37, 0.6, 0.82, alpha] };
    fixture.atoms.push({ key: center, point: center, radius: 0.97, material: "atom" });
    const ligands = [
      point([x - 1.85, -0.62, -z]),
      point([x + 1.85, -0.62, -z]),
      point([x + 1.85, 0.62, z]),
      point([x - 1.85, 0.62, z]),
      point([x, 0, -2.1]),
    ];
    const key = `${center}|0|0|0`;
    fixture.topologies.push({
      key: `t:${key}`,
      kind: "hull",
      points: ligands,
      faces: [
        [0, 1, 2],
        [0, 2, 3],
        [1, 0, 4],
        [2, 1, 4],
        [3, 2, 4],
        [0, 3, 4],
      ],
    });
    fixture.polyhedra.push({
      key,
      entity: `${center.split("@")[0]}|0`,
      name: "Shallow face",
      center,
      ligands,
      rule: 0,
      mode: "topology_locked",
      material: face,
      topology: `t:${key}`,
    });
  }
  return fixture;
}
