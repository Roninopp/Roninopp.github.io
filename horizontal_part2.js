/* =========================================================
   NEON HORIZON 3D — PART 2: AUDIO, GFX ENGINE & OPEN WORLD
   ========================================================= */
window.NH = window.NH || {};

(function (NH) {
  'use strict';

  // ---------------------------------------------------------
  // 1. PROCEDURAL WEB AUDIO ENGINE
  // ---------------------------------------------------------
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.engineOsc = null;
      this.engineSub = null;
      this.engineGain = null;
      this.engineFilter = null;
      this.noiseFilter = null;
      this.noiseGain = null;
      this.musicEnabled = true;
      this.step = 0;
      this.initialized = false;
    }

    init() {
      if (this.initialized) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.34;
      this.master.connect(this.ctx.destination);

      this.engineOsc = this.ctx.createOscillator();
      this.engineSub = this.ctx.createOscillator();
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineGain = this.ctx.createGain();

      this.engineOsc.type = 'sawtooth';
      this.engineSub.type = 'triangle';
      this.engineOsc.frequency.value = 55;
      this.engineSub.frequency.value = 27.5;
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 240;
      this.engineGain.gain.value = 0.0001;

      this.engineOsc.connect(this.engineFilter);
      this.engineSub.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.master);
      this.engineOsc.start();
      this.engineSub.start();

      // Drift & Nitro noise generator
      const bufSize = this.ctx.sampleRate * 1.2;
      const buffer = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
      const noise = this.ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      this.noiseFilter = this.ctx.createBiquadFilter();
      this.noiseFilter.type = 'bandpass';
      this.noiseFilter.frequency.value = 950;
      this.noiseGain = this.ctx.createGain();
      this.noiseGain.gain.value = 0.0001;
      noise.connect(this.noiseFilter);
      this.noiseFilter.connect(this.noiseGain);
      this.noiseGain.connect(this.master);
      noise.start();

      this.initialized = true;
      this.startSynthwave();
    }

    resume() {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    }

    updateEngine(active, isBike, speedRatio, nitro, drifting) {
      if (!this.initialized || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      if (!active) {
        this.engineGain.gain.setTargetAtTime(0.0001, now, 0.08);
        this.noiseGain.gain.setTargetAtTime(0.0001, now, 0.08);
        return;
      }
      const base = isBike ? 76 : 46;
      const span = isBike ? 220 : 135;
      const freq = base + speedRatio * span + (nitro ? 55 : 0);
      this.engineOsc.type = isBike ? 'sawtooth' : 'square';
      this.engineOsc.frequency.setTargetAtTime(freq, now, 0.05);
      this.engineSub.frequency.setTargetAtTime(freq * 0.5, now, 0.05);
      this.engineFilter.frequency.setTargetAtTime(220 + speedRatio * 1400 + (nitro ? 900 : 0), now, 0.06);
      this.engineGain.gain.setTargetAtTime(0.07 + speedRatio * 0.08, now, 0.06);

      if (nitro) {
        this.noiseFilter.frequency.setTargetAtTime(420, now, 0.05);
        this.noiseGain.gain.setTargetAtTime(0.11, now, 0.05);
      } else if (drifting && speedRatio > 0.18) {
        this.noiseFilter.frequency.setTargetAtTime(1650, now, 0.05);
        this.noiseGain.gain.setTargetAtTime(0.075, now, 0.05);
      } else {
        this.noiseGain.gain.setTargetAtTime(0.0001, now, 0.08);
      }
    }

    playTone(freq, dur, type = 'sine', vol = 0.14, slideTo = null) {
      if (!this.initialized || this.ctx.state !== 'running') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    playOrb() {
      this.playTone(660, 0.12, 'triangle', 0.18, 990);
      setTimeout(() => this.playTone(990, 0.18, 'sine', 0.16, 1320), 65);
    }

    playCrash(intensity = 1) {
      this.playTone(115, 0.22, 'sawtooth', Math.min(0.24, 0.09 * intensity), 28);
    }

    playHorn(isBike) {
      if (isBike) {
        this.playTone(540, 0.16, 'sawtooth', 0.14, 535);
      } else {
        this.playTone(320, 0.25, 'sawtooth', 0.12);
        this.playTone(402, 0.25, 'sawtooth', 0.11);
      }
    }

    startSynthwave() {
      const bassNotes = [55, 55, 55, 55, 43.65, 43.65, 49, 49];
      const arpNotes = [220, 261.63, 329.63, 392, 440, 392, 329.63, 261.63];
      setInterval(() => {
        if (!this.musicEnabled || !this.initialized || this.ctx.state !== 'running') return;
        const bar = Math.floor(this.step / 8) % bassNotes.length;
        const beat = this.step % 4;
        this.playTone(bassNotes[bar], 0.14, 'sawtooth', 0.055, bassNotes[bar] * 0.98);
        if (beat === 0) this.playTone(110, 0.11, 'sine', 0.11, 36);
        if (this.step % 2 === 0) {
          const note = arpNotes[(this.step / 2) % arpNotes.length];
          this.playTone(note, 0.13, 'triangle', 0.032);
        }
        this.step++;
      }, 155);
    }

    toggleMusic() {
      this.musicEnabled = !this.musicEnabled;
      return this.musicEnabled;
    }
  }

  NH.sound = new SoundEngine();

  // ---------------------------------------------------------
  // 2. THREE.JS GRAPHICS CORE & PROCEDURAL NEON TEXTURES
  // ---------------------------------------------------------
  const Gfx = {
    renderer: null,
    scene: null,
    camera: null,
    playerLight: null,
    textures: {},

    init() {
      const canvas = document.getElementById('game-canvas');
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        powerPreference: 'high-performance'
      });
      // Capped DPR keeps Android GPUs locked at crisp 60 FPS
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.2;

      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x050312);
      this.scene.fog = new THREE.FogExp2(0x070419, 0.0044);

      this.camera = new THREE.PerspectiveCamera(66, window.innerWidth / window.innerHeight, 0.3, 520);

      // Cyberpunk Ambient + Moonlight + Dynamic Player Glow
      this.scene.add(new THREE.HemisphereLight(0x5577ff, 0x1d092b, 0.78));
      const moon = new THREE.DirectionalLight(0x88ccff, 0.85);
      moon.position.set(80, 140, 60);
      this.scene.add(moon);

      this.playerLight = new THREE.PointLight(0x00f3ff, 2.2, 26);
      this.playerLight.position.set(0, 4, 0);
      this.scene.add(this.playerLight);

      // Pre-generate glowing radial sprite textures
      this.textures.glowCyan = this.createGlowTexture('rgba(255,255,255,1)', 'rgba(0,243,255,0.55)');
      this.textures.glowPink = this.createGlowTexture('rgba(255,255,255,1)', 'rgba(255,0,170,0.55)');
      this.textures.glowRed  = this.createGlowTexture('rgba(255,230,230,1)', 'rgba(255,20,60,0.55)');
      this.textures.glowGold = this.createGlowTexture('rgba(255,255,230,1)', 'rgba(255,190,0,0.55)');

      window.addEventListener('resize', () => this.onResize());
    },

    onResize() {
      if (!this.camera || !this.renderer) return;
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    },

    createGlowTexture(innerColor, midColor) {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 128;
      const ctx = c.getContext('2d');
      const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
      g.addColorStop(0, innerColor);
      g.addColorStop(0.32, midColor);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 128, 128);
      return new THREE.CanvasTexture(c);
    },

    makeGlowSprite(tex, scale = 3.5) {
      const mat = new THREE.SpriteMaterial({
        map: tex, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false
      });
      const sp = new THREE.Sprite(mat);
      sp.scale.set(scale, scale, 1);
      return sp;
    },

    createBuildingTexture(accentHex, accentHex2) {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 512;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#090b18';
      ctx.fillRect(0, 0, 256, 512);
      ctx.fillStyle = '#11162c';
      for (let x = 0; x < 256; x += 32) ctx.fillRect(x, 0, 3, 512);
      for (let y = 16; y < 496; y += 22) {
        const stripLit = Math.random() < 0.12;
        for (let x = 10; x < 246; x += 24) {
          if (stripLit || Math.random() < 0.42) {
            const r = Math.random();
            ctx.fillStyle = r < 0.5 ? accentHex : (r < 0.8 ? accentHex2 : '#d7f8ff');
            ctx.globalAlpha = 0.35 + Math.random() * 0.65;
            ctx.fillRect(x, y, 14, 10);
          }
        }
      }
      ctx.globalAlpha = 1;
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, 256, 7);
      ctx.fillRect(0, 250, 256, 4);
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      return tex;
    },

    createGroundTexture() {
      const c = document.createElement('canvas');
      c.width = 512; c.height = 512;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#0b0d17';
      ctx.fillRect(0, 0, 512, 512);
      ctx.strokeStyle = 'rgba(0, 243, 255, 0.05)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 512; i += 32) {
        ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 512); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(512, i); ctx.stroke();
      }
      const tex = new THREE.CanvasTexture(c);
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(28, 28);
      return tex;
    },

    createRampTexture() {
      const c = document.createElement('canvas');
      c.width = 128; c.height = 256;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#120a26';
      ctx.fillRect(0, 0, 128, 256);
      ctx.strokeStyle = '#00f3ff';
      ctx.lineWidth = 8;
      for (let y = 240; y > 10; y -= 44) {
        ctx.beginPath();
        ctx.moveTo(18, y); ctx.lineTo(64, y - 28); ctx.lineTo(110, y);
        ctx.stroke();
      }
      ctx.fillStyle = '#ff00aa';
      ctx.fillRect(0, 0, 128, 12);
      return new THREE.CanvasTexture(c);
    }
  };

  NH.Gfx = Gfx;

  // ---------------------------------------------------------
  // 3. OPEN-WORLD NEON CITY, RAMPS, ORBS & COLLISION PHYSICS
  // ---------------------------------------------------------
  const World = {
    CELL: 64,
    GRID_MIN: -3,
    GRID_MAX: 3,
    WORLD_LIMIT: 232,
    activeRoadLines: [-160, -96, -32, 32, 96, 160],
    buildings: [],
    ramps: [],
    orbs: [],

    build() {
      const scene = Gfx.scene;
      const T = Gfx.textures;

      // Asphalt Ground
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(540, 540),
        new THREE.MeshStandardMaterial({ map: Gfx.createGroundTexture(), roughness: 0.32, metalness: 0.35 })
      );
      ground.rotation.x = -Math.PI / 2;
      scene.add(ground);

      // Starfield + Giant Retro Synthwave Sun
      const starGeo = new THREE.BufferGeometry();
      const starPos = [];
      for (let i = 0; i < 800; i++) {
        const th = Math.random() * Math.PI * 2;
        const ph = Math.random() * Math.PI * 0.42;
        const r = 360 + Math.random() * 60;
        starPos.push(Math.cos(th) * Math.cos(ph) * r, Math.sin(ph) * r + 15, Math.sin(th) * Math.cos(ph) * r);
      }
      starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
      scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xaaddff, size: 1.4, transparent: true, opacity: 0.85 })));

      const sunCanvas = document.createElement('canvas');
      sunCanvas.width = 256; sunCanvas.height = 256;
      const sctx = sunCanvas.getContext('2d');
      const sg = sctx.createLinearGradient(0, 0, 0, 256);
      sg.addColorStop(0, '#ffe600');
      sg.addColorStop(0.5, '#ff007f');
      sg.addColorStop(1, '#7700ff');
      sctx.fillStyle = sg;
      sctx.beginPath(); sctx.arc(128, 128, 120, 0, Math.PI * 2); sctx.fill();
      sctx.globalCompositeOperation = 'destination-out';
      for (let y = 148; y < 250; y += 18) sctx.fillRect(0, y, 256, (y - 135) * 0.12);
      const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: new THREE.CanvasTexture(sunCanvas), transparent: true, fog: false
      }));
      sunSprite.position.set(0, 68, 380);
      sunSprite.scale.set(135, 135, 1);
      scene.add(sunSprite);

      // Road Center Neon Dashes & Crosswalks
      const dashMatCyan = new THREE.MeshBasicMaterial({ color: 0x00f3ff });
      const dashMatPink = new THREE.MeshBasicMaterial({ color: 0xff00aa });
      const crossMat = new THREE.MeshBasicMaterial({ color: 0xd9faff, transparent: true, opacity: 0.55 });
      const dashGeoZ = new THREE.PlaneGeometry(0.45, 5.5);
      const dashGeoX = new THREE.PlaneGeometry(5.5, 0.45);

      this.activeRoadLines.forEach((rc, idx) => {
        const mat = idx % 2 === 0 ? dashMatCyan : dashMatPink;
        for (let d = -212; d <= 212; d += 12) {
          if (this.activeRoadLines.some(r2 => Math.abs(d - r2) < 11)) continue;
          const mz = new THREE.Mesh(dashGeoZ, mat);
          mz.rotation.x = -Math.PI / 2; mz.position.set(rc, 0.04, d); scene.add(mz);
          const mx = new THREE.Mesh(dashGeoX, mat);
          mx.rotation.x = -Math.PI / 2; mx.position.set(d, 0.04, rc); scene.add(mx);
        }
      });

      const stripeGeoX = new THREE.PlaneGeometry(1.1, 3.6);
      const stripeGeoZ = new THREE.PlaneGeometry(3.6, 1.1);
      this.activeRoadLines.forEach(rx => {
        this.activeRoadLines.forEach(rz => {
          for (let s = -6; s <= 6; s += 3) {
            [-11.2, 11.2].forEach(off => {
              const c1 = new THREE.Mesh(stripeGeoX, crossMat);
              c1.rotation.x = -Math.PI / 2; c1.position.set(rx + s, 0.05, rz + off); scene.add(c1);
              const c2 = new THREE.Mesh(stripeGeoZ, crossMat);
              c2.rotation.x = -Math.PI / 2; c2.position.set(rx + off, 0.05, rz + s); scene.add(c2);
            });
          }
        });
      });

      // Skyscrapers & Central Neon Showcase Plaza
      const palettes = [
        ['#00f3ff', '#ff00aa'],
        ['#ff007f', '#ffd700'],
        ['#8a2be2', '#00f3ff'],
        ['#39ff14', '#00f3ff'],
        ['#ff5500', '#ff00aa']
      ];
      const bTexCache = palettes.map(p => Gfx.createBuildingTexture(p[0], p[1]));
      const sidewalkMat = new THREE.MeshStandardMaterial({ color: 0x16192c, roughness: 0.7, metalness: 0.2 });
      const curbGlowCyan = new THREE.MeshBasicMaterial({ color: 0x00f3ff });
      const curbGlowPink = new THREE.MeshBasicMaterial({ color: 0xff00aa });
      const poleMat = new THREE.MeshStandardMaterial({ color: 0x1b2038, metalness: 0.8, roughness: 0.3 });

      for (let gx = this.GRID_MIN; gx <= this.GRID_MAX; gx++) {
        for (let gz = this.GRID_MIN; gz <= this.GRID_MAX; gz++) {
          const bx = gx * this.CELL;
          const bz = gz * this.CELL;

          const pad = new THREE.Mesh(new THREE.BoxGeometry(44, 0.36, 44), sidewalkMat);
          pad.position.set(bx, 0.18, bz);
          scene.add(pad);

          const curbMat = (Math.abs(gx + gz) % 2 === 0) ? curbGlowCyan : curbGlowPink;
          const rimN = new THREE.Mesh(new THREE.BoxGeometry(44.2, 0.12, 0.22), curbMat);
          rimN.position.set(bx, 0.36, bz - 22); scene.add(rimN);
          const rimS = rimN.clone(); rimS.position.z = bz + 22; scene.add(rimS);
          const rimE = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.12, 44.2), curbMat);
          rimE.position.set(bx + 22, 0.36, bz); scene.add(rimE);
          const rimW = rimE.clone(); rimW.position.x = bx - 22; scene.add(rimW);

          if (Math.abs(gx) <= 2 && Math.abs(gz) <= 2) {
            [[-20.5, -20.5], [20.5, 20.5]].forEach(([ox, oz], li) => {
              const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 9.5, 6), poleMat);
              pole.position.set(bx + ox, 4.75, bz + oz);
              scene.add(pole);
              const sp = Gfx.makeGlowSprite(li === 0 ? T.glowCyan : T.glowPink, 5.2);
              sp.position.set(bx + ox, 9.5, bz + oz);
              scene.add(sp);
            });
          }

          // Center Block (0,0) = Neon Showcase Plaza
          if (gx === 0 && gz === 0) {
            const ring = new THREE.Mesh(new THREE.TorusGeometry(14, 0.18, 8, 48), new THREE.MeshBasicMaterial({ color: 0x00f3ff }));
            ring.rotation.x = Math.PI / 2; ring.position.set(0, 0.42, 0); scene.add(ring);

            const ring2 = new THREE.Mesh(new THREE.TorusGeometry(7.5, 0.14, 8, 36), new THREE.MeshBasicMaterial({ color: 0xff00aa }));
            ring2.rotation.x = Math.PI / 2; ring2.position.set(0, 0.44, 0); scene.add(ring2);

            const spire = new THREE.Mesh(
              new THREE.OctahedronGeometry(2.6, 0),
              new THREE.MeshBasicMaterial({ color: 0x00f3ff, wireframe: true })
            );
            spire.position.set(0, 7.5, 0); spire.name = 'plazaSpire'; scene.add(spire);
            const spGlow = Gfx.makeGlowSprite(T.glowCyan, 12);
            spGlow.position.set(0, 7.5, 0); scene.add(spGlow);

            const ped = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.9, 1.4, 8), poleMat);
            ped.position.set(0, 0.7, 0); scene.add(ped);
            this.buildings.push({ minX: -2.6, maxX: 2.6, minZ: -2.6, maxZ: 2.6 });
            continue;
          }

          const pIdx = Math.abs(gx * 7 + gz * 13) % palettes.length;
          const accentColor = new THREE.Color(palettes[pIdx][0]);
          const accentColor2 = new THREE.Color(palettes[pIdx][1]);
          const bMat = new THREE.MeshStandardMaterial({
            map: bTexCache[pIdx], roughness: 0.35, metalness: 0.45,
            emissive: accentColor, emissiveMap: bTexCache[pIdx], emissiveIntensity: 0.55
          });

          const h1 = 22 + ((Math.abs(gx * 19 + gz * 31) % 7) * 9.5);
          const w1 = 28 + (Math.abs(gx + gz) % 3) * 3;
          const d1 = 28 + (Math.abs(gx * 2 - gz) % 3) * 3;
          const tower = new THREE.Mesh(new THREE.BoxGeometry(w1, h1, d1), bMat);
          tower.position.set(bx, h1 / 2 + 0.35, bz);
          scene.add(tower);

          const roofTrim = new THREE.Mesh(
            new THREE.BoxGeometry(w1 + 0.5, 0.55, d1 + 0.5),
            new THREE.MeshBasicMaterial({ color: accentColor })
          );
          roofTrim.position.set(bx, h1 + 0.5, bz);
          scene.add(roofTrim);

          if (h1 > 44) {
            const ant = new THREE.Mesh(
              new THREE.CylinderGeometry(0.15, 0.45, 12, 6),
              new THREE.MeshBasicMaterial({ color: accentColor2 })
            );
            ant.position.set(bx, h1 + 6.5, bz); scene.add(ant);
            const beacon = Gfx.makeGlowSprite(pIdx % 2 === 0 ? T.glowPink : T.glowCyan, 7);
            beacon.position.set(bx, h1 + 12.5, bz); scene.add(beacon);
          }

          if ((gx + gz) % 2 === 0 && Math.abs(gx) <= 2 && Math.abs(gz) <= 2) {
            const sign = new THREE.Mesh(
              new THREE.BoxGeometry(0.35, 11, 4.2),
              new THREE.MeshBasicMaterial({ color: accentColor2, transparent: true, opacity: 0.88 })
            );
            sign.position.set(bx + (bx > 0 ? -w1 / 2 - 0.6 : w1 / 2 + 0.6), 13, bz);
            scene.add(sign);
          }

          this.buildings.push({
            minX: bx - w1 / 2 - 0.4, maxX: bx + w1 / 2 + 0.4,
            minZ: bz - d1 / 2 - 0.4, maxZ: bz + d1 / 2 + 0.4
          });
        }
      }

      // Perimeter Neon Energy Wall
      const wallMat = new THREE.MeshBasicMaterial({
        color: 0x00f3ff, transparent: true, opacity: 0.22, side: THREE.DoubleSide
      });
      const wallLen = this.WORLD_LIMIT * 2;
      [
        [0, 6, -this.WORLD_LIMIT, 0], [0, 6, this.WORLD_LIMIT, 0],
        [-this.WORLD_LIMIT, 6, 0, Math.PI / 2], [this.WORLD_LIMIT, 6, 0, Math.PI / 2]
      ].forEach(([wx, wy, wz, ry]) => {
        const w = new THREE.Mesh(new THREE.PlaneGeometry(wallLen, 12), wallMat);
        w.position.set(wx, wy, wz); w.rotation.y = ry; scene.add(w);
      });

      // 8 Stunt Ramps
      const rampTex = Gfx.createRampTexture();
      const rampMat = new THREE.MeshStandardMaterial({
        map: rampTex, emissive: 0x00f3ff, emissiveMap: rampTex, emissiveIntensity: 0.75, roughness: 0.3
      });
      const rampDefs = [
        { x: 32, z: 0, rotY: 0 }, { x: -32, z: 0, rotY: Math.PI },
        { x: 0, z: 32, rotY: Math.PI / 2 }, { x: 0, z: -32, rotY: -Math.PI / 2 },
        { x: 96, z: -64, rotY: 0 }, { x: -96, z: 64, rotY: Math.PI },
        { x: 64, z: 96, rotY: Math.PI / 2 }, { x: -64, z: -96, rotY: -Math.PI / 2 }
      ];
      rampDefs.forEach(rd => {
        const width = 6.5, length = 12, height = 3.2;
        const g = new THREE.Group();
        g.position.set(rd.x, 0, rd.z);
        g.rotation.y = rd.rotY;
        const hyp = Math.hypot(length, height);
        const slopeAngle = Math.atan2(height, length);

        const deck = new THREE.Mesh(new THREE.BoxGeometry(width, 0.35, hyp), rampMat);
        deck.position.set(0, height / 2, 0);
        deck.rotation.x = -slopeAngle;
        g.add(deck);

        const railMat = new THREE.MeshBasicMaterial({ color: 0xff00aa });
        [-width / 2, width / 2].forEach(rx => {
          const rail = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.35, hyp), railMat);
          rail.position.set(rx, height / 2 + 0.25, 0);
          rail.rotation.x = -slopeAngle;
          g.add(rail);
        });
        scene.add(g);
        this.ramps.push({ x: rd.x, z: rd.z, rotY: rd.rotY, width, length, height });
      });

      // 30 Collectible Neon Energy Orbs
      const orbGeo = new THREE.OctahedronGeometry(0.95, 0);
      const orbMat = new THREE.MeshBasicMaterial({ color: 0xffd700 });
      const orbRingGeo = new THREE.TorusGeometry(1.35, 0.08, 6, 20);
      const orbRingMat = new THREE.MeshBasicMaterial({ color: 0x00f3ff });
      for (let i = 0; i < 30; i++) {
        let ox, oz, oy = 1.6;
        if (i < 8) {
          const r = this.ramps[i];
          ox = r.x + Math.sin(r.rotY) * 9;
          oz = r.z + Math.cos(r.rotY) * 9;
          oy = 5.4;
        } else {
          const roadA = this.activeRoadLines[i % this.activeRoadLines.length];
          const posB = ((i * 37) % 300) - 150;
          if (i % 2 === 0) { ox = roadA; oz = posB; } else { ox = posB; oz = roadA; }
        }
        const og = new THREE.Group();
        og.position.set(ox, oy, oz);
        og.add(new THREE.Mesh(orbGeo, orbMat));
        og.add(new THREE.Mesh(orbRingGeo, orbRingMat));
        og.add(Gfx.makeGlowSprite(T.glowGold, 4.2));
        scene.add(og);
        this.orbs.push({ mesh: og, x: ox, y: oy, z: oz, collected: false, baseY: oy });
      }
    },

    resolveBuildingCollision(entity, radius, bounce = 0.35) {
      let hit = false;
      const lim = this.WORLD_LIMIT;
      if (entity.x < -lim + radius) { entity.x = -lim + radius; entity.vx *= -bounce; hit = true; }
      if (entity.x >  lim - radius) { entity.x =  lim - radius; entity.vx *= -bounce; hit = true; }
      if (entity.z < -lim + radius) { entity.z = -lim + radius; entity.vz *= -bounce; hit = true; }
      if (entity.z >  lim - radius) { entity.z =  lim - radius; entity.vz *= -bounce; hit = true; }

      for (let i = 0; i < this.buildings.length; i++) {
        const b = this.buildings[i];
        const cx = Math.max(b.minX, Math.min(entity.x, b.maxX));
        const cz = Math.max(b.minZ, Math.min(entity.z, b.maxZ));
        const dx = entity.x - cx;
        const dz = entity.z - cz;
        const distSq = dx * dx + dz * dz;
        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq) || 0.001;
          const nx = dx / dist, nz = dz / dist;
          const overlap = radius - dist;
          entity.x += nx * overlap;
          entity.z += nz * overlap;
          const vn = (entity.vx || 0) * nx + (entity.vz || 0) * nz;
          if (vn < 0) {
            entity.vx -= (1 + bounce) * vn * nx;
            entity.vz -= (1 + bounce) * vn * nz;
            if (Math.abs(vn) > 10 && NH.Entities) {
              NH.Entities.spawnSparks(cx, (entity.y || 0) + 0.9, cz, 0xff00aa, 12);
              NH.sound.playCrash(Math.abs(vn) / 14);
            }
          }
          hit = true;
        }
      }
      return hit;
    },

    getGroundAndRampHeight(x, z) {
      let groundY = 0;
      let onRamp = null;
      for (let i = 0; i < this.ramps.length; i++) {
        const r = this.ramps[i];
        const dx = x - r.x, dz = z - r.z;
        const c = Math.cos(-r.rotY), s = Math.sin(-r.rotY);
        const localX = dx * c - dz * s;
        const localZ = dx * s + dz * c;
        if (Math.abs(localX) <= r.width * 0.55 && Math.abs(localZ) <= r.length * 0.52) {
          const t = (localZ + r.length * 0.5) / r.length;
          const h = Math.max(0, Math.min(r.height, t * r.height));
          if (h > groundY) { groundY = h; onRamp = r; }
        }
      }
      return { groundY, onRamp };
    }
  };

  NH.World = World;
})(window.NH);
