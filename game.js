(() => {
  "use strict";

  const canvas = document.querySelector("#game");
  const ctx = canvas.getContext("2d");
  const startButton = document.querySelector("#startButton");
  const pauseButton = document.querySelector("#pauseButton");
  const muteButton = document.querySelector("#muteButton");
  const modeButton = document.querySelector("#modeButton");
  const modeBadge = document.querySelector("#modeBadge");
  const statusText = document.querySelector("#statusText");

  const WIDTH = canvas.width;
  const HEIGHT = canvas.height;
  const GROUND = 222;
  const ROUND_TIME = 120;
  const FIXED_STEP = 1 / 60;
  const SHOCK_COOLDOWN = 150;   // 冲击波冷却（2.5 秒）
  const SHOCK_WINDUP = 14;      // 蓄力帧数
  const SHOCK_DAMAGE = 18;
  const SHOCK_SPEED = 3.4;
  const CONTROL_KEYS = new Set([
    "KeyA", "KeyD", "KeyW", "KeyS", "KeyJ", "KeyK",
    "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter", "NumpadEnter", "ShiftRight",
    "Space", "KeyP", "KeyR", "KeyM", "KeyT"
  ]);

  const panFor = (x) => (x / WIDTH) * 2 - 1;

  // ---- 音效引擎：WebAudio 实时合成，无外部素材 ----
  const AudioFX = (() => {
    let ac = null;
    let master = null;
    let noiseBuf = null;
    let muted = false;

    function ensure() {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ac = new AC();
        master = ac.createGain();
        master.gain.value = muted ? 0 : 0.3;
        // 限幅器：多音效叠加时不爆音。
        const comp = ac.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 20;
        comp.ratio.value = 5;
        comp.attack.value = 0.003;
        comp.release.value = 0.25;
        master.connect(comp).connect(ac.destination);
        const len = Math.floor(ac.sampleRate * 0.6);
        noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
      }
      if (ac.state === "suspended") ac.resume();
      return ac;
    }

    // 按声源横向位置做立体声定位，输出节点按需分叉。
    function outNode(pan) {
      if (typeof pan !== "number" || !ac.createStereoPanner) return master;
      const panner = ac.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      panner.connect(master);
      return panner;
    }

    function tone(opts) {
      if (!ensure()) return;
      const t0 = ac.currentTime + (opts.delay || 0);
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = opts.type || "square";
      osc.frequency.setValueAtTime(opts.freq, t0);
      if (opts.endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(1, opts.endFreq), t0 + opts.dur);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(opts.vol || 0.25, t0 + (opts.attack || 0.005));
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
      osc.connect(gain).connect(outNode(opts.pan));
      osc.start(t0);
      osc.stop(t0 + opts.dur + 0.02);
    }

    function noise(opts) {
      if (!ensure()) return;
      const t0 = ac.currentTime + (opts.delay || 0);
      const src = ac.createBufferSource();
      src.buffer = noiseBuf;
      const filter = ac.createBiquadFilter();
      filter.type = opts.filterType || "lowpass";
      filter.frequency.setValueAtTime(opts.filter || 1200, t0);
      if (opts.endFilter) filter.frequency.exponentialRampToValueAtTime(Math.max(60, opts.endFilter), t0 + opts.dur);
      filter.Q.value = opts.q || 1;
      const gain = ac.createGain();
      gain.gain.setValueAtTime(opts.vol || 0.3, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + opts.dur);
      src.connect(filter).connect(gain).connect(outNode(opts.pan));
      src.start(t0);
      src.stop(t0 + opts.dur + 0.02);
    }

    return {
      unlock() { ensure(); },
      isMuted() { return muted; },
      toggle() {
        muted = !muted;
        if (master) master.gain.value = muted ? 0 : 0.3;
        return muted;
      },
      swing(pan) {
        noise({ dur: 0.1, vol: 0.22, filterType: "bandpass", filter: 1800, endFilter: 600, q: 1.4, pan });
      },
      hit(pan) {
        noise({ dur: 0.16, vol: 0.5, filter: 2200, endFilter: 300, pan });
        tone({ freq: 170, endFreq: 55, type: "square", dur: 0.16, vol: 0.4, pan });
      },
      block(pan) {
        tone({ freq: 900, endFreq: 1500, type: "triangle", dur: 0.09, vol: 0.22, pan });
        noise({ dur: 0.08, vol: 0.2, filterType: "highpass", filter: 2600, q: 2, pan });
      },
      guardOn(pan) {
        tone({ freq: 620, endFreq: 880, type: "sine", dur: 0.08, vol: 0.12, pan });
      },
      jump(pan) {
        tone({ freq: 300, endFreq: 620, type: "square", dur: 0.11, vol: 0.14, pan });
      },
      land(pan) {
        noise({ dur: 0.09, vol: 0.16, filter: 520, endFilter: 160, pan });
      },
      charge(pan) {
        tone({ freq: 160, endFreq: 760, type: "sawtooth", dur: 0.24, vol: 0.16, attack: 0.04, pan });
      },
      shoot(pan) {
        tone({ freq: 760, endFreq: 180, type: "sawtooth", dur: 0.18, vol: 0.24, pan });
        noise({ dur: 0.18, vol: 0.25, filterType: "bandpass", filter: 1400, endFilter: 400, q: 1.2, pan });
      },
      explode(pan) {
        noise({ dur: 0.42, vol: 0.5, filter: 1600, endFilter: 90, pan });
        tone({ freq: 110, endFreq: 38, type: "sine", dur: 0.34, vol: 0.5, pan });
      },
      fizzle(pan) {
        noise({ dur: 0.22, vol: 0.22, filterType: "bandpass", filter: 1100, endFilter: 220, q: 1.5, pan });
      },
      tick(urgent) {
        tone({ freq: urgent ? 1200 : 880, type: "square", dur: 0.06, vol: urgent ? 0.16 : 0.1 });
      },
      start() {
        [330, 440, 660].forEach((f, i) => tone({ freq: f, type: "square", dur: 0.12, vol: 0.18, delay: i * 0.1 }));
      },
      ko(pan) {
        noise({ dur: 0.5, vol: 0.55, filter: 900, endFilter: 60, pan });
        tone({ freq: 130, endFreq: 34, type: "sawtooth", dur: 0.5, vol: 0.5, pan });
      },
      win() {
        [523, 659, 784, 1047].forEach((f, i) => tone({ freq: f, type: "square", dur: 0.16, vol: 0.2, delay: i * 0.12 + 0.15 }));
      }
    };
  })();

  ctx.imageSmoothingEnabled = false;

  const keys = new Set();
  const pressed = new Set();
  const particles = [];
  const projectiles = [];
  let players = [];
  let gameState = "title";
  let resultText = "";
  let timeLeft = ROUND_TIME;
  let worldTime = 0;
  let shake = 0;
  let lastTime = performance.now();
  let accumulator = 0;
  let lastCountdown = null;
  let singlePlayer = true;
  let hitFlash = 0;
  let hitStop = 0;
  const ai = { timer: 0, move: 0, attack: false, special: false, jump: false };

  const stars = Array.from({ length: 42 }, (_, i) => ({
    x: (i * 83 + 17) % WIDTH,
    y: 12 + ((i * 47) % 118),
    phase: i % 4
  }));

  const skyline = Array.from({ length: 25 }, (_, i) => ({
    x: i * 21 - 5,
    w: 15 + (i * 7) % 13,
    h: 23 + (i * 19) % 65,
    antenna: i % 4 === 0
  }));

  function createPlayer(id) {
    const azure = id === 0;
    return {
      id,
      name: azure ? "AZURE" : "EMBER",
      x: azure ? 100 : 360,
      y: GROUND - 36,
      w: 20,
      h: 36,
      vx: 0,
      vy: 0,
      hp: 100,
      hpTrail: 100,
      facing: azure ? 1 : -1,
      color: azure ? "#25b9c2" : "#e76f3c",
      light: azure ? "#62f5e8" : "#ffc069",
      dark: azure ? "#176076" : "#8d3840",
      controls: azure
        ? { left: ["KeyA"], right: ["KeyD"], jump: ["KeyW"], guard: ["KeyS"], attack: ["KeyJ"], special: ["KeyK"] }
        : { left: ["ArrowLeft"], right: ["ArrowRight"], jump: ["ArrowUp"], guard: ["ArrowDown"], attack: ["Enter", "NumpadEnter"], special: ["ShiftRight"] },
      onGround: true,
      guarding: false,
      attackTimer: 0,
      attackCooldown: 0,
      attackConnected: false,
      shockCooldown: 0,
      shockTimer: 0,
      shockFired: false,
      stunTimer: 0,
      flashTimer: 0,
      walkTime: 0
    };
  }

  function resetPlayers() {
    players = [createPlayer(0), createPlayer(1)];
  }

  function down(codes) {
    return codes.some((code) => keys.has(code));
  }

  function justPressed(codes) {
    return codes.some((code) => pressed.has(code));
  }

  function setStatus(text) {
    statusText.textContent = text;
  }

  function syncButtons() {
    pauseButton.disabled = gameState === "title" || gameState === "over";
    pauseButton.innerHTML = gameState === "paused" ? "继续 <kbd>P</kbd>" : "暂停 <kbd>P</kbd>";
    startButton.innerHTML = gameState === "title"
      ? "开始战斗 <kbd>Space</kbd>"
      : "重新开始 <kbd>R</kbd>";
  }

  function syncMuteButton() {
    const muted = AudioFX.isMuted();
    muteButton.innerHTML = muted ? "静音 <kbd>M</kbd>" : "音效 <kbd>M</kbd>";
    muteButton.setAttribute("aria-pressed", String(muted));
  }

  function toggleMute() {
    const muted = AudioFX.toggle();
    syncMuteButton();
    if (!muted) AudioFX.tick(false);
  }

  function clearAIControls() {
    if (!players[1]) return;
    const c = players[1].controls;
    const codes = [...c.left, ...c.right, ...c.jump, ...c.guard, ...c.attack, ...c.special];
    for (const code of codes) {
      keys.delete(code);
      pressed.delete(code);
    }
  }

  function syncModeButton() {
    modeButton.innerHTML = singlePlayer ? "模式：单人 AI <kbd>T</kbd>" : "模式：双人 <kbd>T</kbd>";
    modeButton.setAttribute("aria-pressed", String(singlePlayer));
    modeBadge.textContent = singlePlayer ? "VS CPU" : "LOCAL 2P";
  }

  function toggleMode() {
    singlePlayer = !singlePlayer;
    clearAIControls();
    syncModeButton();
  }

  function startGame() {
    resetPlayers();
    particles.length = 0;
    projectiles.length = 0;
    timeLeft = ROUND_TIME;
    resultText = "";
    shake = 0;
    hitFlash = 0;
    hitStop = 0;
    ai.timer = 0;
    ai.move = 0;
    ai.attack = false;
    ai.special = false;
    ai.jump = false;
    gameState = "playing";
    AudioFX.unlock();
    AudioFX.start();
    setStatus("交战中 · 击倒对方，或在倒计时结束时保持血量优势");
    syncButtons();
    canvas.focus();
  }

  function togglePause() {
    if (gameState === "playing") {
      gameState = "paused";
      setStatus("战斗暂停 · 按 P 或点击继续");
    } else if (gameState === "paused") {
      gameState = "playing";
      setStatus("交战中 · 击倒对方，或在倒计时结束时保持血量优势");
      canvas.focus();
    }
    syncButtons();
  }

  function finishGame(text) {
    if (gameState === "over") return;
    gameState = "over";
    resultText = text;
    AudioFX.ko();
    AudioFX.win();
    setStatus(`${text} · 按 Space 或 R 再来一局`);
    syncButtons();
  }

  function spawnImpact(x, y, color, blocked) {
    const count = blocked ? 6 : 13;
    for (let i = 0; i < count; i += 1) {
      const angle = (Math.PI * 2 * i) / count;
      const speed = 0.7 + (i % 4) * 0.42;
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 0.8,
        life: 15 + (i % 5) * 3,
        maxLife: 27,
        size: i % 3 === 0 ? 3 : 2,
        color: i % 3 === 0 ? "#f5ffff" : color
      });
    }
  }

  function updatePlayer(player, opponent) {
    player.attackCooldown = Math.max(0, player.attackCooldown - 1);
    player.flashTimer = Math.max(0, player.flashTimer - 1);
    player.stunTimer = Math.max(0, player.stunTimer - 1);
    player.shockCooldown = Math.max(0, player.shockCooldown - 1);
    player.hpTrail = Math.max(player.hp, player.hpTrail - 0.6);
    const c = player.controls;
    const pan = panFor(player.x + player.w / 2);

    const wasGuarding = player.guarding;
    player.guarding = down(c.guard) && player.onGround && player.attackTimer <= 0 && player.stunTimer <= 0;
    if (!wasGuarding && player.guarding) AudioFX.guardOn(pan);

    if (player.stunTimer <= 0) {
      if (justPressed(c.attack) && player.attackCooldown <= 0 && !player.guarding && player.shockTimer <= 0) {
        player.attackTimer = 22;
        player.attackCooldown = 31;
        player.attackConnected = false;
        player.vx = player.facing * 0.8;
        AudioFX.swing(pan);
      }
      if (justPressed(c.special) && player.shockCooldown <= 0 && player.attackTimer <= 0 && !player.guarding && player.shockTimer <= 0) {
        player.shockTimer = SHOCK_WINDUP;
        player.shockFired = false;
        player.shockCooldown = SHOCK_COOLDOWN;
        player.vx = player.facing * 0.4;
        AudioFX.charge(pan);
      }

      if (player.shockTimer > 0) {
        player.shockTimer -= 1;
        if (!player.shockFired && player.shockTimer <= 7) {
          spawnShockwave(player);
          player.shockFired = true;
        }
        // 蓄力吸能：粒子向手部收拢。
        if (player.shockTimer % 2 === 0) spawnChargeSpark(player);
        player.vx *= 0.85;
      } else if (player.attackTimer > 0) {
        player.attackTimer -= 1;
        player.vx *= 0.88;
      } else if (player.guarding) {
        player.vx = 0;
      } else {
        const direction = Number(down(c.right)) - Number(down(c.left));
        player.vx = direction * 1.65;
        if (direction !== 0) {
          player.facing = direction;
          player.walkTime += 1;
        }
        if (justPressed(c.jump) && player.onGround) {
          player.vy = -7.1;
          player.onGround = false;
          AudioFX.jump(pan);
        }
      }
    } else {
      player.guarding = false;
      player.vx *= 0.91;
    }

    const wasOnGround = player.onGround;
    const fallSpeed = player.vy;
    player.vy += 0.42;
    player.x += player.vx;
    player.y += player.vy;
    player.x = Math.max(9, Math.min(WIDTH - player.w - 9, player.x));

    if (player.y + player.h >= GROUND) {
      player.y = GROUND - player.h;
      player.vy = 0;
      player.onGround = true;
      if (!wasOnGround && fallSpeed > 2.4) {
        spawnLandingDust(player);
        AudioFX.land(pan);
      }
    } else {
      player.onGround = false;
    }

    // 防御时未主动转向，机体会自动面向逼近的对手。
    if (player.guarding) player.facing = opponent.x > player.x ? 1 : -1;
  }

  function spawnChargeSpark(player) {
    const hx = player.x + player.w / 2 + player.facing * 15;
    const hy = player.y + 10;
    const angle = Math.random() * Math.PI * 2;
    const radius = 14 + Math.random() * 8;
    particles.push({
      x: hx + Math.cos(angle) * radius,
      y: hy + Math.sin(angle) * radius,
      vx: -Math.cos(angle) * 1.5,
      vy: -Math.sin(angle) * 1.5,
      life: 10, maxLife: 10, size: 1,
      color: player.light
    });
  }

  function spawnLandingDust(player) {
    const x = player.x + player.w / 2;
    for (let i = 0; i < 5; i += 1) {
      particles.push({
        x: x + (Math.random() - 0.5) * 14,
        y: GROUND - 1,
        vx: (Math.random() - 0.5) * 1.6,
        vy: -0.3 - Math.random() * 0.7,
        life: 12 + Math.random() * 6,
        maxLife: 18, size: 2,
        color: "#5d7386"
      });
    }
  }

  // AI 通过模拟按键驱动右侧机体，复用同一套输入状态机。
  function aiControl() {
    if (!singlePlayer || !players[1]) return;
    const me = players[1];
    const c = me.controls;
    clearAIControls();
    if (gameState !== "playing" || me.hp <= 0 || me.stunTimer > 0) return;

    const foe = players[0];
    const myCx = me.x + me.w / 2;
    const foeCx = foe.x + foe.w / 2;
    const dx = foeCx - myCx;
    const adx = Math.abs(dx);
    const dir = dx >= 0 ? 1 : -1;
    const verticalGap = Math.abs((me.y + me.h / 2) - (foe.y + foe.h / 2));

    // 预判朝自己飞来的冲击波：跳跃或举盾。
    const incoming = projectiles.some((pr) => pr.owner !== me.id &&
      Math.abs(pr.x - myCx) < 150 && Math.sign(pr.vx) === Math.sign(myCx - pr.x));
    let guardNow = false;
    if (incoming && Math.random() < 0.16) {
      if (Math.random() < 0.45) ai.jump = true;
      else guardNow = true;
    }
    if (foe.attackTimer > 0 && adx < 62 && Math.random() < 0.22) guardNow = true;

    // 每 8~16 帧重新决策一次，避免逐帧完美反应。
    if (ai.timer <= 0) {
      ai.timer = 8 + Math.floor(Math.random() * 9);
      ai.move = 0;
      ai.attack = false;
      ai.special = false;
      if (adx > 46) ai.move = dir;
      else if (adx < 30) ai.move = -dir;
      if (adx <= 44 && verticalGap < 26 && me.attackCooldown <= 0 && Math.random() < 0.8) {
        ai.attack = true;
        ai.move = 0;
      } else if (adx > 64 && me.shockCooldown <= 0 && Math.random() < 0.35) {
        ai.special = true;
        ai.move = 0;
      }
    } else {
      ai.timer -= 1;
    }

    if (guardNow) keys.add(c.guard[0]);
    if (ai.move > 0) keys.add(c.right[0]);
    else if (ai.move < 0) keys.add(c.left[0]);
    if (ai.attack) {
      me.facing = dir;
      pressed.add(c.attack[0]);
      ai.attack = false;
    }
    if (ai.special) {
      me.facing = dir;
      pressed.add(c.special[0]);
      ai.special = false;
    }
    if (ai.jump) {
      pressed.add(c.jump[0]);
      ai.jump = false;
    }
  }

  function resolveBodyCollision() {
    const [a, b] = players;
    const verticalOverlap = a.y < b.y + b.h && a.y + a.h > b.y;
    if (!verticalOverlap) return;
    const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    if (overlap <= 0) return;
    const push = overlap / 2 + 0.1;
    if (a.x < b.x) {
      a.x -= push;
      b.x += push;
    } else {
      a.x += push;
      b.x -= push;
    }
    a.x = Math.max(9, Math.min(WIDTH - a.w - 9, a.x));
    b.x = Math.max(9, Math.min(WIDTH - b.w - 9, b.x));
  }

  function isFacingTarget(attacker, defender) {
    const delta = defender.x - attacker.x;
    return attacker.facing === 1 ? delta >= -4 : delta <= 4;
  }

  function checkAttack(attacker, defender) {
    if (attacker.attackTimer > 13 || attacker.attackTimer < 7 || attacker.attackConnected) return;
    const centerDistance = Math.abs((attacker.x + attacker.w / 2) - (defender.x + defender.w / 2));
    const verticalDistance = Math.abs((attacker.y + attacker.h / 2) - (defender.y + defender.h / 2));
    if (centerDistance > 43 || verticalDistance > 29 || !isFacingTarget(attacker, defender)) return;

    attacker.attackConnected = true;
    const blocked = defender.guarding && isFacingTarget(defender, attacker);
    const pan = panFor(defender.x + defender.w / 2);
    if (blocked) AudioFX.block(pan); else AudioFX.hit(pan);
    const damage = blocked ? 3 : 12;
    defender.hp = Math.max(0, defender.hp - damage);
    defender.vx = attacker.facing * (blocked ? 1.25 : 2.8);
    defender.vy = blocked ? -0.5 : -2.1;
    defender.stunTimer = blocked ? 5 : 12;
    defender.flashTimer = blocked ? 4 : 9;
    shake = blocked ? 2 : 5;
    hitStop = blocked ? 1 : 3;
    hitFlash = blocked ? 3 : 7;
    spawnImpact(defender.x + defender.w / 2, defender.y + 15, blocked ? "#6dfaff" : "#ffcf70", blocked);

    if (defender.hp <= 0) {
      defender.guarding = false;
      finishGame(`${attacker.name} WINS`);
    }
  }

  function spawnShockwave(player) {
    const cx = player.x + player.w / 2 + player.facing * 20;
    const cy = player.y + 14;
    projectiles.push({
      x: cx,
      y: cy,
      vx: player.facing * SHOCK_SPEED,
      owner: player.id,
      facing: player.facing,
      life: 95,
      w: 22,
      h: 14,
      color: player.color,
      light: player.light,
      hit: false
    });
    // 炮口爆发粒子。
    for (let i = 0; i < 12; i += 1) {
      particles.push({
        x: cx, y: cy,
        vx: player.facing * (0.6 + Math.random() * 1.4) + (Math.random() - 0.5) * 0.9,
        vy: (Math.random() - 0.5) * 1.8,
        life: 14 + Math.random() * 9,
        maxLife: 24,
        size: i % 3 === 0 ? 3 : 2,
        color: i % 2 ? player.light : "#f4ffff"
      });
    }
    shake = Math.max(shake, 3);
    AudioFX.shoot(panFor(cx));
  }

  function spawnShockExplosion(x, y, color, loud = true) {
    for (let i = 0; i < 20; i += 1) {
      const angle = (Math.PI * 2 * i) / 20;
      const speed = 0.7 + (i % 5) * 0.32;
      particles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 16 + (i % 4) * 4,
        maxLife: 32,
        size: i % 3 === 0 ? 3 : 2,
        color: i % 3 === 0 ? "#f4ffff" : color
      });
    }
    shake = Math.max(shake, loud ? 4 : 1);
    if (loud) AudioFX.explode(panFor(x));
    else AudioFX.fizzle(panFor(x));
  }

  function updateProjectiles() {
    for (let i = projectiles.length - 1; i >= 0; i -= 1) {
      const pr = projectiles[i];
      pr.x += pr.vx;
      pr.life -= 1;

      // 飞行拖尾。
      if (pr.life % 2 === 0) {
        particles.push({
          x: pr.x - pr.facing * 6,
          y: pr.y + (Math.random() - 0.5) * 9,
          vx: -pr.facing * 0.35,
          vy: (Math.random() - 0.5) * 0.4,
          life: 11, maxLife: 14, size: 2,
          color: Math.random() > 0.5 ? pr.light : pr.color
        });
      }

      // 命中对手。
      const target = players[pr.owner === 0 ? 1 : 0];
      const hitX = pr.x + pr.w / 2 > target.x && pr.x - pr.w / 2 < target.x + target.w;
      const hitY = pr.y + pr.h / 2 > target.y && pr.y - pr.h / 2 < target.y + target.h;
      if (hitX && hitY && !pr.hit && target.hp > 0) {
        pr.hit = true;
        const blocked = target.guarding && isFacingTarget(target, players[pr.owner]);
        if (blocked) AudioFX.block(panFor(target.x + target.w / 2));
        const damage = blocked ? 5 : SHOCK_DAMAGE;
        target.hp = Math.max(0, target.hp - damage);
        target.vx = pr.facing * (blocked ? 1.5 : 3.6);
        target.vy = blocked ? -0.8 : -2.8;
        target.stunTimer = blocked ? 7 : 16;
        target.flashTimer = blocked ? 5 : 11;
        shake = blocked ? 3 : 7;
        hitStop = blocked ? 2 : 4;
        hitFlash = blocked ? 4 : 9;
        spawnImpact(target.x + target.w / 2, target.y + 15, blocked ? "#6dfaff" : pr.light, blocked);
        spawnShockExplosion(pr.x, pr.y, pr.light);
        projectiles.splice(i, 1);
        if (target.hp <= 0) {
          target.guarding = false;
          finishGame(`${players[pr.owner].name} WINS`);
        }
        continue;
      }

      if (pr.life <= 0 || pr.x < -40 || pr.x > WIDTH + 40) {
        spawnShockExplosion(pr.x, pr.y, pr.light, false);
        projectiles.splice(i, 1);
      }
    }
  }

  function updateParticles() {
    for (let i = particles.length - 1; i >= 0; i -= 1) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.12;
      p.vx *= 0.97;
      p.life -= 1;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function update() {
    // 命中顿帧：短暂冻结更新，强化打击感。
    if (hitStop > 0) {
      hitStop -= 1;
      pressed.clear();
      return;
    }
    timeLeft = Math.max(0, timeLeft - FIXED_STEP);
    const countdown = Math.ceil(timeLeft);
    if (countdown !== lastCountdown && countdown > 0 && countdown <= 10) AudioFX.tick(countdown <= 3);
    lastCountdown = countdown;
    aiControl();
    updatePlayer(players[0], players[1]);
    updatePlayer(players[1], players[0]);
    resolveBodyCollision();
    checkAttack(players[0], players[1]);
    checkAttack(players[1], players[0]);
    updateProjectiles();
    updateParticles();
    shake = Math.max(0, shake - 0.5);
    hitFlash = Math.max(0, hitFlash - 1);

    if (timeLeft <= 0 && gameState === "playing") {
      const [a, b] = players;
      finishGame(a.hp === b.hp ? "DRAW GAME" : `${a.hp > b.hp ? a.name : b.name} WINS`);
    }
    pressed.clear();
  }

  function rect(x, y, w, h, color) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  function drawBackground() {
    rect(0, 0, WIDTH, HEIGHT, "#080d20");
    rect(0, 86, WIDTH, 136, "#0c1429");
    rect(0, 142, WIDTH, 80, "#111b30");

    // 像素月亮与星空。
    rect(374, 43, 30, 30, "#cad8cf");
    rect(370, 47, 38, 22, "#cad8cf");
    rect(378, 39, 22, 38, "#cad8cf");
    rect(382, 47, 7, 6, "#9caeae");
    rect(396, 59, 5, 5, "#9caeae");
    for (const star of stars) {
      const bright = (Math.floor(worldTime * 2) + star.phase) % 4 !== 0;
      rect(star.x, star.y, star.phase === 0 ? 2 : 1, 1, bright ? "#7d9cae" : "#3a536b");
    }

    // 远景工业城市。
    for (let i = 0; i < skyline.length; i += 1) {
      const b = skyline[i];
      const y = 193 - b.h;
      rect(b.x, y, b.w, b.h, i % 2 ? "#14243a" : "#101e33");
      if (b.antenna) rect(b.x + b.w / 2, y - 9, 1, 9, "#263a50");
      for (let wy = y + 7; wy < 188; wy += 10) {
        for (let wx = b.x + 4; wx < b.x + b.w - 2; wx += 7) {
          if ((wx + wy + i) % 3 !== 0) rect(wx, wy, 2, 2, (i + wy) % 4 ? "#2b4855" : "#a07148");
        }
      }
    }

    rect(0, 192, WIDTH, 3, "#253b4a");
    for (let x = 0; x < WIDTH; x += 32) {
      rect(x, 184, 3, 38, "#1a2a3a");
      rect(x + 3, 188, 24, 2, "#1a2a3a");
    }

    // 对战平台。
    rect(0, GROUND, WIDTH, HEIGHT - GROUND, "#121a29");
    rect(0, GROUND, WIDTH, 3, "#405366");
    rect(0, GROUND + 3, WIDTH, 2, "#1d2b3b");
    for (let x = 0; x < WIDTH; x += 40) {
      rect(x + 2, GROUND + 10, 35, 2, "#263346");
      rect(x + 5, GROUND + 25, 2, 2, "#344257");
      rect(x + 31, GROUND + 25, 2, 2, "#344257");
    }
    for (let x = 14; x < 64; x += 12) rect(x, GROUND + 5, 7, 3, "#8f7539");
    for (let x = WIDTH - 62; x < WIDTH - 12; x += 12) rect(x, GROUND + 5, 7, 3, "#8f7539");
    rect(WIDTH / 2 - 1, GROUND + 12, 2, 14, "#27364a");
  }

  function drawMech(p) {
    const cx = Math.round(p.x + p.w / 2);
    const feet = Math.round(p.y + p.h);
    const moving = Math.abs(p.vx) > 0.4 && p.onGround && p.stunTimer <= 0;
    const bob = !moving && p.onGround ? Math.floor((Math.sin(worldTime * 5 + p.id) + 1) * 0.5) : 0;
    const stride = moving ? (Math.floor(p.walkTime / 6) % 2 === 0 ? 2 : -2) : 0;
    const flash = p.flashTimer > 0 && Math.floor(p.flashTimer / 2) % 2 === 0;
    const body = flash ? "#f5ffff" : p.color;
    const light = flash ? "#ffffff" : p.light;

    rect(cx - 13, GROUND + 1, 26, 3, "#05091499");
    rect(cx - 8, GROUND + 4, 16, 1, "#05091488");

    ctx.save();
    ctx.translate(cx, feet - bob);
    ctx.scale(p.facing, 1);

    if (p.hp <= 0) {
      rect(-15, -9, 26, 7, "#050914");
      rect(-12, -8, 20, 5, p.dark);
      rect(7, -7, 10, 4, body);
      rect(-7, -13, 10, 5, "#050914");
      rect(-5, -12, 7, 3, body);
      rect(13, -4, 3, 2, "#ffb45e");
      ctx.restore();
      return;
    }

    // 腿部：行走交替、跳跃收腿。
    const legLift = p.onGround ? 0 : 3;
    rect(-8 + stride, -12, 6, 10 - legLift, "#050914");
    rect(-6 + stride, -11, 3, 7 - legLift, p.dark);
    rect(-9 + stride, -3 - legLift, 8, 3, "#050914");
    rect(-8 + stride, -3 - legLift, 6, 2, p.color);
    rect(2 - stride, -12, 6, 10 - legLift, "#050914");
    rect(3 - stride, -11, 3, 7 - legLift, body);
    rect(1 - stride, -3 - legLift, 9, 3, "#050914");
    rect(2 - stride, -3 - legLift, 7, 2, light);

    // 背包、躯干和胸部能量核心。
    rect(-12, -27, 5, 12, "#050914");
    rect(-11, -25, 3, 8, p.dark);
    rect(-9, -29, 18, 16, "#050914");
    rect(-7, -27, 14, 12, body);
    rect(-5, -25, 10, 5, p.dark);
    rect(-3, -24, 6, 4, light);
    rect(-1, -23, 2, 2, "#f4ffff");
    rect(-7, -16, 14, 3, p.dark);

    // 头部与单色目镜。
    rect(-6, -37, 13, 9, "#050914");
    rect(-4, -35, 10, 6, body);
    rect(0, -34, 6, 3, "#07151f");
    rect(2, -34, 4, 2, light);
    rect(-3, -40, 2, 3, "#050914");
    rect(-3, -40, 2, 1, light);

    // 后臂。
    rect(-13, -27, 5, 12, "#050914");
    rect(-12, -25, 3, 7, p.dark);
    rect(-12, -18, 4, 4, "#050914");

    if (p.guarding) {
      // 像素护盾：格挡判定与视觉状态保持一致。
      rect(7, -28, 6, 12, "#050914");
      rect(8, -26, 4, 8, light);
      ctx.globalAlpha = 0.28;
      rect(13, -36, 5, 31, light);
      rect(18, -31, 4, 22, light);
      rect(22, -26, 2, 12, light);
      ctx.globalAlpha = 1;
      rect(13, -36, 5, 2, light);
      rect(13, -7, 5, 2, light);
      rect(18, -31, 2, 22, light);
    } else if (p.attackTimer > 0) {
      const extension = p.attackTimer <= 16 && p.attackTimer >= 7 ? 10 : 4;
      rect(7, -27, 8 + extension, 7, "#050914");
      rect(8, -26, 6 + extension, 4, body);
      rect(14 + extension, -28, 7, 8, "#050914");
      rect(15 + extension, -26, 5, 4, light);
      if (extension === 10) {
        rect(22 + extension, -27, 8, 2, "#fff4c4");
        rect(29 + extension, -29, 3, 6, p.light);
        rect(24, -36, 3, 3, p.light);
        rect(29, -19, 2, 2, "#fff4c4");
        // 斩击弧光。
        ctx.globalAlpha = 0.32;
        rect(20, -35, 20, 3, p.light);
        rect(26, -32, 15, 2, "#fff4c4");
        rect(18, -22, 22, 2, p.light);
        ctx.globalAlpha = 1;
      }
    } else {
      rect(7, -27, 6, 12, "#050914");
      rect(8, -25, 4, 8, body);
      rect(8, -18, 5, 4, "#050914");
      rect(9, -17, 3, 2, light);
    }

    // 冲击波蓄力辉光（手部能量积聚）。
    if (p.shockTimer > 0) {
      const charge = 1 - p.shockTimer / SHOCK_WINDUP;
      const r = 2 + Math.round(charge * 6);
      ctx.globalAlpha = 0.32 + charge * 0.5;
      rect(18 - r, -27 - r, r * 2, r * 2, p.light);
      ctx.globalAlpha = 0.9;
      rect(17, -28, 4, 4, "#f4ffff");
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      rect(p.x, p.y, p.size, p.size, p.color);
    }
    ctx.globalAlpha = 1;
  }

  function drawProjectiles() {
    for (const pr of projectiles) {
      const pulse = 0.6 + 0.4 * Math.sin(worldTime * 20);
      const halfW = pr.w / 2;
      const halfH = pr.h / 2;
      ctx.save();
      ctx.translate(Math.round(pr.x), Math.round(pr.y));
      // 外发光。
      ctx.globalAlpha = 0.25 + 0.2 * pulse;
      rect(-halfW - 5, -halfH - 5, pr.w + 10, pr.h + 10, pr.light);
      ctx.globalAlpha = 1;
      // 主体能量核。
      rect(-halfW, -halfH, pr.w, pr.h, pr.color);
      rect(-halfW + 2, -halfH + 2, pr.w - 4, pr.h - 4, pr.light);
      rect(-halfW + 3, -halfH + 3, pr.w - 6, 2, "#f4ffff");
      // 前缘高亮。
      const edgeX = pr.facing * halfW - (pr.facing > 0 ? 0 : 3);
      rect(edgeX, -halfH + 1, 3, pr.h - 2, "#f4ffff");
      ctx.restore();
    }
    ctx.globalAlpha = 1;
  }

  function drawHealthBar(player, x, alignRight) {
    const width = 166;
    const inner = width - 4;
    const hpWidth = Math.round(inner * player.hp / 100);
    const trailWidth = Math.round(inner * player.hpTrail / 100);
    rect(x, 17, width, 13, "#050914");
    rect(x + 2, 19, inner, 9, "#273044");
    // 受伤残影：掉血后缓慢回落的浅色条。
    if (trailWidth > hpWidth) {
      const tw = trailWidth - hpWidth;
      const tx = alignRight ? x + 2 + inner - trailWidth : x + 2 + hpWidth;
      rect(tx, 19, tw, 9, "#8c3641");
    }
    if (alignRight) {
      rect(x + width - 2 - hpWidth, 19, hpWidth, 9, player.color);
      rect(x + width - 2 - hpWidth, 19, hpWidth, 2, player.light);
    } else {
      rect(x + 2, 19, hpWidth, 9, player.color);
      rect(x + 2, 19, hpWidth, 2, player.light);
    }
    for (let tick = 1; tick < 10; tick += 1) rect(x + tick * 16, 19, 1, 9, "#08101a55");
    // 冲击波冷却条：就绪时闪烁提示。
    const spReady = player.shockCooldown <= 0;
    const spRatio = 1 - player.shockCooldown / SHOCK_COOLDOWN;
    const spWidth = Math.max(0, Math.round((width - 4) * spRatio));
    const spColor = spReady && Math.floor(worldTime * 6) % 2 === 0 ? "#fff4c4" : player.light;
    rect(x, 32, width, 4, "#050914");
    rect(x + 2, 33, width - 4, 2, "#1a2536");
    if (alignRight) {
      rect(x + width - 2 - spWidth, 33, spWidth, 2, spColor);
    } else {
      rect(x + 2, 33, spWidth, 2, spColor);
    }
    ctx.fillStyle = player.light;
    ctx.font = "bold 8px monospace";
    ctx.textAlign = alignRight ? "right" : "left";
    ctx.fillText(`0${player.id + 1} / ${player.name}`, alignRight ? x + width : x, 8);
    ctx.fillStyle = "#dce9ed";
    ctx.textAlign = alignRight ? "left" : "right";
    ctx.fillText(String(player.hp).padStart(3, "0"), alignRight ? x : x + width, 39);
  }

  function drawHUD() {
    drawHealthBar(players[0], 14, false);
    drawHealthBar(players[1], WIDTH - 180, true);
    rect(218, 5, 44, 29, "#050914");
    rect(220, 7, 40, 25, "#18253a");
    ctx.textAlign = "center";
    ctx.fillStyle = timeLeft <= 10 && Math.floor(worldTime * 4) % 2 ? "#ff765f" : "#eff7ec";
    ctx.font = "bold 16px monospace";
    ctx.fillText(String(Math.ceil(timeLeft)).padStart(2, "0"), WIDTH / 2, 25);
    ctx.font = "6px monospace";
    ctx.fillStyle = "#6d8296";
    ctx.fillText("SECONDS", WIDTH / 2, 43);
  }

  function drawOverlay(title, subtitle, prompt, accent) {
    ctx.globalAlpha = 0.76;
    rect(0, 0, WIDTH, HEIGHT, "#050914");
    ctx.globalAlpha = 1;
    rect(75, 65, 330, 128, "#050914");
    rect(77, 67, 326, 124, "#111c30");
    rect(77, 67, 326, 2, accent);
    rect(77, 189, 326, 2, "#263a50");
    ctx.textAlign = "center";
    ctx.fillStyle = accent;
    ctx.font = "bold 24px monospace";
    ctx.fillText(title, WIDTH / 2, 106);
    ctx.fillStyle = "#b7c5d4";
    ctx.font = "bold 10px monospace";
    ctx.fillText(subtitle, WIDTH / 2, 130);
    ctx.fillStyle = "#72869b";
    ctx.font = "8px monospace";
    ctx.fillText(prompt, WIDTH / 2, 153);
    if (Math.floor(worldTime * 2) % 2 === 0) {
      ctx.fillStyle = "#efffe9";
      ctx.font = "bold 9px monospace";
      ctx.fillText(gameState === "paused" ? "PRESS P / CLICK RESUME" : "PRESS SPACE / CLICK START", WIDTH / 2, 175);
    }
  }

  function render() {
    ctx.save();
    if (shake > 0 && gameState === "playing") {
      ctx.translate(Math.round((Math.random() - 0.5) * shake), Math.round((Math.random() - 0.5) * shake));
    }
    drawBackground();
    drawMech(players[0]);
    drawMech(players[1]);
    drawParticles();
    drawProjectiles();
    ctx.restore();
    // 命中闪白：短暂的屏幕高光。
    if (hitFlash > 0) {
      ctx.globalAlpha = Math.min(0.4, hitFlash / 18);
      rect(0, 0, WIDTH, HEIGHT, "#ffffff");
      ctx.globalAlpha = 1;
    }
    drawHUD();

    if (gameState === "title") {
      drawOverlay("PIXEL MECH", singlePlayer ? "DUEL PROTOCOL // PLAYER VS CPU" : "DUEL PROTOCOL // LOCAL TWO PLAYERS", "MOVE  /  JUMP  /  STRIKE  /  GUARD", "#62f5e8");
    } else if (gameState === "paused") {
      drawOverlay("PAUSED", "COMBAT LINK SUSPENDED", "PRESS P TO RESUME", "#ffcf70");
    } else if (gameState === "over") {
      const accent = resultText.startsWith("EMBER") ? "#ffc069" : resultText.startsWith("AZURE") ? "#62f5e8" : "#dce9ed";
      drawOverlay(resultText, "BATTLE COMPLETE", `AZURE ${players[0].hp} HP  //  EMBER ${players[1].hp} HP`, accent);
    }
  }

  function frame(now) {
    const delta = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    worldTime += delta;

    if (gameState === "playing") {
      accumulator += delta;
      while (accumulator >= FIXED_STEP) {
        update();
        accumulator -= FIXED_STEP;
        if (gameState !== "playing") {
          accumulator = 0;
          break;
        }
      }
    } else {
      accumulator = 0;
      pressed.clear();
    }
    render();
    requestAnimationFrame(frame);
  }

  window.addEventListener("keydown", (event) => {
    if (CONTROL_KEYS.has(event.code)) event.preventDefault();
    if (!keys.has(event.code)) pressed.add(event.code);
    keys.add(event.code);

    if (!event.repeat && event.code === "Space" && (gameState === "title" || gameState === "over")) startGame();
    if (!event.repeat && event.code === "KeyR") startGame();
    if (!event.repeat && event.code === "KeyP") togglePause();
    if (!event.repeat && event.code === "KeyM") toggleMute();
    if (!event.repeat && event.code === "KeyT") toggleMode();
  });

  window.addEventListener("keyup", (event) => keys.delete(event.code));
  window.addEventListener("blur", () => {
    keys.clear();
    pressed.clear();
    if (gameState === "playing") togglePause();
  });

  startButton.addEventListener("click", startGame);
  pauseButton.addEventListener("click", togglePause);
  muteButton.addEventListener("click", toggleMute);
  modeButton.addEventListener("click", toggleMode);

  resetPlayers();
  syncButtons();
  syncMuteButton();
  syncModeButton();
  requestAnimationFrame(frame);
})();
