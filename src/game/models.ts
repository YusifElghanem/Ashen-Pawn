import * as THREE from 'three';
import { createParryWardMaterial, createPieceShaderMaterial, PieceShaderUniforms } from './shaders';
import { BOARD_HALF, BOARD_WORLD_SPAN, PieceKind } from './types';

export interface PieceModelRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  uniforms: PieceShaderUniforms[];
  contactShadow: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  swordPivot?: THREE.Group;
  shieldPivot?: THREE.Group;
  parryWard?: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  parryFloorRing?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 8, 64, 64, 60);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.82)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.38)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let cachedShadowTex: THREE.CanvasTexture | null = null;
function getContactShadow(radius: number): THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial> {
  if (!cachedShadowTex) cachedShadowTex = makeContactShadowTexture();
  const geo = new THREE.PlaneGeometry(radius * 2.25, radius * 2.25);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshBasicMaterial({
    map: cachedShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.58,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.015;
  mesh.renderOrder = 1;
  return mesh;
}

function createLathe(points: Array<[number, number]>, segments = 32): THREE.LatheGeometry {
  const vecs = points.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(vecs, segments);
  geo.computeVertexNormals();
  return geo;
}

function enableShadows(group: THREE.Object3D): void {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name !== 'contactShadow' && obj.name !== 'parryWard') {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });
}

/**
 * Classic Staunton Ivory Pawn (player piece) armed with a Ready Broadsword, Kite Shield & Parry Ward
 */
