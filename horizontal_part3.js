/* =========================================================
   NEON HORIZON 3D — PART 3: VEHICLES, HUMANS & NEON VFX
   ========================================================= */
window.NH = window.NH || {};

(function (NH) {
  'use strict';

  NH.VEHICLE_SPECS = [
    // --- 4 BIKES ---
    {
      id: 'neon-r1', kind: 'bike', name: 'NEON-R1', tag: 'Cyber Superbike',
      desc: 'Razor-sharp handling with dual plasma wheel rings.',
      color: 0x0c1328, neon: 0x00f3ff, neon2: 0xff00aa,
      topSpeed: 74, accel: 46, handling: 2.95, drift: 0.90, jumpBoost: 1.05,
      spawn: { x: -12, z: -12, rotY: Math.PI * 0.25 }, lightTrail: false
    },
    {
      id: 'akira-v9', kind: 'bike', name: 'AKIRA-V9', tag: 'Neo-Tokyo Cruiser',
      desc: 'Low-slung crimson icon with oversized nitro thrusters.',
      color: 0xcc0a26, neon: 0xff3b00, neon2: 0xffd700,
      topSpeed: 78, accel: 48, handling: 2.6, drift: 0.87, jumpBoost: 1.0,
      spawn: { x: 12, z: -12, rotY: -Math.PI * 0.25 }, lightTrail: false
    },
    {
      id: 'pulse-zero', kind: 'bike', name: 'PULSE-ZERO', tag: 'Tron Lightcycle',
      desc: 'Aerodynamic grid runner leaving a glowing energy ribbon.',
      color: 0x080c1a, neon: 0x00c8ff, neon2: 0xffffff,
      topSpeed: 82, accel: 52, handling: 2.85, drift: 0.92, jumpBoost: 1.0,
      spawn: { x: -12, z: 12, rotY: Math.PI * 0.75 }, lightTrail: true
    },
    {
      id: 'vortex-mx', kind: 'bike', name: 'VORTEX-MX', tag: 'Cyber Scrambler',
      desc: 'High-torque stunt dirtbike built for massive ramp air.',
      color: 0x162614, neon: 0x39ff14, neon2: 0xeeff00,
      topSpeed: 68, accel: 56, handling: 3.3, drift: 0.84, jumpBoost: 1.38,
      spawn: { x: 12, z: 12, rotY: -Math.PI * 0.75 }, lightTrail: false
    },
    // --- 4 HERO CARS ---
    {
      id: 'hyperion-gt', kind: 'car', name: 'HYPERION GT', tag: 'Cyber Hypercar',
      desc: 'Top-speed neon wedge with huge aero wing & quad exhaust.',
      color: 0x1a0b36, neon: 0x00f3ff, neon2: 0xb400ff,
      topSpeed: 84, accel: 44, handling: 2.35, drift: 0.88, jumpBoost: 1.0,
      spawn: { x: 0, z: -17, rotY: 0 }, style: 'super'
    },
    {
      id: 'drift-86', kind: 'car', name: 'DRIFT-86', tag: 'JDM Street Tuner',
      desc: 'Tail-happy neon drift machine built for street combos.',
      color: 0xf4f7ff, neon: 0xff00aa, neon2: 0x00f3ff,
      topSpeed: 72, accel: 43, handling: 2.75, drift: 0.76, jumpBoost: 1.02,
      spawn: { x: 0, z: 17, rotY: Math.PI }, style: 'tuner'
    },
    {
      id: 'enforcer-9', kind: 'car', name: 'ENFORCER-9', tag: 'Cyber Police',
      desc: 'Armored interceptor with live flashing strobe lightbar.',
      color: 0x0a0d16, neon: 0x0099ff, neon2: 0xff1144,
      topSpeed: 79, accel: 46, handling: 2.45, drift: 0.86, jumpBoost: 1.0,
      spawn: { x: -17, z: 0, rotY: Math.PI / 2 }, style: 'police'
    },
    {
      id: 'titan-x', kind: 'car', name: 'TITAN-X', tag: 'Cyber Truck',
      desc: 'Angular heavy-duty electric beast with full LED visor.',
      color: 0x3b4458, neon: 0x39ff14, neon2: 0x00f3ff,
      topSpeed: 69, accel: 40, handling: 2.15, drift: 0.90, jumpBoost: 1.12,
      spawn: { x: 17, z: 0, rotY: -Math.PI / 2 }, style: 'truck'
    }
  ];

  const Entities = {
    vehicles: [],
    pedestrians: [],
    sparks: [],
    trails: [],
    playerAvatar: null,
    rainPoints: null,
    rainGeo: null,
    rainCount: 750,
    rainEnabled: false,
    sparkGeo: null,
    trailGeo: null,

    player: {
      x: 0, y: 0.36, z: 7,
      vx: 0, vy: 0, vz: 0,
      rotY: Math.PI,
      grounded: true,
      walkPhase: 0,
      vehicle: null,
      nitro: 100,
      credits: 0,
      score: 0,
      orbsFound: 0,
      driftAccum: 0
    },

    init() {
      this.sparkGeo = new THREE.BoxGeometry(0.14, 0.14, 0.4);
      this.trailGeo = new THREE.PlaneGeometry(0.32, 1.5);

      this.playerAvatar = this.createHumanMesh(0x111936, 0x00f3ff);
      this.playerAvatar.root.position.set(this.player.x, this.player.y, this.player.z);
      NH.Gfx.scene.add(this.playerAvatar.root);

      this.spawnVehicles();
      this.spawnPedestrians();
      this.initRain();
    },

    createRiderAvatar(neonHex) {
      const g = new THREE.Group();
      const suit = new THREE.MeshStandardMaterial({ color: 0x0b0e1e, roughness: 0.5 });
      const glow = new THREE.MeshBasicMaterial({ color: neonHex });
      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.28), suit);
      torso.position.set(0, 0.34, 0.08); torso.rotation.x = 0.45; g.add(torso);
      const spine = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.44, 0.06), glow);
      spine.position.set(0, 0.38, -0.06); spine.rotation.x = 0.45; g.add(spine);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 10), suit);
      head.position.set(0, 0.72, 0.24); g.add(head);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.09, 0.14), glow);
      visor.position.set(0, 0.72, 0.37); g.add(visor);
      return g;
    },

    createBikeMesh(spec) {
      const Gfx = NH.Gfx;
      const root = new THREE.Group();
      const tiltGroup = new THREE.Group();
      root.add(tiltGroup);

      const bodyMat = new THREE.MeshStandardMaterial({ color: spec.color, metalness: 0.7, roughness: 0.22 });
      const neonMat = new THREE.MeshBasicMaterial({ color: spec.neon });
      const neon2Mat = new THREE.MeshBasicMaterial({ color: spec.neon2 });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x0c0c12, roughness: 0.85 });

      const wheelR = spec.id === 'vortex-mx' ? 0.52 : 0.48;
      const wheels = [];
      [1.15, -1.12].forEach(wz => {
        const wGroup = new THREE.Group();
        wGroup.position.set(0, wheelR, wz);
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, 0.34, 16), tireMat);
        tire.rotation.z = Math.PI / 2;
        wGroup.add(tire);
        [-0.18, 0.18].forEach(sx => {
          const rim = new THREE.Mesh(new THREE.TorusGeometry(wheelR * 0.72, 0.055, 8, 20), neonMat);
          rim.rotation.y = Math.PI / 2; rim.position.x = sx;
          wGroup.add(rim);
        });
        tiltGroup.add(wGroup);
        wheels.push(wGroup);
      });

      const chassis = new THREE.Mesh(
        new THREE.BoxGeometry(0.56, 0.58, spec.id === 'akira-v9' ? 2.1 : 1.75),
        bodyMat
      );
      chassis.position.set(0, 0.82, -0.05);
      tiltGroup.add(chassis);

      const cowl = new THREE.Mesh(
        new THREE.BoxGeometry(0.58, 0.44, 0.95),
        spec.id === 'pulse-zero'
          ? new THREE.MeshStandardMaterial({ color: 0x050914, metalness: 0.9, roughness: 0.1 })
          : bodyMat
      );
      cowl.position.set(0, 1.15, 0.55); cowl.rotation.x = 0.42;
      tiltGroup.add(cowl);

      [-0.31, 0.31].forEach(sx => {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.1, 1.65), neonMat);
        strip.position.set(sx, 0.88, 0.05);
        tiltGroup.add(strip);
      });

      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 8), neon2Mat);
      bar.rotation.z = Math.PI / 2; bar.position.set(0, 1.24, 0.62);
      tiltGroup.add(bar);

      const head = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 0.1), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      head.position.set(0, 1.08, 1.05); tiltGroup.add(head);
      const headGlow = Gfx.makeGlowSprite(Gfx.textures.glowCyan, 2.4);
      headGlow.position.set(0, 1.08, 1.2); tiltGroup.add(headGlow);

      const tail = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.1), new THREE.MeshBasicMaterial({ color: 0xff0044 }));
      tail.position.set(0, 0.95, -1.1); tiltGroup.add(tail);

      const flame = new THREE.Mesh(
        new THREE.ConeGeometry(0.2, 1.35, 8),
        new THREE.MeshBasicMaterial({ color: spec.neon2, transparent: true, opacity: 0.9 })
      );
      flame.rotation.x = -Math.PI / 2; flame.position.set(0, 0.65, -1.75); flame.visible = false;
      tiltGroup.add(flame);

      const under = new THREE.Mesh(
        new THREE.PlaneGeometry(1.9, 3.3),
        new THREE.MeshBasicMaterial({
          map: Gfx.textures.glowCyan, color: spec.neon,
          blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.72
        })
      );
      under.rotation.x = -Math.PI / 2; under.position.y = 0.07;
      root.add(under);

      const rider = this.createRiderAvatar(spec.neon);
      rider.position.set(0, 1.06, -0.15); rider.visible = false;
      tiltGroup.add(rider);

      return { root, tiltGroup, wheels, flame, tail, rider, strobe: null };
    },

    createCarMesh(spec) {
      const Gfx = NH.Gfx;
      const root = new THREE.Group();
      const tiltGroup = new THREE.Group();
      root.add(tiltGroup);

      const bodyMat = new THREE.MeshStandardMaterial({ color: spec.color, metalness: 0.72, roughness: 0.22 });
      const glassMat = new THREE.MeshStandardMaterial({ color: 0x060b1d, metalness: 0.95, roughness: 0.08 });
      const neonMat = new THREE.MeshBasicMaterial({ color: spec.neon });
      const neon2Mat = new THREE.MeshBasicMaterial({ color: spec.neon2 });
      const tireMat = new THREE.MeshStandardMaterial({ color: 0x0b0c12, roughness: 0.85 });

      const isTruck = spec.style === 'truck';
      const len = isTruck ? 4.8 : 4.45;
      const wid = isTruck ? 2.15 : 2.02;
      const baseH = isTruck ? 0.78 : 0.58;

      const lower = new THREE.Mesh(new THREE.BoxGeometry(wid, baseH, len), bodyMat);
      lower.position.set(0, 0.46 + baseH / 2, 0);
      tiltGroup.add(lower);

      const cab = new THREE.Mesh(
        new THREE.BoxGeometry(wid * 0.84, isTruck ? 0.68 : 0.52, len * 0.52),
        glassMat
      );
      cab.position.set(0, 0.46 + baseH + (isTruck ? 0.3 : 0.22), -0.2);
      tiltGroup.add(cab);

      [-wid / 2 - 0.02, wid / 2 + 0.02].forEach(sx => {
        const trim = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.09, len * 0.92), neonMat);
        trim.position.set(sx, 0.62, 0);
        tiltGroup.add(trim);
      });

      if (spec.style === 'super' || spec.style === 'tuner') {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.96, 0.08, 0.36), bodyMat);
        wing.position.set(0, 1.38, -len / 2 + 0.25); tiltGroup.add(wing);
        const wingNeon = new THREE.Mesh(new THREE.BoxGeometry(wid * 0.98, 0.05, 0.06), neon2Mat);
        wingNeon.position.set(0, 1.42, -len / 2 + 0.08); tiltGroup.add(wingNeon);
        [-0.65, 0.65].forEach(px => {
          const strut = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.16), bodyMat);
          strut.position.set(px, 1.18, -len / 2 + 0.25); tiltGroup.add(strut);
        });
      }

      let strobe = null;
      if (spec.style === 'police') {
        strobe = new THREE.Group();
        strobe.position.set(0, 1.66, -0.1);
        const redBar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.26), new THREE.MeshBasicMaterial({ color: 0xff1144 }));
        redBar.position.x = -0.32;
        const blueBar = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.26), new THREE.MeshBasicMaterial({ color: 0x00b7ff }));
        blueBar.position.x = 0.32;
        const rSp = Gfx.makeGlowSprite(Gfx.textures.glowRed, 3.2); rSp.position.x = -0.38;
        const bSp = Gfx.makeGlowSprite(Gfx.textures.glowCyan, 3.2); bSp.position.x = 0.38;
        strobe.add(redBar, blueBar, rSp, bSp);
        strobe.userData = { rSp, bSp };
        tiltGroup.add(strobe);
      }

      const headBar = new THREE.Mesh(
        new THREE.BoxGeometry(isTruck ? wid * 0.92 : wid * 0.78, 0.13, 0.08),
        new THREE.MeshBasicMaterial({ color: 0xeaffff })
      );
      headBar.position.set(0, 0.84, len / 2 + 0.02); tiltGroup.add(headBar);
      [-0.68, 0.68].forEach(hx => {
        const hg = Gfx.makeGlowSprite(Gfx.textures.glowCyan, 2.5);
        hg.position.set(hx, 0.84, len / 2 + 0.2); tiltGroup.add(hg);
      });

      const tail = new THREE.Mesh(
        new THREE.BoxGeometry(wid * 0.86, 0.14, 0.08),
        new THREE.MeshBasicMaterial({ color: 0xff0044 })
      );
      tail.position.set(0, 0.88, -len / 2 - 0.02); tiltGroup.add(tail);

      const wheels = [];
      const wRad = isTruck ? 0.5 : 0.43;
      [
        [-wid / 2 - 0.04, wRad, len * 0.32],
        [wid / 2 + 0.04, wRad, len * 0.32],
        [-wid / 2 - 0.04, wRad, -len * 0.32],
        [wid / 2 + 0.04, wRad, -len * 0.32]
      ].forEach(([wx, wy, wz]) => {
        const wg = new THREE.Group();
        wg.position.set(wx, wy, wz);
        const tire = new THREE.Mesh(new THREE.CylinderGeometry(wRad, wRad, 0.34, 14), tireMat);
        tire.rotation.z = Math.PI / 2; wg.add(tire);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(wRad * 0.65, 0.05, 8, 16), neonMat);
        rim.rotation.y = Math.PI / 2; rim.position.x = wx > 0 ? 0.18 : -0.18;
        wg.add(rim);
        tiltGroup.add(wg);
        wheels.push(wg);
      });

      const flame = new THREE.Group();
      [-0.45, 0.45].forEach(fx => {
        const fc = new THREE.Mesh(
          new THREE.ConeGeometry(0.18, 1.5, 8),
          new THREE.MeshBasicMaterial({ color: spec.neon, transparent: true, opacity: 0.9 })
        );
        fc.rotation.x = -Math.PI / 2; fc.position.set(fx, 0.56, -len / 2 - 0.72);
        flame.add(fc);
      });
      flame.visible = false;
      tiltGroup.add(flame);

      const under = new THREE.Mesh(
        new THREE.PlaneGeometry(wid + 1.5, len + 1.6),
        new THREE.MeshBasicMaterial({
          map: Gfx.textures.glowCyan, color: spec.neon,
          blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.75
        })
      );
      under.rotation.x = -Math.PI / 2; under.position.y = 0.06;
      root.add(under);

      return { root, tiltGroup, wheels, flame, tail, rider: null, strobe };
    },

    spawnVehicles() {
      const scene = NH.Gfx.scene;
      NH.VEHICLE_SPECS.forEach((spec, idx) => {
        const built = spec.kind === 'bike' ? this.createBikeMesh(spec) : this.createCarMesh(spec);
        built.root.position.set(spec.spawn.x, 0, spec.spawn.z);
        built.root.rotation.y = spec.spawn.rotY;
        scene.add(built.root);
        this.vehicles.push({
          index: idx, spec,
          mesh: built.root, tiltGroup: built.tiltGroup, wheels: built.wheels,
          flame: built.flame, tail: built.tail, rider: built.rider, strobe: built.strobe,
          x: spec.spawn.x, y: 0, z: spec.spawn.z,
          vx: 0, vy: 0, vz: 0, rotY: spec.spawn.rotY,
          speed: 0, grounded: true, airTime: 0,
          radius: spec.kind === 'bike' ? 1.15 : 1.75,
          isAI: false, aiTurnCooldown: 0
        });
      });

      // 4 Cruising AI Traffic Cars (Hijackable!)
      const trafficDefs = [
        { x: 36.5, z: -80, rotY: 0, neon: 0x00f3ff, color: 0x162238, name: 'CYBER CAB-01' },
        { x: -36.5, z: 75, rotY: Math.PI, neon: 0xffd700, color: 0x2a1f0a, name: 'NEO TAXI-02' },
        { x: -85, z: 36.5, rotY: Math.PI / 2, neon: 0xff00aa, color: 0x260c24, name: 'STREET SEDAN-03' },
        { x: 85, z: -36.5, rotY: -Math.PI / 2, neon: 0x39ff14, color: 0x0f2618, name: 'PULSE COUPE-04' }
      ];
      trafficDefs.forEach((td, i) => {
        const spec = {
          id: 'traffic-' + i, kind: 'car', name: td.name, tag: 'City Traffic',
          desc: 'Autonomous street cruiser.', color: td.color, neon: td.neon, neon2: 0xffffff,
          topSpeed: 64, accel: 36, handling: 2.3, drift: 0.87, jumpBoost: 1.0, style: 'tuner'
        };
        const built = this.createCarMesh(spec);
        built.root.position.set(td.x, 0, td.z);
        built.root.rotation.y = td.rotY;
        scene.add(built.root);
        this.vehicles.push({
          index: this.vehicles.length, spec,
          mesh: built.root, tiltGroup: built.tiltGroup, wheels: built.wheels,
          flame: built.flame, tail: built.tail, rider: null, strobe: null,
          x: td.x, y: 0, z: td.z, vx: 0, vy: 0, vz: 0, rotY: td.rotY,
          speed: 14, grounded: true, airTime: 0, radius: 1.75,
          isAI: true, aiTurnCooldown: 0
        });
      });
    },

    createHumanMesh(jacketColor, neonColor) {
      const root = new THREE.Group();
      const bodyMat = new THREE.MeshStandardMaterial({ color: jacketColor, roughness: 0.55 });
      const pantsMat = new THREE.MeshStandardMaterial({ color: 0x101424, roughness: 0.7 });
      const skinMat = new THREE.MeshStandardMaterial({ color: 0xd8a484, roughness: 0.65 });
      const neonMat = new THREE.MeshBasicMaterial({ color: neonColor });

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.62, 0.26), bodyMat);
      torso.position.y = 1.15; root.add(torso);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.08, 0.28), neonMat);
      stripe.position.y = 1.24; root.add(stripe);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 10), skinMat);
      head.position.y = 1.66; root.add(head);
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.14), neonMat);
      visor.position.set(0, 1.68, 0.14); root.add(visor);

      function makeLimb(w, h, d, mat, px, py) {
        const pivot = new THREE.Group();
        pivot.position.set(px, py, 0);
        const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        m.position.y = -h / 2;
        pivot.add(m);
        root.add(pivot);
        return pivot;
      }
      const leftLeg  = makeLimb(0.17, 0.78, 0.18, pantsMat, -0.13, 0.84);
      const rightLeg = makeLimb(0.17, 0.78, 0.18, pantsMat,  0.13, 0.84);
      const leftArm  = makeLimb(0.14, 0.58, 0.15, bodyMat,  -0.32, 1.42);
      const rightArm = makeLimb(0.14, 0.58, 0.15, bodyMat,   0.32, 1.42);

      return { root, leftLeg, rightLeg, leftArm, rightArm };
    },

    spawnPedestrians() {
      const scene = NH.Gfx.scene;
      const jacketColors = [0x1a1438, 0x281028, 0x0d2630, 0x1e2433, 0x33141c];
      const neonColors   = [0x00f3ff, 0xff00aa, 0x39ff14, 0xffd700, 0xaa44ff];
      const sidewalkLines = [];
      NH.World.activeRoadLines.forEach(r => { sidewalkLines.push(r - 11.4, r + 11.4); });

      for (let i = 0; i < 40; i++) {
        const hum = this.createHumanMesh(jacketColors[i % jacketColors.length], neonColors[i % neonColors.length]);
        const axis = i % 2;
        const line = sidewalkLines[i % sidewalkLines.length];
        const posAlong = ((i * 29) % 280) - 140;
        const dir = (i % 4 < 2) ? 1 : -1;
        const px = axis === 0 ? line : posAlong;
        const pz = axis === 0 ? posAlong : line;

        hum.root.position.set(px, 0.18, pz);
        scene.add(hum.root);
        this.pedestrians.push({
          mesh: hum.root, limbs: hum,
          x: px, z: pz, vx: 0, vz: 0, axis, dir,
          rotY: axis === 0 ? (dir > 0 ? 0 : Math.PI) : (dir > 0 ? Math.PI / 2 : -Math.PI / 2),
          speed: 2.3 + Math.random() * 1.6,
          phase: Math.random() * Math.PI * 2,
          panicTimer: 0, knockVx: 0, knockVz: 0, tumble: 0
        });
      }
    },

    spawnSparks(x, y, z, colorHex = 0x00f3ff, count = 10) {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      for (let i = 0; i < count; i++) {
        const m = new THREE.Mesh(this.sparkGeo, mat);
        m.position.set(x, y, z);
        NH.Gfx.scene.add(m);
        this.sparks.push({
          mesh: m,
          vx: (Math.random() - 0.5) * 14,
          vy: 3 + Math.random() * 8,
          vz: (Math.random() - 0.5) * 14,
          life: 0.35 + Math.random() * 0.35
        });
      }
    },

    addTrailSegment(x, y, z, rotY, colorHex, heightMode = false) {
      const mat = new THREE.MeshBasicMaterial({
        color: colorHex, transparent: true, opacity: 0.78, side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending, depthWrite: false
      });
      const m = new THREE.Mesh(heightMode ? new THREE.BoxGeometry(0.12, 0.95, 1.6) : this.trailGeo, mat);
      if (heightMode) {
        m.position.set(x, y + 0.55, z); m.rotation.y = rotY;
      } else {
        m.position.set(x, y + 0.08, z); m.rotation.x = -Math.PI / 2; m.rotation.z = -rotY;
      }
      NH.Gfx.scene.add(m);
      this.trails.push({ mesh: m, mat, life: heightMode ? 1.8 : 1.1, maxLife: heightMode ? 1.8 : 1.1 });
    },

    initRain() {
      this.rainGeo = new THREE.BufferGeometry();
      const pos = new Float32Array(this.rainCount * 3);
      for (let i = 0; i < this.rainCount; i++) {
        pos[i * 3]     = (Math.random() - 0.5) * 105;
        pos[i * 3 + 1] = Math.random() * 44;
        pos[i * 3 + 2] = (Math.random() - 0.5) * 105;
      }
      this.rainGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      this.rainPoints = new THREE.Points(
        this.rainGeo,
        new THREE.PointsMaterial({ color: 0x66e8ff, size: 0.34, transparent: true, opacity: 0.65, blending: THREE.AdditiveBlending })
      );
      this.rainPoints.visible = false;
      NH.Gfx.scene.add(this.rainPoints);
    },

    toggleRain() {
      this.rainEnabled = !this.rainEnabled;
      this.rainPoints.visible = this.rainEnabled;
      NH.Gfx.scene.fog.density = this.rainEnabled ? 0.0062 : 0.0044;
      return this.rainEnabled;
    }
  };

  NH.Entities = Entities;
})(window.NH);
