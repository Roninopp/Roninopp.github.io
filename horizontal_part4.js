/* =========================================================
   NEON HORIZON 3D — PART 4: ANDROID CONTROLS & GAME ENGINE
   ========================================================= */
window.NH = window.NH || {};

(function (NH) {
  'use strict';

  // ---------------------------------------------------------
  // 1. MULTI-TOUCH ANDROID INPUT (ANALOG JOYSTICK + CAM SWIPE)
  // ---------------------------------------------------------
  const Input = {
    joyX: 0,        // -1 (left) .. +1 (right)
    joyY: 0,        // -1 (back) .. +1 (forward)
    joyActive: false,
    joyTouchId: null,
    camTouchId: null,
    camLastX: 0,
    camLastY: 0,
    camYaw: Math.PI, // Camera horizontal angle (on-foot orbit / drive offset)
    camYawOffset: 0, // Temporary look-around offset while driving
    camPitch: 0.16,  // Vertical tilt

    btn: { gas: false, brake: false, nitro: false, drift: false, jump: false, sprint: false },
    key: { up: false, down: false, left: false, right: false, shift: false, space: false },

    init() {
      this.setupJoystick();
      this.setupCameraDrag();
      this.setupActionButtons();
      this.setupKeyboardFallback();
    },

    setupJoystick() {
      const zone = document.getElementById('joy-zone');
      const base = document.getElementById('joy-base');
      const knob = document.getElementById('joy-knob');
      const maxRadius = 46;

      const updateStick = (clientX, clientY) => {
        const rect = base.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist > maxRadius) {
          dx = (dx / dist) * maxRadius;
          dy = (dy / dist) * maxRadius;
        }
        knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
        // Deadzone for rock-steady center
        this.joyX = Math.abs(dx) < 5 ? 0 : dx / maxRadius;
        this.joyY = Math.abs(dy) < 5 ? 0 : -dy / maxRadius; // Up = +1, Down = -1
      };

      const resetStick = () => {
        this.joyActive = false;
        this.joyTouchId = null;
        this.joyX = 0;
        this.joyY = 0;
        knob.style.transform = 'translate(-50%, -50%)';
      };

      zone.addEventListener('touchstart', e => {
        e.preventDefault();
        if (this.joyTouchId !== null) return;
        const t = e.changedTouches[0];
        this.joyTouchId = t.identifier;
        this.joyActive = true;
        updateStick(t.clientX, t.clientY);
      }, { passive: false });

      zone.addEventListener('touchmove', e => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.joyTouchId) {
            updateStick(t.clientX, t.clientY);
            break;
          }
        }
      }, { passive: false });

      const endStick = e => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.joyTouchId) {
            resetStick();
            break;
          }
        }
      };
      zone.addEventListener('touchend', endStick, { passive: false });
      zone.addEventListener('touchcancel', endStick, { passive: false });

      // Mouse support for testing on PC browser too
      let mouseDrag = false;
      zone.addEventListener('mousedown', e => { mouseDrag = true; this.joyActive = true; updateStick(e.clientX, e.clientY); });
      window.addEventListener('mousemove', e => { if (mouseDrag) updateStick(e.clientX, e.clientY); });
      window.addEventListener('mouseup', () => { if (mouseDrag) { mouseDrag = false; resetStick(); } });
    },

    setupCameraDrag() {
      const dragZone = document.getElementById('cam-drag-zone');
      dragZone.addEventListener('touchstart', e => {
        if (this.camTouchId !== null) return;
        const t = e.changedTouches[0];
        this.camTouchId = t.identifier;
        this.camLastX = t.clientX;
        this.camLastY = t.clientY;
      }, { passive: true });

      dragZone.addEventListener('touchmove', e => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.camTouchId) {
            const dx = t.clientX - this.camLastX;
            const dy = t.clientY - this.camLastY;
            this.camLastX = t.clientX;
            this.camLastY = t.clientY;
            if (NH.Entities.player.vehicle) {
              this.camYawOffset -= dx * 0.0065;
            } else {
              this.camYaw -= dx * 0.0065;
            }
            this.camPitch = Math.max(-0.18, Math.min(0.62, this.camPitch + dy * 0.0045));
            break;
          }
        }
      }, { passive: false });

      const endCam = e => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === this.camTouchId) {
            this.camTouchId = null;
            break;
          }
        }
      };
      dragZone.addEventListener('touchend', endCam, { passive: true });
      dragZone.addEventListener('touchcancel', endCam, { passive: true });
    },

    setupActionButtons() {
      document.querySelectorAll('.t-btn').forEach(el => {
        const bName = el.dataset.btn;
        const act = el.dataset.action;

        const press = e => {
          e.preventDefault();
          el.classList.add('pressed');
          if (bName) this.btn[bName] = true;
          if (act === 'exit') NH.Game.exitVehicle();
          if (act === 'horn') NH.Game.triggerHorn();
        };
        const release = e => {
          e.preventDefault();
          el.classList.remove('pressed');
          if (bName) this.btn[bName] = false;
        };

        el.addEventListener('touchstart', press, { passive: false });
        el.addEventListener('touchend', release, { passive: false });
        el.addEventListener('touchcancel', release, { passive: false });
        el.addEventListener('mousedown', press);
        el.addEventListener('mouseup', release);
        el.addEventListener('mouseleave', release);
      });
    },

    clearButtons() {
      Object.keys(this.btn).forEach(k => { this.btn[k] = false; });
      document.querySelectorAll('.t-btn.pressed').forEach(el => el.classList.remove('pressed'));
    },

    setupKeyboardFallback() {
      const map = {
        KeyW: 'up', ArrowUp: 'up', KeyS: 'down', ArrowDown: 'down',
        KeyA: 'left', ArrowLeft: 'left', KeyD: 'right', ArrowRight: 'right',
        ShiftLeft: 'shift', ShiftRight: 'shift', Space: 'space'
      };
      window.addEventListener('keydown', e => {
        if (map[e.code]) this.key[map[e.code]] = true;
        if (!NH.Game.started) return;
        if (e.code === 'KeyF' || e.code === 'KeyE') NH.Game.toggleVehicleInteraction();
        if (e.code === 'KeyG') NH.UI.toggleGarage();
        if (e.code === 'Escape') NH.UI.closeGarage();
        if (e.code === 'KeyC') NH.UI.cycleCamera();
        if (e.code === 'KeyR') NH.UI.toggleRain();
        if (e.code === 'KeyM') NH.UI.toggleMusic();
        if (e.code === 'KeyH') NH.Game.triggerHorn();
      });
      window.addEventListener('keyup', e => {
        if (map[e.code]) this.key[map[e.code]] = false;
      });
    }
  };

  NH.Input = Input;

  // ---------------------------------------------------------
  // 2. ANDROID ORIENTATION, FULLSCREEN & HUD MANAGER
  // ---------------------------------------------------------
  const UI = {
    camMode: 0,
    camLabels: ['CHASE', 'LOW', 'HOOD', 'SKY'],

    init() {
      this.checkOrientation();
      window.addEventListener('resize', () => this.checkOrientation());
      window.addEventListener('orientationchange', () => setTimeout(() => this.checkOrientation(), 140));

      document.getElementById('btn-force-landscape').onclick = () => this.requestLandscapeFullscreen();
      document.getElementById('start-btn').onclick = () => this.launchGame();
      document.getElementById('btn-fs').onclick = () => this.requestLandscapeFullscreen();
      document.getElementById('btn-garage').onclick = () => this.toggleGarage();
      document.getElementById('close-garage').onclick = () => this.closeGarage();
      document.getElementById('btn-cam').onclick = () => this.cycleCamera();
      document.getElementById('btn-rain').onclick = () => this.toggleRain();
      document.getElementById('btn-music').onclick = () => this.toggleMusic();
      document.getElementById('interact-btn').onclick = () => NH.Game.toggleVehicleInteraction();

      this.buildGarageUI();
    },

    checkOrientation() {
      const isPortrait = window.innerHeight > window.innerWidth;
      const rotOverlay = document.getElementById('rotate-overlay');
      rotOverlay.classList.toggle('visible', isPortrait);
      NH.Gfx.onResize();
    },

    async requestLandscapeFullscreen() {
      try {
        const el = document.documentElement;
        if (!document.fullscreenElement) {
          if (el.requestFullscreen) await el.requestFullscreen();
          else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
        }
        if (screen.orientation && screen.orientation.lock) {
          await screen.orientation.lock('landscape').catch(() => {});
        }
      } catch (_) {}
      setTimeout(() => this.checkOrientation(), 180);
    },

    async launchGame() {
      await this.requestLandscapeFullscreen();
      NH.sound.init();
      NH.sound.resume();
      NH.Game.started = true;
      document.getElementById('splash').classList.add('hidden');
      document.getElementById('hud').classList.add('active');
      document.getElementById('touch-layer').classList.add('active');
      document.getElementById('cam-drag-zone').classList.add('active');
      this.showStunt('WELCOME TO NEON HORIZON');
    },

    setControlMode(inVehicle) {
      document.getElementById('pad-foot').classList.toggle('show', !inVehicle);
      document.getElementById('pad-drive').classList.toggle('show', inVehicle);
      NH.Input.clearButtons();
    },

    showStunt(text) {
      const banner = document.getElementById('stunt-banner');
      const el = document.createElement('div');
      el.className = 'stunt-msg';
      el.textContent = text;
      banner.appendChild(el);
      setTimeout(() => el.remove(), 1550);
    },

    addScore(pts, label) {
      NH.Entities.player.score += pts;
      document.getElementById('ui-score').textContent = NH.Entities.player.score.toLocaleString();
      if (label) this.showStunt(label);
    },

    buildGarageUI() {
      const grid = document.getElementById('garage-grid');
      grid.innerHTML = '';
      NH.VEHICLE_SPECS.forEach((s, idx) => {
        const card = document.createElement('div');
        card.className = 'veh-card';
        const spdPct = Math.min(100, Math.round((s.topSpeed / 85) * 100));
        const accPct = Math.min(100, Math.round((s.accel / 58) * 100));
        const hanPct = Math.min(100, Math.round((s.handling / 3.4) * 100));
        card.innerHTML = `
          <span class="card-tag ${s.kind}">${s.kind.toUpperCase()} #${idx + 1}</span>
          <div class="card-title">${s.name}</div>
          <div class="card-desc">${s.desc}</div>
          <div class="mini-stat"><span>SPD</span><div class="mini-bar"><i style="width:${spdPct}%"></i></div></div>
          <div class="mini-stat"><span>ACC</span><div class="mini-bar"><i style="width:${accPct}%"></i></div></div>
          <div class="mini-stat"><span>HND</span><div class="mini-bar"><i style="width:${hanPct}%"></i></div></div>
        `;
        card.onclick = () => { NH.Game.teleportToVehicle(idx); this.closeGarage(); };
        grid.appendChild(card);
      });
    },

    toggleGarage() { document.getElementById('garage-modal').classList.toggle('open'); },
    closeGarage()  { document.getElementById('garage-modal').classList.remove('open'); },

    cycleCamera() {
      this.camMode = (this.camMode + 1) % this.camLabels.length;
      document.getElementById('btn-cam').textContent = `CAM:${this.camLabels[this.camMode]}`;
    },

    toggleRain() {
      const on = NH.Entities.toggleRain();
      document.getElementById('btn-rain').classList.toggle('on', on);
    },

    toggleMusic() {
      const on = NH.sound.toggleMusic();
      document.getElementById('btn-music').classList.toggle('on', on);
    },

    updateHUD() {
      const p = NH.Entities.player;
      const v = p.vehicle;
      const kmh = v ? Math.round(v.speed * 3.45) : Math.round(Math.hypot(p.vx, p.vz) * 3.2);
      document.getElementById('ui-speed').textContent = kmh;
      const gear = !v ? 'W' : (kmh < 2 ? 'N' : Math.min(6, Math.max(1, Math.ceil(kmh / 45))));
      document.getElementById('ui-gear').textContent = gear;
      document.getElementById('nitro-fill').style.width = `${p.nitro}%`;
      document.getElementById('ui-nitro-pct').textContent = `${Math.round(p.nitro)}%`;
    }
  };

  NH.UI = UI;

  // ---------------------------------------------------------
  // 3. CORE GAMEPLAY SIMULATION, CAMERA & MINIMAP
  // ---------------------------------------------------------
  const Game = {
    started: false,
    trailTimer: 0,
    camPosSmooth: new THREE.Vector3(0, 6, -10),
    camLookSmooth: new THREE.Vector3(0, 2, 0),
    mapCanvas: null,
    mapCtx: null,
    clock: new THREE.Clock(),

    boot() {
      NH.Gfx.init();
      NH.World.build();
      NH.Entities.init();
      NH.Input.init();
      NH.UI.init();

      this.mapCanvas = document.getElementById('minimap');
      this.mapCtx = this.mapCanvas.getContext('2d');
      this.animate();
    },

    getNearestVehicle(maxDist = 6.5) {
      const p = NH.Entities.player;
      let best = null, bestD = maxDist;
      NH.Entities.vehicles.forEach(v => {
        const d = Math.hypot(v.x - p.x, v.z - p.z);
        if (d < bestD) { bestD = d; best = v; }
      });
      return best;
    },

    enterVehicle(v) {
      const p = NH.Entities.player;
      if (p.vehicle) this.exitVehicle();
      p.vehicle = v;
      v.isAI = false;
      NH.Entities.playerAvatar.root.visible = false;
      if (v.rider) v.rider.visible = true;
      NH.Input.camYawOffset = 0;

      document.getElementById('ui-veh-name').textContent = v.spec.name;
      document.getElementById('ui-veh-type').textContent = v.spec.kind.toUpperCase();
      document.getElementById('interact-btn').style.display = 'none';
      NH.Gfx.playerLight.color.setHex(v.spec.neon);
      NH.UI.setControlMode(true);
      NH.UI.showStunt(`${v.spec.name} ENGAGED`);
      NH.sound.playTone(440, 0.14, 'triangle', 0.14, 720);
    },

    exitVehicle() {
      const p = NH.Entities.player;
      const v = p.vehicle;
      if (!v) return;
      if (v.rider) v.rider.visible = false;
      v.flame.visible = false;

      p.x = v.x - Math.cos(v.rotY) * 2.6;
      p.z = v.z + Math.sin(v.rotY) * 2.6;
      p.y = Math.max(0.36, v.y);
      p.vx = 0; p.vy = 0; p.vz = 0;
      p.rotY = v.rotY;
      NH.Input.camYaw = v.rotY;
      p.vehicle = null;
      NH.Entities.playerAvatar.root.visible = true;

      document.getElementById('ui-veh-name').textContent = 'NEON RUNNER';
      document.getElementById('ui-veh-type').textContent = 'FOOT';
      NH.Gfx.playerLight.color.setHex(0x00f3ff);
      NH.UI.setControlMode(false);
    },

    toggleVehicleInteraction() {
      if (NH.Entities.player.vehicle) this.exitVehicle();
      else {
        const near = this.getNearestVehicle(6.5);
        if (near) this.enterVehicle(near);
      }
    },

    teleportToVehicle(idx) {
      const v = NH.Entities.vehicles[idx];
      if (v) this.enterVehicle(v);
    },

    triggerHorn() {
      const p = NH.Entities.player;
      NH.sound.playHorn(p.vehicle ? p.vehicle.spec.kind === 'bike' : true);
      NH.Entities.pedestrians.forEach(ped => {
        if (Math.hypot(ped.x - p.x, ped.z - p.z) < 22) ped.panicTimer = 2.0;
      });
    },

    updateOnFoot(dt) {
      const p = NH.Entities.player;
      const av = NH.Entities.playerAvatar;
      const inp = NH.Input;

      // Combine Analog Joystick + Keyboard fallback
      let jx = inp.joyX + (inp.key.right ? 1 : 0) - (inp.key.left ? 1 : 0);
      let jy = inp.joyY + (inp.key.up ? 1 : 0) - (inp.key.down ? 1 : 0);
      const mag = Math.min(1, Math.hypot(jx, jy));

      const sprinting = inp.btn.sprint || inp.key.shift;
      const maxSpd = sprinting ? 15.5 : 8.8;

      if (mag > 0.08) {
        const nx = jx / (Math.hypot(jx, jy) || 1);
        const ny = jy / (Math.hypot(jx, jy) || 1);
        // Move relative to current 360° camera look angle
        const sinC = Math.sin(inp.camYaw);
        const cosC = Math.cos(inp.camYaw);
        const moveX = ny * sinC + nx * (-cosC);
        const moveZ = ny * cosC + nx * sinC;

        p.vx = moveX * maxSpd * mag;
        p.vz = moveZ * maxSpd * mag;

        // Smoothly rotate character to face walking direction
        const targetRot = Math.atan2(moveX, moveZ);
        let diff = targetRot - p.rotY;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        p.rotY += diff * Math.min(1, dt * 11);
      } else {
        p.vx *= Math.pow(0.002, dt);
        p.vz *= Math.pow(0.002, dt);
      }

      p.x += p.vx * dt;
      p.z += p.vz * dt;
      NH.World.resolveBuildingCollision(p, 0.75, 0.1);

      const { groundY } = NH.World.getGroundAndRampHeight(p.x, p.z);
      if ((inp.btn.jump || inp.key.space) && p.grounded) {
        p.vy = 10.5;
        p.grounded = false;
      }
      p.vy -= 26 * dt;
      p.y += p.vy * dt;
      if (p.y <= groundY) { p.y = groundY; p.vy = 0; p.grounded = true; }

      // Walking limb animation
      const spd = Math.hypot(p.vx, p.vz);
      if (spd > 0.5 && p.grounded) {
        p.walkPhase += dt * spd * 1.15;
        const sw = Math.sin(p.walkPhase) * 0.65;
        av.leftLeg.rotation.x = sw;
        av.rightLeg.rotation.x = -sw;
        av.leftArm.rotation.x = -sw * 0.85;
        av.rightArm.rotation.x = sw * 0.85;
      } else {
        av.leftLeg.rotation.x *= 0.82; av.rightLeg.rotation.x *= 0.82;
        av.leftArm.rotation.x *= 0.82; av.rightArm.rotation.x *= 0.82;
      }

      av.root.position.set(p.x, p.y, p.z);
      av.root.rotation.y = p.rotY;

      p.nitro = Math.min(100, p.nitro + dt * 14);
      NH.sound.updateEngine(false, false, 0, false, false);

      // Show big tappable RIDE button when close to any Bike or Car
      const near = this.getNearestVehicle(6.5);
      const rideBtn = document.getElementById('interact-btn');
      if (near) {
        rideBtn.style.display = 'block';
        rideBtn.textContent = `RIDE ${near.spec.name}`;
      } else {
        rideBtn.style.display = 'none';
      }
    },

    updateDrivenVehicle(v, dt) {
      const p = NH.Entities.player;
      const s = v.spec;
      const isBike = s.kind === 'bike';
      const inp = NH.Input;

      // Throttle: Gas/Brake pedals OR push joystick Up/Down
      let throttle = 0;
      if (inp.btn.gas || inp.key.up) throttle += 1;
      if (inp.btn.brake || inp.key.down) throttle -= 1;
      if (throttle === 0 && Math.abs(inp.joyY) > 0.22) {
        throttle = inp.joyY;
      }

      // Smooth Analog Steering from Joystick (or Keyboard)
      let steerInput = -inp.joyX + (inp.key.left ? 1 : 0) - (inp.key.right ? 1 : 0);
      steerInput = Math.max(-1, Math.min(1, steerInput));

      const drifting = inp.btn.drift || inp.key.space;
      const usingNitro = (inp.btn.nitro || inp.key.shift) && p.nitro > 1 && throttle >= 0;

      if (usingNitro) p.nitro = Math.max(0, p.nitro - dt * 28);
      else p.nitro = Math.min(100, p.nitro + dt * 9.5);

      const fwdX = Math.sin(v.rotY), fwdZ = Math.cos(v.rotY);
      const rightX = -Math.cos(v.rotY), rightZ = Math.sin(v.rotY);
      let fwdVel = v.vx * fwdX + v.vz * fwdZ;
      let latVel = v.vx * rightX + v.vz * rightZ;

      const maxSpd = s.topSpeed * (usingNitro ? 1.34 : 1.0);
      if (throttle > 0.05) {
        fwdVel += (s.accel * throttle * (usingNitro ? 1.65 : 1.0)) * dt;
      } else if (throttle < -0.05) {
        fwdVel += (fwdVel > 2 ? s.accel * 1.45 : s.accel * 0.65) * throttle * dt;
      } else {
        fwdVel *= Math.pow(0.45, dt);
      }
      fwdVel = Math.max(-22, Math.min(maxSpd, fwdVel));

      const speedFactor = Math.min(1, Math.abs(fwdVel) / 10);
      const reverseFlip = fwdVel >= -0.5 ? 1 : -1;
      const driftBoost = drifting ? 1.32 : 1.0;
      if (v.grounded) {
        v.rotY += steerInput * s.handling * driftBoost * speedFactor * reverseFlip * dt;
      }

      const grip = drifting ? s.drift * 0.55 : (isBike ? 0.08 : 0.14);
      latVel *= Math.pow(grip, dt * 6);

      const nFwdX = Math.sin(v.rotY), nFwdZ = Math.cos(v.rotY);
      const nRightX = -Math.cos(v.rotY), nRightZ = Math.sin(v.rotY);
      v.vx = nFwdX * fwdVel + nRightX * latVel;
      v.vz = nFwdZ * fwdVel + nRightZ * latVel;

      const prevGround = NH.World.getGroundAndRampHeight(v.x, v.z);
      v.x += v.vx * dt;
      v.z += v.vz * dt;
      NH.World.resolveBuildingCollision(v, v.radius, 0.42);

      // Ramp Launch & Gravity
      const currGround = NH.World.getGroundAndRampHeight(v.x, v.z);
      if (v.grounded) {
        if (prevGround.onRamp && !currGround.onRamp && fwdVel > 16) {
          v.vy = Math.min(22, fwdVel * 0.34 * s.jumpBoost);
          v.grounded = false;
          v.airTime = 0;
          NH.Entities.spawnSparks(v.x, v.y + 0.3, v.z, s.neon, 14);
        } else if (currGround.groundY < v.y - 0.6) {
          v.grounded = false;
          v.airTime = 0;
        } else {
          v.y = currGround.groundY;
          v.vy = 0;
        }
      } else {
        v.airTime += dt;
        v.vy -= 26 * dt;
        v.y += v.vy * dt;
        if (v.y <= currGround.groundY) {
          v.y = currGround.groundY;
          v.vy = 0;
          v.grounded = true;
          NH.Entities.spawnSparks(v.x, v.y + 0.25, v.z, 0x00f3ff, 12);
          NH.sound.playCrash(0.6);
          if (v.airTime > 0.75) {
            const pts = Math.round(v.airTime * 350);
            NH.UI.addScore(pts, `AIRTIME ${v.airTime.toFixed(1)}s  +${pts}`);
            p.nitro = Math.min(100, p.nitro + 25);
          }
          v.airTime = 0;
        }
      }

      // Dynamic Bike Lean / Car Body Roll
      const targetLean = isBike
        ? -steerInput * Math.min(0.58, (Math.abs(fwdVel) / 34) * 0.58)
        : steerInput * Math.min(0.11, (Math.abs(fwdVel) / 55) * 0.11);
      v.tiltGroup.rotation.z += (targetLean - v.tiltGroup.rotation.z) * Math.min(1, dt * 10);

      let targetPitch = 0;
      if (!v.grounded) targetPitch = -Math.max(-0.45, Math.min(0.45, v.vy * 0.025));
      else if (currGround.onRamp) targetPitch = -0.25;
      else if (isBike && usingNitro && fwdVel > 12) targetPitch = -0.18;
      v.tiltGroup.rotation.x += (targetPitch - v.tiltGroup.rotation.x) * Math.min(1, dt * 9);

      v.wheels.forEach(w => { w.rotation.x += fwdVel * dt * 2.2; });
      v.tail.material.color.setHex(throttle < 0 || drifting ? 0xff4477 : 0xaa0028);
      v.flame.visible = usingNitro;
      if (usingNitro) v.flame.scale.set(1, 0.8 + Math.random() * 0.65, 1);

      // Lightcycle Trail & Drift Tracks
      const isDrifting = v.grounded && drifting && Math.abs(fwdVel) > 15 && Math.abs(latVel) > 2.2;
      this.trailTimer += dt;
      if (this.trailTimer > 0.035) {
        if (s.lightTrail && Math.abs(fwdVel) > 10) {
          NH.Entities.addTrailSegment(v.x - nFwdX * 1.4, v.y, v.z - nFwdZ * 1.4, v.rotY, s.neon, true);
          this.trailTimer = 0;
        } else if (isDrifting) {
          NH.Entities.addTrailSegment(v.x - nFwdX * 1.3, v.y, v.z - nFwdZ * 1.3, v.rotY, s.neon2, false);
          this.trailTimer = 0;
        }
      }

      const driftLbl = document.getElementById('ui-drift-label');
      if (isDrifting) {
        p.driftAccum += dt * Math.abs(fwdVel) * 4.5;
        driftLbl.textContent = `DRIFT +${Math.round(p.driftAccum)}`;
        driftLbl.style.color = '#ff00aa';
      } else {
        if (p.driftAccum > 140) {
          const pts = Math.round(p.driftAccum);
          NH.UI.addScore(pts, `HYPER DRIFT  +${pts}`);
          p.nitro = Math.min(100, p.nitro + 18);
        }
        p.driftAccum = 0;
        driftLbl.textContent = usingNitro ? 'NITRO BOOST' : 'GRIP';
        driftLbl.style.color = usingNitro ? '#00f3ff' : '#9eb0df';
      }

      // Gently re-center camera orbit when driving forward
      if (inp.camTouchId === null && Math.abs(fwdVel) > 4) {
        inp.camYawOffset *= Math.pow(0.06, dt);
      }

      v.speed = Math.hypot(v.vx, v.vz);
      v.mesh.position.set(v.x, v.y, v.z);
      v.mesh.rotation.y = v.rotY;
      p.x = v.x; p.y = v.y; p.z = v.z; p.rotY = v.rotY;

      NH.sound.updateEngine(true, isBike, Math.min(1, v.speed / s.topSpeed), usingNitro, isDrifting);
    },

    updateOtherVehicles(dt) {
      const p = NH.Entities.player;
      const roads = NH.World.activeRoadLines;

      NH.Entities.vehicles.forEach(v => {
        if (v.strobe) {
          const flash = Math.sin(performance.now() * 0.018) > 0;
          v.strobe.userData.rSp.visible = flash;
          v.strobe.userData.bSp.visible = !flash;
        }
        if (v === p.vehicle) return;

        if (v.isAI) {
          const fx = Math.sin(v.rotY), fz = Math.cos(v.rotY);
          const dp = Math.hypot(p.x - v.x, p.z - v.z);
          const curSpd = dp < 12 ? 4 : 15;
          v.vx = fx * curSpd; v.vz = fz * curSpd;
          v.x += v.vx * dt; v.z += v.vz * dt;
          v.wheels.forEach(w => { w.rotation.x += curSpd * dt * 2.0; });

          v.aiTurnCooldown = Math.max(0, v.aiTurnCooldown - dt);
          if (Math.abs(v.x) > 164 || Math.abs(v.z) > 164) {
            v.rotY += Math.PI;
            v.x = Math.max(-162, Math.min(162, v.x));
            v.z = Math.max(-162, Math.min(162, v.z));
            v.aiTurnCooldown = 1.5;
          } else if (v.aiTurnCooldown <= 0) {
            const nearX = roads.some(r => Math.abs(v.x - r) < 4.5);
            const nearZ = roads.some(r => Math.abs(v.z - r) < 4.5);
            if (nearX && nearZ && Math.random() < 0.06) {
              v.rotY += (Math.random() < 0.5 ? Math.PI / 2 : -Math.PI / 2);
              v.aiTurnCooldown = 2.6;
            }
          }
          NH.World.resolveBuildingCollision(v, v.radius, 0.5);
        } else {
          v.vx *= Math.pow(0.08, dt); v.vz *= Math.pow(0.08, dt);
          v.x += v.vx * dt; v.z += v.vz * dt;
          NH.World.resolveBuildingCollision(v, v.radius, 0.4);
        }

        // Vehicle-to-Vehicle collision
        if (p.vehicle) {
          const pv = p.vehicle;
          const dx = pv.x - v.x, dz = pv.z - v.z;
          const minDist = pv.radius + v.radius;
          const distSq = dx * dx + dz * dz;
          if (distSq < minDist * minDist && distSq > 0.0001) {
            const dist = Math.sqrt(distSq);
            const nx = dx / dist, nz = dz / dist;
            const push = (minDist - dist) * 0.55;
            pv.x += nx * push; pv.z += nz * push;
            v.x -= nx * push;  v.z -= nz * push;
            const relV = (pv.vx - v.vx) * nx + (pv.vz - v.vz) * nz;
            if (relV < 0) {
              pv.vx -= nx * relV * 0.65; pv.vz -= nz * relV * 0.65;
              v.vx += nx * relV * 0.75;  v.vz += nz * relV * 0.75;
              NH.Entities.spawnSparks((pv.x + v.x) / 2, 0.9, (pv.z + v.z) / 2, 0xffd700, 10);
              NH.sound.playCrash(Math.min(1.8, Math.abs(relV) / 10));
            }
          }
        }

        v.mesh.position.set(v.x, v.y, v.z);
        v.mesh.rotation.y = v.rotY;
      });
    },

    updatePedestrians(dt) {
      const p = NH.Entities.player;
      const pSpd = p.vehicle ? p.vehicle.speed : 0;

      NH.Entities.pedestrians.forEach(ped => {
        if (ped.tumble > 0) {
          ped.tumble -= dt;
          ped.x += ped.knockVx * dt; ped.z += ped.knockVz * dt;
          ped.knockVx *= Math.pow(0.15, dt); ped.knockVz *= Math.pow(0.15, dt);
          ped.mesh.rotation.x = Math.sin(ped.tumble * 6) * 1.1;
          ped.mesh.position.set(ped.x, 0.25, ped.z);
          if (ped.tumble <= 0) ped.mesh.rotation.x = 0;
          return;
        }

        const dx = ped.x - p.x, dz = ped.z - p.z;
        const dist = Math.hypot(dx, dz);
        if (p.vehicle && dist < 2.2 && pSpd > 6) {
          const inv = 1 / (dist || 1);
          ped.knockVx = dx * inv * 12; ped.knockVz = dz * inv * 12;
          ped.tumble = 1.15;
          NH.Entities.spawnSparks(ped.x, 1.0, ped.z, 0x00f3ff, 6);
          NH.sound.playTone(260, 0.14, 'triangle', 0.1, 140);
          return;
        }

        if (dist < 11 && pSpd > 8) ped.panicTimer = 1.4;

        let moveSpd = ped.speed;
        if (ped.panicTimer > 0) {
          ped.panicTimer -= dt;
          moveSpd = ped.speed * 2.4;
          const away = Math.atan2(dx, dz);
          ped.rotY = away;
          ped.x += Math.sin(away) * moveSpd * dt;
          ped.z += Math.cos(away) * moveSpd * dt;
        } else {
          if (ped.axis === 0) {
            ped.z += ped.dir * moveSpd * dt;
            ped.rotY = ped.dir > 0 ? 0 : Math.PI;
            if (Math.abs(ped.z) > 170) ped.dir *= -1;
          } else {
            ped.x += ped.dir * moveSpd * dt;
            ped.rotY = ped.dir > 0 ? Math.PI / 2 : -Math.PI / 2;
            if (Math.abs(ped.x) > 170) ped.dir *= -1;
          }
        }

        NH.World.resolveBuildingCollision(ped, 0.65, 0.2);

        ped.phase += dt * moveSpd * 2.1;
        const sw = Math.sin(ped.phase) * 0.65;
        ped.limbs.leftLeg.rotation.x = sw; ped.limbs.rightLeg.rotation.x = -sw;
        ped.limbs.leftArm.rotation.x = -sw * 0.8; ped.limbs.rightArm.rotation.x = sw * 0.8;
        ped.mesh.position.set(ped.x, 0.18, ped.z);
        ped.mesh.rotation.y = ped.rotY;
      });
    },

    updateEffects(dt, elapsed) {
      const p = NH.Entities.player;
      const E = NH.Entities;
      const scene = NH.Gfx.scene;

      const spire = scene.getObjectByName('plazaSpire');
      if (spire) {
        spire.rotation.y = elapsed * 0.8;
        spire.position.y = 7.5 + Math.sin(elapsed * 2) * 0.65;
      }

      NH.World.orbs.forEach(o => {
        if (o.collected) return;
        o.mesh.rotation.y = elapsed * 2.2;
        o.mesh.position.y = o.baseY + Math.sin(elapsed * 3 + o.x) * 0.35;
        if (Math.hypot(p.x - o.x, p.z - o.z) < 3.4 && Math.abs((p.y + 1.1) - o.mesh.position.y) < 3.2) {
          o.collected = true; o.mesh.visible = false;
          p.orbsFound++; p.credits += 150; p.nitro = 100;
          document.getElementById('ui-credits').textContent = `${p.credits.toLocaleString()} ₵`;
          document.getElementById('ui-orbs').textContent = `${p.orbsFound} / ${NH.World.orbs.length}`;
          NH.UI.addScore(250, 'ENERGY ORB +150₵ • NITRO FULL!');
          E.spawnSparks(o.x, o.baseY, o.z, 0xffd700, 14);
          NH.sound.playOrb();
        }
      });

      for (let i = E.sparks.length - 1; i >= 0; i--) {
        const s = E.sparks[i];
        s.life -= dt; s.vy -= 22 * dt;
        s.mesh.position.x += s.vx * dt; s.mesh.position.y += s.vy * dt; s.mesh.position.z += s.vz * dt;
        s.mesh.scale.setScalar(Math.max(0.01, s.life * 2));
        if (s.life <= 0) { scene.remove(s.mesh); E.sparks.splice(i, 1); }
      }

      for (let i = E.trails.length - 1; i >= 0; i--) {
        const t = E.trails[i];
        t.life -= dt;
        t.mat.opacity = Math.max(0, (t.life / t.maxLife) * 0.75);
        if (t.life <= 0) { scene.remove(t.mesh); t.mat.dispose(); E.trails.splice(i, 1); }
      }

      if (E.rainEnabled) {
        const pos = E.rainGeo.attributes.position.array;
        for (let i = 0; i < E.rainCount; i++) {
          pos[i * 3 + 1] -= 42 * dt;
          if (pos[i * 3 + 1] < 0) {
            pos[i * 3]     = p.x + (Math.random() - 0.5) * 95;
            pos[i * 3 + 1] = 42 + Math.random() * 10;
            pos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 95;
          }
        }
        E.rainGeo.attributes.position.needsUpdate = true;
      }

      NH.Gfx.playerLight.position.set(p.x, p.y + 3.2, p.z);
    },

    updateCamera(dt) {
      const p = NH.Entities.player;
      const v = p.vehicle;
      const cam = NH.Gfx.camera;
      const inp = NH.Input;
      const mode = NH.UI.camMode;

      const viewAngle = v ? (v.rotY + inp.camYawOffset) : inp.camYaw;
      const fx = Math.sin(viewAngle), fz = Math.cos(viewAngle);

      const speedRatio = v ? Math.min(1, v.speed / 80) : 0;
      const boosting = v && (inp.btn.nitro || inp.key.shift) && p.nitro > 1;
      const targetFov = 65 + speedRatio * 18 + (boosting ? 8 : 0);
      cam.fov += (targetFov - cam.fov) * Math.min(1, dt * 6);
      cam.updateProjectionMatrix();

      let desiredPos, desiredLook;
      const pitchLift = inp.camPitch * 4.5;

      if (mode === 0) {
        const dist = v ? (v.spec.kind === 'bike' ? 7.4 : 9.6) : 6.4;
        const height = (v ? (v.spec.kind === 'bike' ? 2.8 : 3.4) : 2.9) + pitchLift;
        desiredPos = new THREE.Vector3(p.x - fx * dist, p.y + height, p.z - fz * dist);
        desiredLook = new THREE.Vector3(p.x + fx * 6, p.y + 1.5, p.z + fz * 6);
      } else if (mode === 1) {
        const dist = v ? 6.0 : 4.8;
        desiredPos = new THREE.Vector3(p.x - fx * dist, p.y + 1.75 + pitchLift * 0.5, p.z - fz * dist);
        desiredLook = new THREE.Vector3(p.x + fx * 11, p.y + 1.35, p.z + fz * 11);
      } else if (mode === 2) {
        const h = v ? (v.spec.kind === 'bike' ? 1.55 : 1.72) : 1.72;
        const off = v ? 0.55 : 0.25;
        desiredPos = new THREE.Vector3(p.x + fx * off, p.y + h, p.z + fz * off);
        desiredLook = new THREE.Vector3(p.x + fx * 18, p.y + h - 0.15, p.z + fz * 18);
      } else {
        desiredPos = new THREE.Vector3(p.x - fx * 12, p.y + 28, p.z - fz * 12);
        desiredLook = new THREE.Vector3(p.x + fx * 6, p.y, p.z + fz * 6);
      }

      const rate = mode === 2 ? 1 : Math.min(1, dt * 9);
      this.camPosSmooth.lerp(desiredPos, rate);
      this.camLookSmooth.lerp(desiredLook, Math.min(1, dt * 11));
      cam.position.copy(this.camPosSmooth);
      cam.lookAt(this.camLookSmooth);
    },

    drawMinimap() {
      const ctx = this.mapCtx;
      const W = this.mapCanvas.width, H = this.mapCanvas.height;
      const cx = W / 2, cy = H / 2, scale = 0.44;
      const p = NH.Entities.player;
      const r = p.vehicle ? p.rotY : NH.Input.camYaw;
      const sinR = Math.sin(r), cosR = Math.cos(r);

      const toMap = (wx, wz) => {
        const dx = wx - p.x, dz = wz - p.z;
        return [cx + (dx * (-cosR) + dz * sinR) * scale, cy - (dx * sinR + dz * cosR) * scale];
      };

      ctx.fillStyle = '#060817';
      ctx.fillRect(0, 0, W, H);

      ctx.strokeStyle = 'rgba(0, 243, 255, 0.28)';
      ctx.lineWidth = 5;
      NH.World.activeRoadLines.forEach(rc => {
        let [x1, y1] = toMap(rc, -200), [x2, y2] = toMap(rc, 200);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        [x1, y1] = toMap(-200, rc); [x2, y2] = toMap(200, rc);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      });

      ctx.fillStyle = '#ffd700';
      NH.World.orbs.forEach(o => {
        if (o.collected) return;
        const [mx, my] = toMap(o.x, o.z);
        if (mx > 0 && mx < W && my > 0 && my < H) {
          ctx.beginPath(); ctx.arc(mx, my, 2, 0, Math.PI * 2); ctx.fill();
        }
      });

      NH.Entities.vehicles.forEach(v => {
        if (v === p.vehicle) return;
        const [mx, my] = toMap(v.x, v.z);
        if (mx < -5 || mx > W + 5 || my < -5 || my > H + 5) return;
        if (v.spec.kind === 'bike') {
          ctx.fillStyle = '#00f3ff';
          ctx.beginPath(); ctx.arc(mx, my, 3, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.fillStyle = v.isAI ? '#9d7bff' : '#ff00aa';
          ctx.fillRect(mx - 2.6, my - 2.6, 5.2, 5.2);
        }
      });

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(cx, cy - 5); ctx.lineTo(cx - 4, cy + 4); ctx.lineTo(cx + 4, cy + 4);
      ctx.closePath(); ctx.fill();
    },

    animate() {
      requestAnimationFrame(() => this.animate());
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const elapsed = this.clock.elapsedTime;
      const Gfx = NH.Gfx;

      if (!this.started) {
        Gfx.camera.position.set(Math.sin(elapsed * 0.25) * 34, 15, Math.cos(elapsed * 0.25) * 34);
        Gfx.camera.lookAt(0, 3, 0);
        this.updatePedestrians(dt);
        this.updateEffects(dt, elapsed);
        Gfx.renderer.render(Gfx.scene, Gfx.camera);
        return;
      }

      if (NH.Entities.player.vehicle) {
        this.updateDrivenVehicle(NH.Entities.player.vehicle, dt);
      } else {
        this.updateOnFoot(dt);
      }

      this.updateOtherVehicles(dt);
      this.updatePedestrians(dt);
      this.updateEffects(dt, elapsed);
      this.updateCamera(dt);
      NH.UI.updateHUD();
      this.drawMinimap();

      Gfx.renderer.render(Gfx.scene, Gfx.camera);
    }
  };

  NH.Game = Game;
  window.addEventListener('DOMContentLoaded', () => Game.boot());
})(window.NH);