export function buildPlayerPawn(shaderIntensityRef: { value: number }): PieceModelRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const ivory = createPieceShaderMaterial({
    color: 0xe2dbd0,
    roughness: 0.42,
    metalness: 0.06,
    rimColor: 0xffd27d,
    rimIntensity: 0.72,
    rimPower: 2.7,
    shaderIntensityRef,
  });

  const brassTrim = createPieceShaderMaterial({
    color: 0xc29b50,
    roughness: 0.22,
    metalness: 0.88,
    rimColor: 0xffe4a8,
    rimIntensity: 0.68,
    rimPower: 2.4,
    shaderIntensityRef,
  });

  const bladeSteel = createPieceShaderMaterial({
    color: 0xd9e1ec,
    roughness: 0.16,
    metalness: 0.94,
    emissive: 0x261c0a,
    emissiveIntensity: 0.25,
    rimColor: 0xffe8a3,
    rimIntensity: 0.9,
    rimPower: 2.2,
    shaderIntensityRef,
  });

  const shieldBody = createPieceShaderMaterial({
    color: 0x262936,
    roughness: 0.36,
    metalness: 0.45,
    rimColor: 0xfbbf24,
    rimIntensity: 0.75,
    rimPower: 2.5,
    shaderIntensityRef,
  });

  // 1. Turned Staunton Pawn base & concave waist
  const bodyGeo = createLathe([
    [0, 0],
    [0.74, 0],
    [0.74, 0.12],
    [0.68, 0.18],
    [0.68, 0.24],
    [0.54, 0.34],
    [0.52, 0.4],
    [0.4, 0.48],
    [0.32, 0.72],
    [0.24, 1.06],
    [0.22, 1.15],
    [0.41, 1.18],
    [0.41, 1.24],
    [0.21, 1.27],
    [0, 1.27],
  ]);
  bodyPivot.add(new THREE.Mesh(bodyGeo, ivory.material));

  const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.39, 0.028, 10, 32), brassTrim.material);
  collarRing.rotation.x = Math.PI / 2;
  collarRing.position.y = 1.21;
  bodyPivot.add(collarRing);

  const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.71, 0.025, 10, 32), brassTrim.material);
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.14;
  bodyPivot.add(baseRing);

  // Spherical Pawn Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 28, 22), ivory.material);
  head.position.y = 1.54;
  bodyPivot.add(head);

  // 2. Ready Knight's Broadsword (Right Hand / +X flank, facing forward -Z)
  const swordPivot = new THREE.Group();
  swordPivot.position.set(0.56, 0.92, -0.1);
  // Rest pose: blade angled forward & slightly outward ready to strike
  swordPivot.rotation.set(0.45, -0.15, -0.22);

  const hiltGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.042, 0.28, 10), shieldBody.material);
  hiltGrip.position.y = -0.12;
  swordPivot.add(hiltGrip);

  const pommel = new THREE.Mesh(new THREE.OctahedronGeometry(0.065, 1), brassTrim.material);
  pommel.position.y = -0.28;
  swordPivot.add(pommel);

  const crossguard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.055, 0.075), brassTrim.material);
  crossguard.position.y = 0.02;
  swordPivot.add(crossguard);

  // Tapered double-edged blade
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.055, 0);
  bladeShape.lineTo(0.055, 0);
  bladeShape.lineTo(0.04, 1.08);
  bladeShape.lineTo(0, 1.28);
  bladeShape.lineTo(-0.04, 1.08);
  bladeShape.closePath();
  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.024,
    bevelEnabled: true,
    bevelSize: 0.012,
    bevelThickness: 0.012,
    bevelSegments: 2,
  });
  bladeGeo.center();
  const bladeMesh = new THREE.Mesh(bladeGeo, bladeSteel.material);
  bladeMesh.position.y = 0.68;
  swordPivot.add(bladeMesh);

  // Fuller brass ridge along blade base
  const bladeRidge = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.88, 0.055), brassTrim.material);
  bladeRidge.position.y = 0.5;
  swordPivot.add(bladeRidge);

  bodyPivot.add(swordPivot);

  // 3. Ready Heater / Kite Shield (Left Hand / -X flank, snaps in front on Guard/Parry!)
  const shieldPivot = new THREE.Group();
  shieldPivot.position.set(-0.56, 0.94, -0.18);
  shieldPivot.rotation.set(0.05, 0.58, 0.08);

  const shieldShape = new THREE.Shape();
  shieldShape.moveTo(-0.34, 0.42);
  shieldShape.lineTo(0.34, 0.42);
  shieldShape.lineTo(0.32, -0.05);
  shieldShape.bezierCurveTo(0.28, -0.34, 0.12, -0.5, 0, -0.58);
  shieldShape.bezierCurveTo(-0.12, -0.5, -0.28, -0.34, -0.32, -0.05);
  shieldShape.closePath();

  const shieldGeo = new THREE.ExtrudeGeometry(shieldShape, {
    depth: 0.055,
    bevelEnabled: true,
    bevelSize: 0.022,
    bevelThickness: 0.022,
    bevelSegments: 2,
  });
  shieldGeo.center();
  const shieldPlate = new THREE.Mesh(shieldGeo, shieldBody.material);
  shieldPivot.add(shieldPlate);

  // Brass kite rim & central ivory boss
  const rimShape = new THREE.Shape();
  rimShape.moveTo(-0.37, 0.45);
  rimShape.lineTo(0.37, 0.45);
  rimShape.lineTo(0.35, -0.06);
  rimShape.bezierCurveTo(0.3, -0.37, 0.14, -0.54, 0, -0.63);
  rimShape.bezierCurveTo(-0.14, -0.54, -0.3, -0.37, -0.35, -0.06);
  rimShape.closePath();
  const rimHole = new THREE.Path();
  rimHole.moveTo(-0.31, 0.39);
  rimHole.lineTo(0.31, 0.39);
  rimHole.lineTo(0.29, -0.05);
  rimHole.bezierCurveTo(0.24, -0.31, 0.1, -0.46, 0, -0.53);
  rimHole.bezierCurveTo(-0.1, -0.46, -0.24, -0.31, -0.29, -0.05);
  rimHole.closePath();
  rimShape.holes.push(rimHole);

  const shieldRimGeo = new THREE.ExtrudeGeometry(rimShape, {
    depth: 0.075,
    bevelEnabled: false,
  });
  shieldRimGeo.center();
  shieldPivot.add(new THREE.Mesh(shieldRimGeo, brassTrim.material));

  const shieldBoss = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 12), brassTrim.material);
  shieldBoss.scale.set(1, 1, 0.55);
  shieldBoss.position.set(0, 0.04, 0.055);
  shieldPivot.add(shieldBoss);

  bodyPivot.add(shieldPivot);

  // 4. Radiant Parry / Guard Ward Barrier right in front of the Pawn
  const parryWardMat = createParryWardMaterial();
  const parryWard = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 2.05), parryWardMat);
  parryWard.name = 'parryWard';
  parryWard.position.set(0, 1.05, -0.92);
  parryWard.visible = false;
  parryWard.renderOrder = 4;
  bodyPivot.add(parryWard);

  // Ground-level Parry Stance Halo Ring under the Pawn so Parry Window is unmistakably visible from top-down camera!
  const parryRingGeo = new THREE.RingGeometry(0.86, 1.18, 36);
  parryRingGeo.rotateX(-Math.PI / 2);
  const parryRingMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const parryFloorRing = new THREE.Mesh(parryRingGeo, parryRingMat);
  parryFloorRing.name = 'parryWard';
  parryFloorRing.position.y = 0.045;
  parryFloorRing.visible = false;
  parryFloorRing.renderOrder = 3;
  bodyPivot.add(parryFloorRing);

  const contactShadow = getContactShadow(0.76);
  contactShadow.name = 'contactShadow';
  root.add(contactShadow);
  enableShadows(root);

  return {
    root,
    bodyPivot,
    uniforms: [ivory.uniforms, brassTrim.uniforms, bladeSteel.uniforms, shieldBody.uniforms],
    contactShadow,
    swordPivot,
    shieldPivot,
    parryWard,
    parryFloorRing,
  };
}

