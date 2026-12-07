import * as THREE from 'three';
import { BOARD_HALF, BOARD_WORLD_SPAN } from './types';

export interface ChessboardShaderUniforms {
  uTime: { value: number };
  uTileStateMap: { value: THREE.DataTexture };
  uPlayerPos: { value: THREE.Vector3 };
  uBossPhase: { value: number };
  uShaderIntensity: { value: number };
}

export interface PieceShaderUniforms {
  uTime: { value: number };
  uRimColor: { value: THREE.Color };
  uRimIntensity: { value: number };
  uRimPower: { value: number };
  uHitFlash: { value: number };
  uDissolve: { value: number };
  uShaderIntensity: { value: number };
}

const GLSL_NOISE_UTILS = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2D(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * noise2D(p);
    p = rot * p * 2.03 + vec2(17.1, 31.7);
    a *= 0.5;
  }
  return v;
}
`;

export function createChessboardShaderMaterial(
  tileStateTex: THREE.DataTexture,
  uniformsOut: { current: ChessboardShaderUniforms | null }
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.34,
    metalness: 0.16,
    envMapIntensity: 0.9,
  });

  const sharedUniforms: ChessboardShaderUniforms = {
    uTime: { value: 0 },
    uTileStateMap: { value: tileStateTex },
    uPlayerPos: { value: new THREE.Vector3(0, 0, 9.6) },
    uBossPhase: { value: 1.0 },
    uShaderIntensity: { value: 1.0 },
  };
  uniformsOut.current = sharedUniforms;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = sharedUniforms.uTime;
    shader.uniforms.uTileStateMap = sharedUniforms.uTileStateMap;
    shader.uniforms.uPlayerPos = sharedUniforms.uPlayerPos;
    shader.uniforms.uBossPhase = sharedUniforms.uBossPhase;
    shader.uniforms.uShaderIntensity = sharedUniforms.uShaderIntensity;

    shader.vertexShader =
      `varying vec3 vBoardWorldPos;\n` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vBoardWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader =
      `uniform float uTime;