/**
 * Classic Staunton Black Pieces (Pawn, Rook, Knight, Bishop, King, Queen)
 */
export function buildEnemyPiece(
  kind: PieceKind,
  shaderIntensityRef: { value: number }
): PieceModelRig {
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  const isBoss = kind === 'queen';
  const rimHex = isBoss ? 0xff2b5c : kind === 'king' ? 0xe08a38 : 0xd93848;

  const obsidian = createPieceShaderMaterial({
    color: 0x1a1c26,
    roughness: 0.38,
    metalness: 0.16,
    rimColor: rimHex,
    rimIntensity: isBoss ? 1.15 : 0.78,
    rimPower: isBoss ? 2.3 : 2.8,
    shaderIntensityRef,
  });

  const gunmetal = createPieceShaderMaterial({
    color: 0x3b3e4f,
    roughness: 0.22,
    metalness: 0.86,
    rimColor: rimHex,
    rimIntensity: isBoss ? 1.05 : 0.68,
    rimPower: 2.5,
    shaderIntensityRef,
  });

  const inlay = createPieceShaderMaterial({
    color: isBoss ? 0x9e1b3b : 0x5c2230,
    roughness: 0.28,
    metalness: 0.72,
    emissive: isBoss ? 0x450618 : 0x160408,
    emissiveIntensity: isBoss ? 0.75 : 0.25,
    rimColor: isBoss ? 0xff6b8b : 0xff4d6d,
    rimIntensity: 0.9,
    shaderIntensityRef,
  });

  let shadowRadius = 0.74;

  if (kind === 'pawn') {
    const body = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.7, 0],
        [0.7, 0.11],
        [0.64, 0.17],
        [0.64, 0.22],
        [0.5, 0.32],
        [0.37, 0.45],
        [0.29, 0.7],
        [0.21, 1.02],
        [0.39, 1.12],
        [0.39, 1.18],
        [0.2, 1.21],
        [0, 1.21],
      ]),
      obsidian.material
    );
    bodyPivot.add(body);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.37, 0.025, 10, 28), gunmetal.material);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 1.15;
    bodyPivot.add(collar);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.32, 24, 20), obsidian.material);
    head.position.y = 1.48;
    bodyPivot.add(head);
  } else if (kind === 'rook') {
    shadowRadius = 0.88;
    // Classic Staunton Rook: circular stepped base, straight tapered tower, flared parapet & recessed top well
    const tower = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.84, 0],
        [0.84, 0.14],
        [0.77, 0.22],
        [0.77, 0.3],
        [0.62, 0.44],
        [0.56, 0.56],
        [0.48, 1.54],
        [0.66, 1.72],
        [0.66, 1.92],
        [0.46, 1.92],
        [0.46, 1.76],
        [0, 1.76],
      ]),
      obsidian.material
    );
    bodyPivot.add(tower);

    const parapetTrim = new THREE.Mesh(new THREE.TorusGeometry(0.65, 0.03, 10, 32), gunmetal.material);
    parapetTrim.rotation.x = Math.PI / 2;
    parapetTrim.position.y = 1.74;
    bodyPivot.add(parapetTrim);

    // 6 Carved Castle Battlements (Merlons) around the circular parapet
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2;
      const merlon = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.2), obsidian.material);
      merlon.position.set(Math.cos(ang) * 0.56, 2.05, Math.sin(ang) * 0.56);
      merlon.rotation.y = -ang + Math.PI / 2;
      bodyPivot.add(merlon);
    }

    const baseTrim = new THREE.Mesh(new THREE.TorusGeometry(0.8, 0.025, 10, 32), gunmetal.material);
    baseTrim.rotation.x = Math.PI / 2;
    baseTrim.position.y = 0.16;
    bodyPivot.add(baseTrim);
  } else if (kind === 'knight') {
    shadowRadius = 0.86;
    // 1. Turned circular Staunton pedestal
    const pedestal = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.82, 0],
        [0.82, 0.14],
        [0.75, 0.22],
        [0.75, 0.29],
        [0.6, 0.42],
        [0.52, 0.52],
        [0.56, 0.58],
        [0, 0.58],
      ]),
      obsidian.material
    );
    bodyPivot.add(pedestal);

    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.025, 10, 32), gunmetal.material);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.16;
    bodyPivot.add(baseRing);

    // 2. Sculpted Staunton Horse Bust (ExtrudeGeometry in XY, then rotated so muzzle points along -Z locally)
    // Note: enemy root is rotated by Math.PI so -Z local points +Z toward player
    const horseShape = new THREE.Shape();
    horseShape.moveTo(-0.42, 0);
    horseShape.lineTo(0.38, 0);
    // Broad chest curve up to throat
    horseShape.bezierCurveTo(0.42, 0.35, 0.28, 0.65, 0.18, 0.85);
    // Jawline & forward muzzle
    horseShape.lineTo(0.56, 0.68); // underjaw
    horseShape.lineTo(0.68, 0.78); // chin
    horseShape.lineTo(0.66, 0.98); // nose tip
    horseShape.lineTo(0.24, 1.24); // bridge of snout
    // Forehead & twin ears
    horseShape.lineTo(0.14, 1.48); // ear tip
    horseShape.lineTo(0.02, 1.34); // poll notch
    // Sweeping arched mane down the back
    horseShape.bezierCurveTo(-0.34, 1.28, -0.52, 0.82, -0.42, 0);
    horseShape.closePath();

    const horseGeo = new THREE.ExtrudeGeometry(horseShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelSize: 0.08,
      bevelThickness: 0.09,
      bevelSegments: 4,
    });
    horseGeo.center();
    const horseBust = new THREE.Mesh(horseGeo, obsidian.material);
    // Extrude XY with +X muzzle -> rotate Y +PI/2 so +X becomes -Z forward
    horseBust.rotation.y = Math.PI / 2;
    horseBust.position.set(0, 1.26, -0.02);
    bodyPivot.add(horseBust);

    // Sculpted mane crest ridge along back of neck
    const maneShape = new THREE.Shape();
    maneShape.moveTo(-0.46, 0.05);
    maneShape.bezierCurveTo(-0.58, 0.65, -0.44, 1.22, -0.02, 1.38);
    maneShape.lineTo(-0.14, 1.15);
    maneShape.bezierCurveTo(-0.38, 0.8, -0.4, 0.4, -0.34, 0.05);
    maneShape.closePath();
    const maneGeo = new THREE.ExtrudeGeometry(maneShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelSize: 0.03,
      bevelThickness: 0.03,
      bevelSegments: 2,
    });
    maneGeo.center();
    const mane = new THREE.Mesh(maneGeo, gunmetal.material);
    mane.rotation.y = Math.PI / 2;
    mane.position.set(0, 1.24, 0.25);
    bodyPivot.add(mane);
  } else if (kind === 'bishop') {
    shadowRadius = 0.84;
    // Classic Staunton Bishop: slender turned column, collar, teardrop miter & top ball finial
    const body = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.78, 0],
        [0.78, 0.13],
        [0.71, 0.2],
        [0.71, 0.27],
        [0.54, 0.39],
        [0.44, 0.5],
        [0.32, 0.9],
        [0.24, 1.38],
        [0.46, 1.44],
        [0.46, 1.5],
        [0.24, 1.54],
        // Teardrop miter dome
        [0.37, 1.72],
        [0.39, 1.92],
        [0.32, 2.15],
        [0.16, 2.36],
        [0.06, 2.44],
        [0, 2.44],
      ]),
      obsidian.material
    );
    bodyPivot.add(body);

    const collarRing = new THREE.Mesh(new THREE.TorusGeometry(0.44, 0.028, 10, 32), gunmetal.material);
    collarRing.rotation.x = Math.PI / 2;
    collarRing.position.y = 1.47;
    bodyPivot.add(collarRing);

    // Classic angled diagonal miter cleft (signature Staunton Bishop cut)
    const cleft = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.44, 0.48), gunmetal.material);
    cleft.position.set(0.14, 2.02, -0.16);
    cleft.rotation.z = -0.58;
    cleft.rotation.y = -0.35;
    bodyPivot.add(cleft);

    // Top Bishop finial sphere
    const finial = new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 14), obsidian.material);
    finial.position.y = 2.54;
    bodyPivot.add(finial);
  } else if (kind === 'king') {
    shadowRadius = 0.94;
    // Classic Staunton King: tallest royal turned column, flared crown rim, domed cap & cross finial
    const body = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.88, 0],
        [0.88, 0.15],
        [0.8, 0.24],
        [0.8, 0.32],
        [0.62, 0.46],
        [0.52, 0.58],
        [0.38, 1.1],
        [0.29, 1.78],
        [0.54, 1.86],
        [0.54, 1.94],
        [0.32, 1.98],
        [0.48, 2.28],
        [0.56, 2.56],
        [0.42, 2.66],
        [0.16, 2.74],
        [0, 2.75],
      ]),
      obsidian.material
    );
    bodyPivot.add(body);

    const crownCollar = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.032, 10, 32), gunmetal.material);
    crownCollar.rotation.x = Math.PI / 2;
    crownCollar.position.y = 1.9;
    bodyPivot.add(crownCollar);

    const rimBand = new THREE.Mesh(new THREE.TorusGeometry(0.55, 0.032, 10, 32), gunmetal.material);
    rimBand.rotation.x = Math.PI / 2;
    rimBand.position.y = 2.56;
    bodyPivot.add(rimBand);

    // Authentic Staunton Cross Pattée finial
    const crossVert = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.52, 0.11), gunmetal.material);
    crossVert.position.y = 3.0;
    bodyPivot.add(crossVert);

    const crossHoriz = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.13, 0.11), gunmetal.material);
    crossHoriz.position.y = 3.06;
    bodyPivot.add(crossHoriz);
  } else {
    // Classic Staunton Queen Boss (commanding scale, multi-tiered collar, 8-point coronet & central orb finial)
    shadowRadius = 1.15;
    const body = new THREE.Mesh(
      createLathe([
        [0, 0],
        [1.02, 0],
        [1.02, 0.18],
        [0.93, 0.28],
        [0.93, 0.38],
        [0.72, 0.54],
        [0.58, 0.7],
        [0.42, 1.3],
        [0.33, 2.02],
        [0.62, 2.1],
        [0.62, 2.18],
        [0.36, 2.24],
        [0.54, 2.58],
        [0.68, 2.86],
        [0.54, 2.92],
        [0.36, 2.82],
        [0.18, 2.96],
        [0, 3.0],
      ]),
      obsidian.material
    );
    bodyPivot.add(body);

    const baseRing = new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.038, 12, 36), inlay.material);
    baseRing.rotation.x = Math.PI / 2;
    baseRing.position.y = 0.22;
    bodyPivot.add(baseRing);

    const neckRing = new THREE.Mesh(new THREE.TorusGeometry(0.6, 0.035, 12, 36), inlay.material);
    neckRing.rotation.x = Math.PI / 2;
    neckRing.position.y = 2.14;
    bodyPivot.add(neckRing);

    const coronetRim = new THREE.Mesh(new THREE.TorusGeometry(0.64, 0.036, 12, 36), gunmetal.material);
    coronetRim.rotation.x = Math.PI / 2;
    coronetRim.position.y = 2.84;
    bodyPivot.add(coronetRim);

    // 8 Classic Staunton Queen Coronet Points + small pearled tips
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const point = new THREE.Mesh(new THREE.ConeGeometry(0.095, 0.28, 10), gunmetal.material);
      point.position.set(Math.cos(ang) * 0.61, 2.98, Math.sin(ang) * 0.61);
      point.rotation.z = -Math.cos(ang) * 0.14;
      point.rotation.x = Math.sin(ang) * 0.14;
      bodyPivot.add(point);

      const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 10), inlay.material);
      pearl.position.set(Math.cos(ang) * 0.63, 3.13, Math.sin(ang) * 0.63);
      bodyPivot.add(pearl);
    }

    // Central Queen dome orb finial
    const queenOrb = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 16), inlay.material);
    queenOrb.position.y = 3.14;
    bodyPivot.add(queenOrb);
  }

  const contactShadow = getContactShadow(shadowRadius);
  contactShadow.name = 'contactShadow';
  root.add(contactShadow);
  enableShadows(root);

  return {
    root,
    bodyPivot,
    uniforms: [obsidian.uniforms, gunmetal.uniforms, inlay.uniforms],
    contactShadow,
  };
}

export function buildArenaEnvironment(
  scene: THREE.Scene,
  boardMaterial: THREE.MeshStandardMaterial,
  voidMaterial: THREE.ShaderMaterial
): { brazierLights: THREE.PointLight[]; boardCollider: THREE.Mesh } {
  const brazierLights: THREE.PointLight[] = [];

  // 1. Main 8x8 Chessboard Top Slab (top surface sits cleanly at y = 0)
  const boardGeo = new THREE.BoxGeometry(BOARD_WORLD_SPAN, 0.6, BOARD_WORLD_SPAN);
  const boardMesh = new THREE.Mesh(boardGeo, boardMaterial);
  boardMesh.position.set(0, -0.3, 0);
  boardMesh.receiveShadow = true;
  scene.add(boardMesh);

  // Invisible flat raycast collider strictly at y = 0 for accurate mouse tile picking
  const colliderGeo = new THREE.PlaneGeometry(BOARD_WORLD_SPAN, BOARD_WORLD_SPAN);
  colliderGeo.rotateX(-Math.PI / 2);
  const colliderMat = new THREE.MeshBasicMaterial({ visible: false });
  const boardCollider = new THREE.Mesh(colliderGeo, colliderMat);
  boardCollider.position.y = 0.005;
  boardCollider.layers.set(1);
  scene.add(boardCollider);

  // 2. Stepped Obsidian Plinth Frame around board
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x12131c,
    roughness: 0.55,
    metalness: 0.35,
  });
  const outerPlinth = new THREE.Mesh(
    new THREE.BoxGeometry(BOARD_WORLD_SPAN + 2.4, 1.4, BOARD_WORLD_SPAN + 2.4),
    frameMat
  );
  outerPlinth.position.set(0, -0.76, 0);
  outerPlinth.receiveShadow = true;
  scene.add(outerPlinth);

  const rimTrimMat = new THREE.MeshStandardMaterial({
    color: 0x574832,
    roughness: 0.32,
    metalness: 0.82,
  });
  const trimBevel = new THREE.Mesh(
    new THREE.BoxGeometry(BOARD_WORLD_SPAN + 0.5, 0.14, BOARD_WORLD_SPAN + 0.5),
    rimTrimMat
  );
  trimBevel.position.set(0, -0.09, 0);
  trimBevel.receiveShadow = true;
  scene.add(trimBevel);

  // 3. Swirling Void Abyss Plane below the floating board
  const voidGeo = new THREE.PlaneGeometry(180, 180);
  voidGeo.rotateX(-Math.PI / 2);
  const voidMesh = new THREE.Mesh(voidGeo, voidMaterial);
  voidMesh.position.y = -2.2;
  scene.add(voidMesh);

  // 4. Four Corner Cathedral Braziers
  const cornerOffset = BOARD_HALF + 0.85;
  const corners: Array<[number, number]> = [
    [-cornerOffset, -cornerOffset],
    [cornerOffset, -cornerOffset],
    [-cornerOffset, cornerOffset],
    [cornerOffset, cornerOffset],
  ];

  const flameMat = new THREE.MeshBasicMaterial({ color: 0xff9a3c });

  corners.forEach(([cx, cz], idx) => {
    const pedestal = new THREE.Mesh(
      createLathe([
        [0, 0],
        [0.72, 0],
        [0.6, 0.25],
        [0.34, 1.15],
        [0.64, 1.5],
        [0.52, 1.62],
        [0, 1.5],
      ]),
      frameMat
    );
    pedestal.position.set(cx, -0.06, cz);
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    scene.add(pedestal);

    const emberCore = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 1), flameMat);
    emberCore.position.set(cx, 1.72, cz);
    scene.add(emberCore);

    if (idx === 0 || idx === 3) {
      const pt = new THREE.PointLight(0xff8438, 18, 28, 1.6);
      pt.position.set(cx, 2.25, cz);
      scene.add(pt);
      brazierLights.push(pt);
    }
  });

  // 5. Distant Ruined Gothic Monolith Pillars encircling the board in the abyss
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x161722,
    roughness: 0.78,
    metalness: 0.14,
  });
  for (let i = 0; i < 10; i++) {
    const ang = (i / 10) * Math.PI * 2 + 0.2;
    const dist = 23 + (i % 3) * 4.5;
    const h = 11 + (i % 4) * 3.5;
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(2.1, h, 2.1), pillarMat);
    pillar.position.set(Math.cos(ang) * dist, h * 0.32 - 3.0, Math.sin(ang) * dist);
    pillar.rotation.y = ang + 0.3;
    pillar.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.04;
    scene.add(pillar);
  }

  return { brazierLights, boardCollider };
}