uniform sampler2D uTileStateMap;
uniform vec3 uPlayerPos;
uniform float uBossPhase;
uniform float uShaderIntensity;
varying vec3 vBoardWorldPos;
${GLSL_NOISE_UTILS}
` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 boardUv = (vBoardWorldPos.xz + vec2(${BOARD_HALF.toFixed(2)})) / ${BOARD_WORLD_SPAN.toFixed(2)};
          vec2 gridCoord = boardUv * 8.0;
          vec2 cell = floor(clamp(gridCoord, 0.0, 7.999));
          vec2 cellUv = fract(gridCoord);

          float isLight = mod(cell.x + cell.y, 2.0);
          float marble = fbm2D(vBoardWorldPos.xz * 0.55 + vec2(3.2, -1.7));
          float vein = smoothstep(0.46, 0.54, abs(sin(vBoardWorldPos.x * 0.7 + marble * 5.2)));

          vec3 darkSlate = vec3(0.055, 0.058, 0.075);
          vec3 darkVein = vec3(0.11, 0.105, 0.13);
          vec3 lightStone = vec3(0.42, 0.39, 0.35);
          vec3 lightVein = vec3(0.28, 0.25, 0.22);

          vec3 darkTile = mix(darkSlate, darkVein, vein * 0.65);
          vec3 ivoryTile = mix(lightStone, lightVein, vein * 0.55);
          vec3 tileColor = mix(darkTile, ivoryTile, isLight);

          // Mortar / seam bevel darken
          float edgeDist = min(min(cellUv.x, 1.0 - cellUv.x), min(cellUv.y, 1.0 - cellUv.y));
          float seam = 1.0 - smoothstep(0.0, 0.045, edgeDist);
          tileColor = mix(tileColor, vec3(0.02, 0.02, 0.03), seam * 0.85);

          // Subtle grunge wear
          float wear = fbm2D(vBoardWorldPos.xz * 1.9);
          tileColor *= (0.86 + wear * 0.24);

          diffuseColor.rgb = tileColor;`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec2 eBoardUv = (vBoardWorldPos.xz + vec2(${BOARD_HALF.toFixed(2)})) / ${BOARD_WORLD_SPAN.toFixed(2)};
          vec2 eGrid = eBoardUv * 8.0;
          vec2 eCellUv = fract(eGrid);
          float eEdge = min(min(eCellUv.x, 1.0 - eCellUv.x), min(eCellUv.y, 1.0 - eCellUv.y));

          // Tile state from DataTexture:
          // R = enemy danger telegraph, G = valid orthogonal move / hover,
          // B = valid front-diagonal attack target / hover, A = beam/impact burst
          vec4 tileState = texture2D(uTileStateMap, clamp(eBoardUv, 0.001, 0.999));
          float danger = tileState.r;
          float moveOpt = tileState.g;
          float diagTarget = tileState.b;
          float beamBurst = tileState.a;

          // Subtle abyssal rune seam glow near outer edges or phase 2
          float seamLine = 1.0 - smoothstep(0.0, 0.022, eEdge);
          float borderProximity = smoothstep(0.28, 0.5, max(abs(eBoardUv.x - 0.5), abs(eBoardUv.y - 0.5)));
          vec3 phaseSeamCol = mix(vec3(0.42, 0.26, 0.08), vec3(0.65, 0.10, 0.24), clamp(uBossPhase - 1.0, 0.0, 1.0));
          totalEmissiveRadiance += phaseSeamCol * seamLine * (0.14 + 0.35 * borderProximity) * uShaderIntensity;

          // Pawn soul-warmth aura on the board
          float playerDist = length(vBoardWorldPos.xz - uPlayerPos.xz);
          float lantern = exp(-playerDist * 0.55) * 0.14 * uShaderIntensity;
          totalEmissiveRadiance += vec3(0.95, 0.72, 0.36) * lantern;

          // Valid orthogonal Pawn move square (ivory-gold frame + subtle center pip)
          if (moveOpt > 0.01) {
            float mFrame = (1.0 - smoothstep(0.03, 0.11, eEdge)) * smoothstep(0.01, 0.035, eEdge);
            float centerDist = length(eCellUv - vec2(0.5));
            float centerPip = 1.0 - smoothstep(0.08, 0.14, centerDist);
            float hoverBoost = smoothstep(0.55, 1.0, moveOpt);
            vec3 moveCol = mix(vec3(0.82, 0.72, 0.44), vec3(1.15, 0.96, 0.52), hoverBoost);
            totalEmissiveRadiance += moveCol * (mFrame * 0.58 + centerPip * (0.35 + hoverBoost * 0.45) + hoverBoost * 0.16) * uShaderIntensity;
          }

          // Valid front-diagonal attack target square (amber-crimson target reticle)
          if (diagTarget > 0.01) {
            float tPulse = 0.78 + 0.22 * sin(uTime * 8.0);
            float tRing = 1.0 - smoothstep(0.0, 0.055, abs(length(eCellUv - vec2(0.5)) - 0.34));
            float tBorder = 1.0 - smoothstep(0.02, 0.12, eEdge);
            float hoverBoost = smoothstep(0.6, 1.0, diagTarget);
            vec3 atkCol = mix(vec3(1.0, 0.52, 0.12), vec3(1.35, 0.72, 0.18), hoverBoost);
            totalEmissiveRadiance += atkCol * (tRing * 0.9 + tBorder * 0.55 + hoverBoost * 0.22) * tPulse * uShaderIntensity;
          }

          // Danger telegraph square (pulsing crimson border + diagonal rune cross)
          if (danger > 0.01) {
            float pulse = 0.65 + 0.35 * sin(uTime * 11.0);
            float borderGlow = (1.0 - smoothstep(0.02, 0.14, eEdge));
            float diag1 = 1.0 - smoothstep(0.0, 0.04, abs(eCellUv.x - eCellUv.y));
            float diag2 = 1.0 - smoothstep(0.0, 0.04, abs(eCellUv.x + eCellUv.y - 1.0));
            float crossRune = max(diag1, diag2) * smoothstep(0.18, 0.32, eEdge);
            vec3 warnCol = vec3(1.15, 0.14, 0.12);
            totalEmissiveRadiance += warnCol * danger * (0.28 + borderGlow * 0.9 + crossRune * 0.65) * pulse * uShaderIntensity;
          }

          // Beam / impact burst flash
          if (beamBurst > 0.01) {
            totalEmissiveRadiance += vec3(1.6, 0.35, 0.55) * beamBurst * (0.65 + 0.35 * (1.0 - eEdge)) * uShaderIntensity;
          }`
        );
  };

  return mat;
}

export function createPieceShaderMaterial(options: {
  color: number;
  roughness: number;
  metalness: number;
  rimColor: number;
  rimIntensity?: number;
  rimPower?: number;
  emissive?: number;
  emissiveIntensity?: number;
  shaderIntensityRef: { value: number };
}): { material: THREE.MeshStandardMaterial; uniforms: PieceShaderUniforms } {
  const mat = new THREE.MeshStandardMaterial({
    color: options.color,
    roughness: options.roughness,
    metalness: options.metalness,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    envMapIntensity: 1.05,
  });

  const uniforms: PieceShaderUniforms = {
    uTime: { value: 0 },
    uRimColor: { value: new THREE.Color(options.rimColor) },
    uRimIntensity: { value: options.rimIntensity ?? 0.85 },
    uRimPower: { value: options.rimPower ?? 2.8 },
    uHitFlash: { value: 0 },
    uDissolve: { value: 0 },
    uShaderIntensity: options.shaderIntensityRef,
  };

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uRimColor = uniforms.uRimColor;
    shader.uniforms.uRimIntensity = uniforms.uRimIntensity;
    shader.uniforms.uRimPower = uniforms.uRimPower;
    shader.uniforms.uHitFlash = uniforms.uHitFlash;
    shader.uniforms.uDissolve = uniforms.uDissolve;
    shader.uniforms.uShaderIntensity = uniforms.uShaderIntensity;

    shader.vertexShader =
      `varying vec3 vPieceWorldPos;
varying vec3 vPieceWorldNormal;\n` +
      shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vPieceWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vPieceWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
      );

    shader.fragmentShader =
      `uniform float uTime;
uniform vec3 uRimColor;
uniform float uRimIntensity;
uniform float uRimPower;
uniform float uHitFlash;
uniform float uDissolve;
uniform float uShaderIntensity;
varying vec3 vPieceWorldPos;
varying vec3 vPieceWorldNormal;
${GLSL_NOISE_UTILS}
` +
      shader.fragmentShader
        .replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
          float dissolveNoise = fbm2D(vPieceWorldPos.xz * 2.7 + vec2(vPieceWorldPos.y * 2.1, 0.0));
          if (uDissolve > 0.001 && dissolveNoise < uDissolve) {
            discard;
          }`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          vec3 viewDirW = normalize(cameraPosition - vPieceWorldPos);
          float ndotv = clamp(dot(normalize(vPieceWorldNormal), viewDirW), 0.0, 1.0);
          float fresnel = pow(1.0 - ndotv, uRimPower);
          float rimPulse = 0.88 + 0.12 * sin(uTime * 3.2 + vPieceWorldPos.y * 2.0);
          totalEmissiveRadiance += uRimColor * fresnel * uRimIntensity * rimPulse * uShaderIntensity;

          // Impact hit flash
          totalEmissiveRadiance += vec3(1.5, 1.35, 1.1) * uHitFlash;

          // Burning ash dissolve edge
          if (uDissolve > 0.001) {
            float edgeBand = 1.0 - smoothstep(uDissolve, uDissolve + 0.14, dissolveNoise);
            totalEmissiveRadiance += vec3(1.9, 0.45, 0.08) * edgeBand * 2.2;
          }`
        );
  };

  return { material: mat, uniforms };
}

export function createVoidAbyssShaderMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBossPhase: { value: 1.0 },
      uShaderIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBossPhase;
      uniform float uShaderIntensity;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      ${GLSL_NOISE_UTILS}

      void main() {
        float dist = length(vWorldPos.xz);
        vec2 p = vWorldPos.xz * 0.09;
        float n1 = fbm2D(p + vec2(uTime * 0.06, -uTime * 0.04));
        float n2 = fbm2D(p * 2.1 - vec2(uTime * 0.09, uTime * 0.05) + n1);

        vec3 deepVoid = vec3(0.02, 0.022, 0.035);
        vec3 ashFog = mix(vec3(0.08, 0.07, 0.10), vec3(0.14, 0.04, 0.08), clamp(uBossPhase - 1.0, 0.0, 1.0));
        vec3 emberCrack = mix(vec3(0.72, 0.28, 0.08), vec3(0.92, 0.16, 0.34), clamp(uBossPhase - 1.0, 0.0, 1.0));

        float crack = smoothstep(0.62, 0.78, n2);
        vec3 col = mix(deepVoid, ashFog, n1 * 0.7);
        col += emberCrack * crack * 0.55 * uShaderIntensity;

        // Fade smoothly into distant horizon fog
        float fade = 1.0 - smoothstep(22.0, 75.0, dist);
        col = mix(vec3(0.035, 0.035, 0.05), col, fade);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: true,
  });
}

export function createSlashArcMaterial(colorHex = 0xffd788): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
      uOpacity: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;

      void main() {
        // vUv.x runs along arc, vUv.y runs inner->outer radius
        float trail = smoothstep(0.0, 0.35, vUv.x) * (1.0 - smoothstep(0.65, 1.0, vUv.x));
        float radial = smoothstep(0.0, 0.55, vUv.y) * (1.0 - smoothstep(0.88, 1.0, vUv.y));
        float sweepMask = smoothstep(uProgress - 0.55, uProgress, vUv.x) * (1.0 - smoothstep(uProgress, uProgress + 0.12, vUv.x));
        float alpha = trail * radial * sweepMask * uOpacity;
        if (alpha < 0.01) discard;
        vec3 finalCol = mix(uColor, vec3(1.0, 0.98, 0.9), radial * 0.7);
        gl_FragColor = vec4(finalCol * 1.4, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createShockwaveRingMaterial(colorHex = 0xe11d48): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uColor: { value: new THREE.Color(colorHex) },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform vec3 uColor;
      varying vec2 vUv;

      void main() {
        vec2 centered = vUv * 2.0 - 1.0;
        float r = length(centered);
        float ringRadius = uProgress;
        float thickness = 0.11 * (1.0 - uProgress * 0.4);
        float ring = 1.0 - smoothstep(0.0, thickness, abs(r - ringRadius));
        float fade = (1.0 - uProgress) * step(r, 1.0);
        float alpha = ring * fade;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(uColor * 1.8, alpha * 0.95);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createEmberParticleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uBossPhase: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      attribute float aScale;
      attribute float aPhase;
      uniform float uTime;
      varying float vAlpha;
      varying float vPhase;

      void main() {
        vPhase = aPhase;
        vec3 pos = position;
        pos.y = mod(pos.y + uTime * (0.55 + aScale * 0.35), 14.0) - 1.5;
        pos.x += sin(uTime * 0.8 + aPhase * 6.28) * 0.45;
        pos.z += cos(uTime * 0.7 + aPhase * 6.28) * 0.45;

        float heightFade = smoothstep(-1.5, 1.5, pos.y) * (1.0 - smoothstep(9.0, 12.5, pos.y));
        vAlpha = heightFade * (0.55 + 0.45 * sin(uTime * 2.5 + aPhase * 12.0));

        vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
        gl_PointSize = (28.0 * aScale) / max(1.0, -mvPosition.z);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uBossPhase;
      varying float vAlpha;
      varying float vPhase;

      void main() {
        float d = length(gl_PointCoord - vec2(0.5));
        if (d > 0.5) discard;
        float soft = pow(1.0 - d * 2.0, 2.0);
        vec3 goldEmber = vec3(1.0, 0.58, 0.18);
        vec3 crimsonEmber = vec3(1.0, 0.2, 0.42);
        vec3 col = mix(goldEmber, crimsonEmber, clamp(uBossPhase - 1.0, 0.0, 1.0) * 0.7 + fract(vPhase * 3.1) * 0.3);
        gl_FragColor = vec4(col * 1.4, soft * vAlpha * 0.85);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * 3D Tile Telegraph Decal Shader:
 * Draws an outer danger square, arcane corner brackets, a shrinking countdown ring
 * that converges at impact (progress -> 1.0), and a golden parry-window flash when parryable.
 */
export function createTileTelegraphMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uProgress: { value: 0 },
      uParryFlash: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uProgress;
      uniform float uParryFlash;
      uniform float uTime;
      varying vec2 vUv;

      void main() {
        vec2 p = vUv * 2.0 - 1.0; // -1..1 across square
        float boxDist = max(abs(p.x), abs(p.y));
        float rad = length(p);

        // Outer square frame
        float outerFrame = smoothstep(0.84, 0.91, boxDist) * (1.0 - smoothstep(0.95, 1.0, boxDist));

        // Inner fill pulse
        float fill = (1.0 - smoothstep(0.0, 0.94, boxDist)) * (0.14 + 0.24 * uProgress);

        // Converging countdown square/ring: shrinks from outer border (0.94) toward center, or expands inner fill to edge
        float targetBox = mix(0.92, 0.16, 1.0 - uProgress);
        float convergeRing = 1.0 - smoothstep(0.0, 0.065, abs(boxDist - targetBox));

        // Center target crosshair diamond
        float diamond = abs(p.x) + abs(p.y);
        float centerSigil = (1.0 - smoothstep(0.0, 0.045, abs(diamond - 0.36))) * 0.85;

        vec3 crimson = vec3(1.1, 0.12, 0.18);
        vec3 ember = vec3(1.45, 0.42, 0.15);
        vec3 parryGold = vec3(1.75, 1.35, 0.35);

        vec3 col = mix(crimson, ember, uProgress * 0.65);
        col = mix(col, parryGold, clamp(uParryFlash, 0.0, 1.0));

        float intensity = outerFrame * 1.15 + convergeRing * (0.85 + 0.5 * uProgress) + centerSigil * (0.55 + 0.45 * uProgress) + fill;
        float alpha = clamp(intensity * (0.72 + 0.28 * sin(uTime * 14.0) * 0.25), 0.0, 0.96);
        if (alpha < 0.015) discard;

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/**
 * Radiant Parry / Guard Ward Barrier Shader mounted in front of the Player Pawn.
 * uMode: 1.0 = Gold Parry Active, 0.0 = Cool Steel Guard Active
 */
export function createParryWardMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uMode: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uMode;
      varying vec2 vUv;

      void main() {
        vec2 c = vUv * 2.0 - 1.0;
        float r = length(c);
        float rim = 1.0 - smoothstep(0.0, 0.12, abs(r - 0.82));
        float innerHex = (1.0 - smoothstep(0.0, 0.86, r)) * (0.28 + 0.16 * sin(c.y * 12.0 - uTime * 10.0));
        float crossArc = (1.0 - smoothstep(0.0, 0.08, abs(r - 0.48))) * 0.65;

        vec3 guardCol = vec3(0.55, 0.78, 1.15);
        vec3 parryCol = vec3(1.85, 1.38, 0.42);
        vec3 col = mix(guardCol, parryCol, uMode);

        float alpha = (rim * 1.2 + crossArc * uMode + innerHex) * uOpacity;
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

