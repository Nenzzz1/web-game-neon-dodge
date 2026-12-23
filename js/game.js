/**
 * NEON DODGER — игровая логика
 * -------------------------------------------------
 * Структура файла:
 *  1. Конфигурация и утилиты
 *  2. Хранилище рекордов (localStorage)
 *  3. Менеджер ввода (клавиатура/тач/мышь)
 *  4. Игровые сущности (Player, Asteroid, Crystal, Particle)
 *  5. Класс Game (цикл, логика, отрисовка)
 *  6. Управление UI и запуск
 */
(() => {
  'use strict';

  // =========================================================
  // 1. КОНФИГУРАЦИЯ И УТИЛИТЫ
  // =========================================================

  /** @type {Object.<string, {label:string, lives:number, baseSpeed:number, spawnEvery:number, maxAsteroids:number, scorePerSec:number}>} */
  const DIFFICULTIES = {
    easy:   { label: 'Новичок', lives: 5, baseSpeed: 150, spawnEvery: 0.95, maxAsteroids: 7,  scorePerSec: 8  },
    normal: { label: 'Пилот',   lives: 3, baseSpeed: 210, spawnEvery: 0.72, maxAsteroids: 10, scorePerSec: 12 },
    hard:   { label: 'Ас',      lives: 2, baseSpeed: 280, spawnEvery: 0.52, maxAsteroids: 13, scorePerSec: 18 }
  };

  const STORAGE_KEY = 'neonDodger.records.v1';
  const MAX_RECORDS = 5;

  /** Ширина/высота игрового поля в логических пикселях */
  const WORLD = { width: 960, height: 600 };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const rand = (min, max) => Math.random() * (max - min) + min;
  const randInt = (min, max) => Math.floor(rand(min, max + 1));

  /** Форматирование времени (секунды -> М:СС) */
  function formatTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  // ---------------------------------------------------------
  // Чистые функции (выделены для тестирования)
  // ---------------------------------------------------------

  /** Проверка столкновения двух кругов */
  function circleHit(x1, y1, r1, x2, y2, r2) {
    const dx = x1 - x2;
    const dy = y1 - y2;
    const rr = r1 + r2;
    return dx * dx + dy * dy <= rr * rr;
  }

  /** Расчёт уровня по очкам (каждые 600 очков) */
  function calcLevel(score) {
    return Math.floor(Math.max(0, score) / 600) + 1;
  }

  /**
   * Сложная формула начисления очков.
   * basePoints — базовые очки (за тик/кристалл)
   * difficultyKey — easy/normal/hard
   * level — текущий уровень
   * combo — серия подборов кристаллов
   * doubleActive — активен ли бафф x2
   */
  function calcScoreGain(basePoints, difficultyKey, level, combo, doubleActive) {
    const diffMul = { easy: 0.9, normal: 1.0, hard: 1.25 }[difficultyKey] || 1.0;
    const levelMul = 1 + Math.max(0, level - 1) * 0.08;
    const comboMul = 1 + Math.min(Math.max(0, combo), 10) * 0.05;
    const buffMul = doubleActive ? 2 : 1;
    return Math.round(basePoints * diffMul * levelMul * comboMul * buffMul);
  }

  /** Стоимость крафта баффов */
  const BUFF_COST = { shield: 3, boost: 2, double: 4 };
  const BUFF_DURATION = { shield: 6, boost: 5, double: 8 };

  /** Можно ли скрафтить бафф */
  function canCraftBuff(buffKey, energy, activeBuffs) {
    const cost = BUFF_COST[buffKey];
    if (!cost) return false;
    if (energy < cost) return false;
    // Разрешаем продлевать/перезапускать, но не блокируем; можно и запретить дубликат
    return true;
  }

  const GameMath = { clamp, randInt, formatTime, circleHit, calcLevel, calcScoreGain, canCraftBuff, BUFF_COST, BUFF_DURATION };


  /** Безопасное чтение JSON из localStorage */
  function safeReadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed ?? fallback;
    } catch (err) {
      // localStorage может быть недоступен (приватный режим / политики)
      return fallback;
    }
  }

  function safeWriteJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      // Молча игнорируем: игра должна работать и без сохранения
    }
  }

  // =========================================================
  // 2. ХРАНИЛИЩЕ РЕКОРДОВ
  // =========================================================

  const Records = {
    load() {
      const data = safeReadJSON(STORAGE_KEY, []);
      if (!Array.isArray(data)) return [];
      return data
        .filter((item) => item && typeof item.score === 'number' && Number.isFinite(item.score))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_RECORDS);
    },

    save(records) {
      safeWriteJSON(STORAGE_KEY, records.slice(0, MAX_RECORDS));
    },

    /** Добавляет результат, возвращает {records, place, isBest} */
    add(entry) {
      const records = this.load();
      const normalized = {
        score: Math.max(0, Math.floor(entry.score)),
        level: Math.max(1, Math.floor(entry.level || 1)),
        difficulty: String(entry.difficulty || 'normal'),
        time: Math.max(0, Math.floor(entry.time || 0)),
        date: new Date().toISOString().slice(0, 10)
      };
      records.push(normalized);
      records.sort((a, b) => b.score - a.score || b.level - a.level);
      const trimmed = records.slice(0, MAX_RECORDS);
      this.save(trimmed);

      // Определяем место добавленной записи (по совпадению значений)
      let place = -1;
      for (let i = 0; i < trimmed.length; i += 1) {
        const r = trimmed[i];
        if (
          r.score === normalized.score &&
          r.level === normalized.level &&
          r.time === normalized.time &&
          r.difficulty === normalized.difficulty &&
          r.date === normalized.date
        ) {
          place = i + 1;
          break;
        }
      }
      const isBest = place === 1;
      return { records: trimmed, place, isBest };
    },

    bestScore() {
      const records = this.load();
      return records.length > 0 ? records[0].score : 0;
    }
  };

  // =========================================================
  // 2.1. ЗВУКОВОЙ ДВИЖОК (Web Audio API)
  // =========================================================

  class AudioEngine {
    constructor() {
      this.ctx = null;
      this.master = null;
      this.musicGain = null;
      this.sfxGain = null;
      this.muted = false;
      this.musicVolume = 0.35;
      this.sfxVolume = 0.6;
      this._musicTimer = null;
      this._musicStep = 0;
      this._musicPlaying = false;
    }

    _ensure() {
      if (this.ctx) return;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.musicGain.connect(this.master);
      this.sfxGain.connect(this.master);
      this.master.connect(this.ctx.destination);
      this._applyVolumes();
    }

    unlock() {
      this._ensure();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    setMusicVolume(v) {
      this.musicVolume = clamp(v, 0, 1);
      this._applyVolumes();
    }

    setSfxVolume(v) {
      this.sfxVolume = clamp(v, 0, 1);
      this._applyVolumes();
    }

    toggleMute() {
      this.muted = !this.muted;
      this._applyVolumes();
      return this.muted;
    }

    _applyVolumes() {
      if (!this.master || !this.musicGain || !this.sfxGain) return;
      this.master.gain.value = this.muted ? 0 : 1;
      this.musicGain.gain.value = this.musicVolume;
      this.sfxGain.gain.value = this.sfxVolume;
    }

    _tone({ freq = 440, duration = 0.1, type = 'sine', volume = 0.2, slideTo = null, when = 0 }) {
      if (!this.ctx || !this.sfxGain) return;
      const t0 = this.ctx.currentTime + when;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + duration);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(volume, t0 + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
    }

    _noise({ duration = 0.2, volume = 0.15, when = 0 }) {
      if (!this.ctx || !this.sfxGain) return;
      const bufferSize = Math.floor(this.ctx.sampleRate * duration);
      const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i += 1) data[i] = Math.random() * 2 - 1;
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      const gain = this.ctx.createGain();
      const t0 = this.ctx.currentTime + when;
      gain.gain.setValueAtTime(volume, t0);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      source.connect(gain);
      gain.connect(this.sfxGain);
      source.start(t0);
      source.stop(t0 + duration + 0.02);
    }

    playPickup() {
      this._tone({ freq: 660, duration: 0.08, type: 'sine', volume: 0.18 });
      this._tone({ freq: 990, duration: 0.12, type: 'sine', volume: 0.16, when: 0.05 });
    }

    playHit() {
      this._noise({ duration: 0.25, volume: 0.18 });
      this._tone({ freq: 140, duration: 0.22, type: 'sawtooth', volume: 0.12, slideTo: 50 });
    }

    playBuff() {
      this._tone({ freq: 440, duration: 0.1, type: 'triangle', volume: 0.12 });
      this._tone({ freq: 660, duration: 0.1, type: 'triangle', volume: 0.12, when: 0.07 });
      this._tone({ freq: 880, duration: 0.16, type: 'triangle', volume: 0.12, when: 0.14 });
    }

    playWin() {
      [523, 659, 784, 1047].forEach((f, i) => this._tone({ freq: f, duration: 0.18, type: 'triangle', volume: 0.14, when: i * 0.1 }));
    }

    playGameOver() {
      [330, 262, 196, 131].forEach((f, i) => this._tone({ freq: f, duration: 0.25, type: 'sawtooth', volume: 0.1, when: i * 0.12 }));
    }

    startMusic() {
      this._ensure();
      if (!this.ctx || this._musicPlaying) return;
      this._musicPlaying = true;
      const melody = [220, 0, 262, 0, 330, 294, 262, 0, 196, 0, 220, 0, 262, 247, 220, 0];
      const tick = () => {
        if (!this._musicPlaying || !this.ctx) return;
        const f = melody[this._musicStep % melody.length];
        this._musicStep += 1;
        if (f > 0) {
          const t0 = this.ctx.currentTime;
          const osc = this.ctx.createOscillator();
          const gain = this.ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t0);
          gain.gain.setValueAtTime(0.0001, t0);
          gain.gain.exponentialRampToValueAtTime(0.08, t0 + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.22);
          osc.connect(gain);
          gain.connect(this.musicGain);
          osc.start(t0);
          osc.stop(t0 + 0.24);
        }
      };
      tick();
      this._musicTimer = window.setInterval(tick, 240);
    }

    stopMusic() {
      this._musicPlaying = false;
      if (this._musicTimer) {
        window.clearInterval(this._musicTimer);
        this._musicTimer = null;
      }
    }
  }

  // =========================================================
  // 3. МЕНЕДЖЕР ВВОДА
  // =========================================================

  class InputManager {
    constructor(canvas) {
      this.canvas = canvas;
      this.keys = new Set();
      this.pointerActive = false;
      this.pointerX = 0;
      this.pointerY = 0;
      this.joystick = { x: 0, y: 0, active: false };
      this._enabled = false;

      // Привязываем контекст для корректного удаления слушателей
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onKeyUp = this._onKeyUp.bind(this);
      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onBlur = this._onBlur.bind(this);
    }

    attach() {
      if (this._enabled) return;
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
      window.addEventListener('blur', this._onBlur);
      this.canvas.addEventListener('pointerdown', this._onPointerDown);
      this.canvas.addEventListener('pointermove', this._onPointerMove);
      this.canvas.addEventListener('pointerup', this._onPointerUp);
      this.canvas.addEventListener('pointercancel', this._onPointerUp);
      this.canvas.addEventListener('pointerleave', this._onPointerUp);
      this._enabled = true;
    }

    detach() {
      if (!this._enabled) return;
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
      window.removeEventListener('blur', this._onBlur);
      this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      this.canvas.removeEventListener('pointermove', this._onPointerMove);
      this.canvas.removeEventListener('pointerup', this._onPointerUp);
      this.canvas.removeEventListener('pointercancel', this._onPointerUp);
      this.canvas.removeEventListener('pointerleave', this._onPointerUp);
      this.keys.clear();
      this.pointerActive = false;
      this._enabled = false;
    }

    /** Направление движения из клавиатуры: {-1..1, -1..1} */
    getDirection() {
      let dx = 0;
      let dy = 0;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) dx -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) dx += 1;
      if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) dy -= 1;
      if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) dy += 1;
      // Виртуальный джойстик (приоритет при активном использовании)
      if (this.joystick.active) {
        dx = this.joystick.x;
        dy = this.joystick.y;
        return { dx, dy };
      }
      // Нормализация диагонали, чтобы скорость не увеличивалась
      if (dx !== 0 && dy !== 0) {
        const inv = 1 / Math.sqrt(2);
        dx *= inv;
        dy *= inv;
      }
      return { dx, dy };
    }

    isKeyDown(code) {
      return this.keys.has(code);
    }

    _isGameControl(code) {
      return [
        'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
        'KeyA', 'KeyD', 'KeyW', 'KeyS', 'Space'
      ].includes(code);
    }

    _onKeyDown(event) {
      // Не перехватываем ввод, если пользователь в поле ввода (на будущее)
      const tag = (event.target && event.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (this._isGameControl(event.code)) {
        event.preventDefault();
      }

      // Пауза обрабатывается в Game через колбэк, но фиксируем факт нажатия
      if (event.code === 'Escape' || event.code === 'Space') {
        if (typeof this.onPauseToggle === 'function') {
          event.preventDefault();
          // Space/Esc не должны спамить при зажатии
          if (!event.repeat) this.onPauseToggle();
        }
        return;
      }

      this.keys.add(event.code);
    }

    _onKeyUp(event) {
      this.keys.delete(event.code);
    }

    _onBlur() {
      // Сбрасываем зажатые клавиши при потере фокуса окна
      this.keys.clear();
      this.pointerActive = false;
    }

    _updatePointerPosition(event) {
      const rect = this.canvas.getBoundingClientRect();
      const scaleX = this.canvas.width / rect.width;
      const scaleY = this.canvas.height / rect.height;
      this.pointerX = (event.clientX - rect.left) * scaleX;
      this.pointerY = (event.clientY - rect.top) * scaleY;
    }

    _onPointerDown(event) {
      this.pointerActive = true;
      this.canvas.setPointerCapture?.(event.pointerId);
      this._updatePointerPosition(event);
    }

    _onPointerMove(event) {
      if (!this.pointerActive) return;
      this._updatePointerPosition(event);
    }

    _onPointerUp(event) {
      if (!this.pointerActive) return;
      this._updatePointerPosition(event);
      this.pointerActive = false;
    }
  }

  // =========================================================
  // 4. ИГРОВЫЕ СУЩНОСТИ
  // =========================================================

  class Player {
    constructor() {
      this.radius = 22;
      this.speed = 360; // px/sec
      this.reset();
    }

    reset() {
      this.x = WORLD.width * 0.5;
      this.y = WORLD.height - 90;
      this.vx = 0;
      this.vy = 0;
      this.invulnerableFor = 0; // секунды
      this.trail = [];
    }

    update(dt, input, worldW, worldH) {
      const dir = input.getDirection();
      let moveX = dir.dx;
      let moveY = dir.dy;

      // Управление указателем (тач/мышь): корабль плавно следует за точкой
      if (input.pointerActive) {
        const dx = input.pointerX - this.x;
        const dy = input.pointerY - this.y;
        const dist = Math.hypot(dx, dy);
        // Мёртвая зона, чтобы не дрожал на месте
        if (dist > 6) {
          moveX = dx / dist;
          moveY = dy / dist;
          // Замедляем при приближении к цели
          const factor = clamp(dist / 80, 0.15, 1);
          moveX *= factor;
          moveY *= factor;
        } else {
          moveX = 0;
          moveY = 0;
        }
      }

      this.x += moveX * this.speed * dt;
      this.y += moveY * this.speed * dt;

      // Ограничение по границам поля
      this.x = clamp(this.x, this.radius + 8, worldW - this.radius - 8);
      this.y = clamp(this.y, this.radius + 8, worldH - this.radius - 8);

      if (this.invulnerableFor > 0) {
        this.invulnerableFor = Math.max(0, this.invulnerableFor - dt);
      }

      // Хвост для визуального эффекта
      this.trail.push({ x: this.x, y: this.y + this.radius * 0.6, age: 0 });
      if (this.trail.length > 18) this.trail.shift();
      for (const t of this.trail) t.age += dt;
    }

    isInvulnerable() {
      return this.invulnerableFor > 0;
    }

    hit() {
      this.invulnerableFor = 1.6;
    }
  }

  class Asteroid {
    constructor(x, y, radius, speed) {
      this.x = x;
      this.y = y;
      this.radius = radius;
      this.speed = speed;
      this.vx = rand(-28, 28);
      this.rotation = rand(0, Math.PI * 2);
      this.rotationSpeed = rand(-1.8, 1.8);
      // Генерируем "неровную" форму один раз
      this.vertices = this._makeVertices();
    }

    _makeVertices() {
      const count = randInt(7, 11);
      const verts = [];
      for (let i = 0; i < count; i += 1) {
        const angle = (Math.PI * 2 * i) / count;
        const jitter = rand(0.72, 1.08);
        verts.push({ angle, r: jitter });
      }
      return verts;
    }

    update(dt) {
      this.y += this.speed * dt;
      this.x += this.vx * dt;
      this.rotation += this.rotationSpeed * dt;
    }

    isOffscreen(worldH) {
      return this.y - this.radius > worldH + 40;
    }
  }

  class Crystal {
    constructor(x, y, speed) {
      this.x = x;
      this.y = y;
      this.radius = 13;
      this.speed = speed;
      this.pulse = rand(0, Math.PI * 2);
      this.value = 100;
    }

    update(dt) {
      this.y += this.speed * dt;
      this.pulse += dt * 4;
    }

    isOffscreen(worldH) {
      return this.y - this.radius > worldH + 40;
    }
  }

  class Particle {
    constructor(x, y, color) {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(30, 240);
      this.x = x;
      this.y = y;
      this.vx = Math.cos(angle) * speed;
      this.vy = Math.sin(angle) * speed;
      this.life = rand(0.35, 0.8);
      this.maxLife = this.life;
      this.size = rand(1.5, 3.5);
      this.color = color;
    }

    update(dt) {
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      this.vx *= 0.98;
      this.vy *= 0.98;
      this.life -= dt;
    }

    get alpha() {
      return clamp(this.life / this.maxLife, 0, 1);
    }

    get dead() {
      return this.life <= 0;
    }
  }

  class Explosion {
    constructor(x, y, scale = 1) {
      this.x = x;
      this.y = y;
      this.scale = scale;
      this.frame = 0;
      this.frameTime = 0;
      this.frameDuration = 0.06;
      this.totalFrames = 8;
      this.dead = false;
    }
    update(dt) {
      this.frameTime += dt;
      while (this.frameTime >= this.frameDuration) {
        this.frameTime -= this.frameDuration;
        this.frame += 1;
        if (this.frame >= this.totalFrames) {
          this.dead = true;
          break;
        }
      }
    }
  }

  // =========================================================
  // 5. КЛАСС ИГРЫ
  // =========================================================

  class Game {
    constructor() {
      // Canvas
      this.canvas = document.getElementById('game-canvas');
      this.ctx = this.canvas.getContext('2d');
      this.canvas.width = WORLD.width;
      this.canvas.height = WORLD.height;

      // UI элементы
      this.ui = {
        screens: {
          start: document.getElementById('screen-start'),
          game: document.getElementById('screen-game')
        },
        overlayPause: document.getElementById('overlay-pause'),
        overlayGameOver: document.getElementById('overlay-gameover'),
        hudScore: document.getElementById('hud-score'),
        hudBest: document.getElementById('hud-best'),
        hudLevel: document.getElementById('hud-level'),
        hudLives: document.getElementById('hud-lives'),
        hudTime: document.getElementById('hud-time'),
        startBest: document.getElementById('start-best'),
        resultScore: document.getElementById('result-score'),
        resultBest: document.getElementById('result-best'),
        resultLevel: document.getElementById('result-level'),
        resultTime: document.getElementById('result-time'),
        newRecord: document.getElementById('new-record'),
        leaderboard: document.getElementById('leaderboard-list'),
        levelBanner: document.getElementById('level-banner'),
        btnStart: document.getElementById('btn-start'),
        btnPause: document.getElementById('btn-pause'),
        btnResume: document.getElementById('btn-resume'),
        btnRestart: document.getElementById('btn-restart'),
        btnMenu: document.getElementById('btn-menu'),
        btnQuit: document.getElementById('btn-quit'),
        difficultyOptions: document.getElementById('difficulty-options')
      };

      // Состояние
      this.state = 'menu'; // menu | playing | paused | gameover
      this.difficultyKey = 'normal';
      this.config = DIFFICULTIES[this.difficultyKey];

      this.player = new Player();
      this.asteroids = [];
      this.crystals = [];
      this.particles = [];
      this.explosions = [];
      this.explosions = [];
      this.stars = this._createStars();

      this.score = 0;
      this.bestScore = Records.bestScore();
      this.level = 1;
      this.lives = this.config.lives;
      this.elapsed = 0;
      this.spawnTimer = 0;
      this.crystalTimer = 0;
      this.levelBannerTimer = 0;

      // Инвентарь / баффы / комбо
      this.energy = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.buffs = { shield: 0, boost: 0, double: 0 }; // секунды оставшегося действия

      // Аудио
      this.audio = new AudioEngine();

      // Спрайты (генерируются процедурно)
      this.sprites = this._createSprites();

      // Цикл
      this._lastTime = 0;
      this._rafId = 0;
      this._loop = this._loop.bind(this);

      // Ввод
      this.input = new InputManager(this.canvas);
      this.input.onPauseToggle = () => this.togglePause();

      this._bindUI();
      this._syncBestUI();
      this.render(0);
    }

    // ---------------------- Инициализация ----------------------

    _bindUI() {
      // Выбор сложности
      this.ui.difficultyOptions.addEventListener('click', (event) => {
        const btn = event.target.closest('.diff-btn');
        if (!btn) return;
        const key = btn.getAttribute('data-difficulty');
        if (!DIFFICULTIES[key]) return;
        this.setDifficulty(key);
      });

      this.ui.btnStart.addEventListener('click', () => this.start());
      this.ui.btnPause.addEventListener('click', () => this.togglePause());
      this.ui.btnResume.addEventListener('click', () => this.resume());
      this.ui.btnRestart.addEventListener('click', () => this.start());
      this.ui.btnMenu.addEventListener('click', () => this.goToMenu());
      this.ui.btnQuit.addEventListener('click', () => this.goToMenu());

      // Мобильные кнопки управления (удержание)
      this._bindMobileControls();
      this._bindJoystick();
      this._bindAudioControls();
      this._bindCraftButtons();

      // Разблокировка аудио при первом взаимодействии
      window.addEventListener('pointerdown', () => this.audio.unlock(), { once: false });

      // Автопауза при скрытии вкладки
      document.addEventListener('visibilitychange', () => {
        if (document.hidden && this.state === 'playing') {
          this.pause();
        }
      });

      // Предотвращаем скролл касанием по канвасу
      this.canvas.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
    }

    _bindMobileControls() {
      const buttons = document.querySelectorAll('.ctrl-btn[data-dir]');
      const dirToKey = {
        up: 'ArrowUp',
        down: 'ArrowDown',
        left: 'ArrowLeft',
        right: 'ArrowRight'
      };

      const press = (btn, isDown) => {
        const dir = btn.getAttribute('data-dir');
        const key = dirToKey[dir];
        if (!key) return;
        if (isDown) {
          this.input.keys.add(key);
          btn.classList.add('is-pressed');
        } else {
          this.input.keys.delete(key);
          btn.classList.remove('is-pressed');
        }
      };

      buttons.forEach((btn) => {
        btn.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          btn.setPointerCapture?.(e.pointerId);
          press(btn, true);
        });
        btn.addEventListener('pointerup', (e) => { e.preventDefault(); press(btn, false); });
        btn.addEventListener('pointercancel', () => press(btn, false));
        btn.addEventListener('pointerleave', () => press(btn, false));
        // Защита от контекстного меню на долгом тапе
        btn.addEventListener('contextmenu', (e) => e.preventDefault());
      });
    }

    _createStars() {
      const stars = [];
      const count = 90;
      for (let i = 0; i < count; i += 1) {
        stars.push({
          x: Math.random() * WORLD.width,
          y: Math.random() * WORLD.height,
          r: rand(0.6, 2.2),
          speed: rand(10, 45),
          alpha: rand(0.25, 0.9)
        });
      }
      return stars;
    }

    // ---------------------- Спрайты (Sprite Sheet) ----------------------
    _createSprites() {
      // Кадры взрыва (спрайт-лист 8 кадров)
      const explosionFrames = [];
      const frameSize = 64;
      for (let i = 0; i < 8; i += 1) {
        const c = document.createElement('canvas');
        c.width = frameSize; c.height = frameSize;
        const g = c.getContext('2d');
        const t = i / 7;
        const radius = 6 + t * 24;
        const alpha = 1 - t * 0.85;
        const grd = g.createRadialGradient(32,32,2,32,32,radius);
        grd.addColorStop(0, `rgba(255,255,220,${alpha})`);
        grd.addColorStop(0.35, `rgba(255,170,80,${alpha * 0.9})`);
        grd.addColorStop(1, `rgba(255,70,70,0)`);
        g.fillStyle = grd;
        g.beginPath(); g.arc(32,32,radius,0,Math.PI*2); g.fill();
        // искры
        g.strokeStyle = `rgba(255,220,150,${alpha})`;
        g.lineWidth = 2;
        for (let k = 0; k < 6; k += 1) {
          const a = (Math.PI * 2 * k) / 6 + i * 0.2;
          g.beginPath();
          g.moveTo(32 + Math.cos(a) * radius * 0.3, 32 + Math.sin(a) * radius * 0.3);
          g.lineTo(32 + Math.cos(a) * radius * (0.9 + t*0.2), 32 + Math.sin(a) * radius * (0.9 + t*0.2));
          g.stroke();
        }
        explosionFrames.push(c);
      }

      // Кадры двигателя игрока (3 кадра)
      const thrusterFrames = [];
      for (let i = 0; i < 3; i += 1) {
        const c = document.createElement('canvas');
        c.width = 24; c.height = 28;
        const g = c.getContext('2d');
        const len = 12 + i * 5;
        const grad = g.createLinearGradient(12, 2, 12, 2 + len);
        grad.addColorStop(0, '#bffef5');
        grad.addColorStop(0.4, '#35f0d0');
        grad.addColorStop(1, 'rgba(53,240,208,0)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(6, 2); g.lineTo(12, 2 + len); g.lineTo(18, 2); g.closePath();
        g.fill();
        thrusterFrames.push(c);
      }

      return { explosionFrames, thrusterFrames, frameSize };
    }

    // ---------------------- Джойстик ----------------------
    _bindJoystick() {
      const base = document.querySelector('.joystick__base');
      const stick = document.getElementById('joystick-stick');
      if (!base || !stick) return;
      let activeId = null;
      const radius = 38;

      const reset = () => {
        activeId = null;
        this.input.joystick.active = false;
        this.input.joystick.x = 0;
        this.input.joystick.y = 0;
        stick.style.transform = 'translate(-50%, -50%)';
      };

      const update = (clientX, clientY) => {
        const rect = base.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        let dx = clientX - cx;
        let dy = clientY - cy;
        const dist = Math.hypot(dx, dy) || 1;
        const clamped = Math.min(dist, radius);
        const nx = dx / dist;
        const ny = dy / dist;
        const px = nx * clamped;
        const py = ny * clamped;
        stick.style.transform = `translate(calc(-50% + ${px}px), calc(-50% + ${py}px))`;
        // Нормализованная ось (-1..1)
        const dead = 0.12;
        const ax = clamped < radius * dead ? 0 : (px / radius);
        const ay = clamped < radius * dead ? 0 : (py / radius);
        this.input.joystick.active = Math.abs(ax) > 0 || Math.abs(ay) > 0;
        this.input.joystick.x = ax;
        this.input.joystick.y = ay;
      };

      base.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        activeId = e.pointerId;
        base.setPointerCapture?.(e.pointerId);
        this.audio.unlock();
        update(e.clientX, e.clientY);
      });
      base.addEventListener('pointermove', (e) => {
        if (activeId !== e.pointerId) return;
        update(e.clientX, e.clientY);
      });
      const end = (e) => { if (activeId === e.pointerId) reset(); };
      base.addEventListener('pointerup', end);
      base.addEventListener('pointercancel', end);
      base.addEventListener('pointerleave', (e) => { if (activeId === e.pointerId) reset(); });
    }

    _bindAudioControls() {
      const music = document.getElementById('vol-music');
      const sfx = document.getElementById('vol-sfx');
      const mute = document.getElementById('btn-mute');
      if (music) music.addEventListener('input', () => { this.audio.unlock(); this.audio.setMusicVolume(Number(music.value) / 100); });
      if (sfx) sfx.addEventListener('input', () => { this.audio.unlock(); this.audio.setSfxVolume(Number(sfx.value) / 100); });
      if (mute) mute.addEventListener('click', () => {
        this.audio.unlock();
        const isMuted = this.audio.toggleMute();
        mute.style.opacity = isMuted ? '0.45' : '1';
        mute.title = isMuted ? 'Звук выключен' : 'Вкл/выкл звук';
      });
    }

    _bindCraftButtons() {
      const map = [
        { id: 'craft-shield', key: 'shield' },
        { id: 'craft-boost', key: 'boost' },
        { id: 'craft-double', key: 'double' }
      ];
      map.forEach(({ id, key }) => {
        const btn = document.getElementById(id);
        if (!btn) return;
        btn.addEventListener('click', () => this.craftBuff(key));
      });
    }

    setDifficulty(key) {
      if (!DIFFICULTIES[key]) return;
      this.difficultyKey = key;
      this.config = DIFFICULTIES[key];
      // Обновляем активную кнопку
      const buttons = this.ui.difficultyOptions.querySelectorAll('.diff-btn');
      buttons.forEach((btn) => {
        const isActive = btn.getAttribute('data-difficulty') === key;
        btn.classList.toggle('diff-btn--active', isActive);
        btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      });
    }

    // ---------------------- Управление состоянием ----------------------

    start() {
      this.reset();
      this.state = 'playing';
      this.input.attach();
      this.audio.unlock();
      this.audio.startMusic();
      this._showScreen('game');
      this._hideOverlay(this.ui.overlayPause);
      this._hideOverlay(this.ui.overlayGameOver);
      this._syncHud();
      this._renderBuffs();
      this._lastTime = performance.now();
      cancelAnimationFrame(this._rafId);
      this._rafId = requestAnimationFrame(this._loop);
    }

    reset() {
      this.config = DIFFICULTIES[this.difficultyKey];
      this.player.reset();
      this.asteroids = [];
      this.crystals = [];
      this.particles = [];
      this.score = 0;
      this.level = 1;
      this.lives = this.config.lives;
      this.elapsed = 0;
      this.spawnTimer = 0.4; // небольшой стартовый запас
      this.crystalTimer = 2.5;
      this.levelBannerTimer = 0;
      this.energy = 0;
      this.combo = 0;
      this.comboTimer = 0;
      this.buffs = { shield: 0, boost: 0, double: 0 };
      this._syncHud();
      this._hideLevelBanner();
      this._renderBuffs();
    }

    togglePause() {
      if (this.state === 'playing') {
        this.pause();
      } else if (this.state === 'paused') {
        this.resume();
      }
    }

    pause() {
      if (this.state !== 'playing') return;
      this.state = 'paused';
      this._showOverlay(this.ui.overlayPause);
    }

    resume() {
      if (this.state !== 'paused') return;
      this.state = 'playing';
      this._hideOverlay(this.ui.overlayPause);
      // Сбрасываем lastTime, чтобы не было рывка после паузы
      this._lastTime = performance.now();
    }

    gameOver() {
      this._finishGame(false);
    }

    victory() {
      this._finishGame(true);
    }

    _finishGame(isVictory) {
      this.state = 'gameover';
      this.input.detach();
      this.audio.stopMusic();
      if (isVictory) this.audio.playWin(); else this.audio.playGameOver();

      // Сохраняем рекорд
      const result = Records.add({
        score: Math.floor(this.score),
        level: this.level,
        difficulty: this.difficultyKey,
        time: Math.floor(this.elapsed)
      });
      this.bestScore = Records.bestScore();
      this._syncBestUI();
      this._showGameOver(result, isVictory);
    }

    goToMenu() {
      this.state = 'menu';
      this.input.detach();
      this.audio.stopMusic();
      cancelAnimationFrame(this._rafId);
      this._hideOverlay(this.ui.overlayPause);
      this._hideOverlay(this.ui.overlayGameOver);
      this._showScreen('start');
      this._syncBestUI();
      // Отрисуем статичный фон на канвасе (для аккуратности)
      this.render(0);
    }

    // ---------------------- Баффы / инвентарь ----------------------

    craftBuff(key) {
      if (this.state !== 'playing') return;
      const cost = BUFF_COST[key];
      if (!cost) return;
      if (!canCraftBuff(key, this.energy, this.buffs)) {
        this._showLevelBanner('Недостаточно энергии');
        return;
      }
      this.energy -= cost;
      this.buffs[key] = BUFF_DURATION[key]; // перезапуск таймера
      this.audio.playBuff();
      const names = { shield: 'Щит активирован', boost: 'Ускорение активно', double: 'x2 очки активны' };
      this._showLevelBanner(names[key] || 'Бафф активирован');
      this._syncHud();
      this._renderBuffs();
    }

    _updateBuffs(dt) {
      for (const k of Object.keys(this.buffs)) {
        if (this.buffs[k] > 0) {
          this.buffs[k] = Math.max(0, this.buffs[k] - dt);
        }
      }
      if (this.comboTimer > 0) {
        this.comboTimer -= dt;
        if (this.comboTimer <= 0) {
          this.combo = 0;
          this.comboTimer = 0;
        }
      }
    }

    hasBuff(key) {
      return this.buffs[key] > 0;
    }

    _renderBuffs() {
      const el = document.getElementById('buff-strip');
      if (!el) return;
      const items = [];
      if (this.buffs.shield > 0) items.push(`<span class="buff-pill buff-pill--shield">🛡 Щит ${this.buffs.shield.toFixed(1)}с</span>`);
      if (this.buffs.boost > 0) items.push(`<span class="buff-pill buff-pill--boost">⚡ Буст ${this.buffs.boost.toFixed(1)}с</span>`);
      if (this.buffs.double > 0) items.push(`<span class="buff-pill buff-pill--double">✦ x2 ${this.buffs.double.toFixed(1)}с</span>`);
      if (this.combo > 1) items.push(`<span class="buff-pill">Комбо x${this.combo}</span>`);
      el.innerHTML = items.join('');
    }

    // ---------------------- Игровой цикл ----------------------

    _loop(timestamp) {
      if (this.state === 'menu') return;

      const dt = Math.min((timestamp - this._lastTime) / 1000, 0.05); // cap 50ms
      this._lastTime = timestamp;

      if (this.state === 'playing') {
        this.update(dt);
      } else {
        // На паузе/экране окончания всё равно обновляем частицы/баннер для плавности
        this._updateAmbient(dt);
      }

      this.render(dt);
      this._rafId = requestAnimationFrame(this._loop);
    }

    update(dt) {
      this.elapsed += dt;
      this._updateBuffs(dt);

      // Начисление очков за выживание по формуле
      const tickBase = this.config.scorePerSec * dt;
      this.score += calcScoreGain(tickBase, this.difficultyKey, this.level, this.combo, this.hasBuff('double'));

      this._updateStars(dt);

      // Бафф ускорения влияет на скорость игрока
      const baseSpeed = this.player.baseSpeed || 360;
      this.player.baseSpeed = baseSpeed;
      this.player.speed = baseSpeed * (this.hasBuff('boost') ? 1.55 : 1);

      this.player.update(dt, this.input, WORLD.width, WORLD.height);

      this._handleSpawns(dt);
      this._updateEntities(dt);
      this._handleCollisions();
      this._checkLevelUp();
      this._syncHud();
      this._renderBuffs();
    }

    _updateAmbient(dt) {
      // Лёгкое движение звёзд на паузе для живости фона
      this._updateStars(dt * 0.25);
      this._updateParticles(dt);
      if (this.levelBannerTimer > 0) {
        this.levelBannerTimer -= dt;
        if (this.levelBannerTimer <= 0) this._hideLevelBanner();
      }
    }

    _updateStars(dt) {
      for (const star of this.stars) {
        star.y += star.speed * dt * (0.5 + this.level * 0.05);
        if (star.y > WORLD.height + 4) {
          star.y = -4;
          star.x = Math.random() * WORLD.width;
        }
      }
    }

    _handleSpawns(dt) {
      // Спавн астероидов
      this.spawnTimer -= dt;
      const spawnEvery = Math.max(0.28, this.config.spawnEvery - (this.level - 1) * 0.045);
      if (this.spawnTimer <= 0) {
        this._spawnAsteroid();
        // На высоких уровнях иногда спавним дополнительный астероид
        if (this.level >= 4 && Math.random() < Math.min(0.35, (this.level - 3) * 0.05)) {
          this._spawnAsteroid();
        }
        this.spawnTimer = spawnEvery * rand(0.7, 1.25);
      }

      // Спавн кристаллов
      this.crystalTimer -= dt;
      if (this.crystalTimer <= 0) {
        this._spawnCrystal();
        this.crystalTimer = rand(2.8, 5.2);
      }
    }

    _spawnAsteroid() {
      if (this.asteroids.length >= this.config.maxAsteroids + Math.floor(this.level / 2)) return;
      const radius = rand(18, 42) + Math.min(this.level * 1.2, 10);
      const x = rand(radius + 10, WORLD.width - radius - 10);
      const y = -radius - rand(10, 120);
      const speed = (this.config.baseSpeed + rand(-20, 50) + (this.level - 1) * 18) * rand(0.85, 1.15);
      this.asteroids.push(new Asteroid(x, y, radius, speed));
    }

    _spawnCrystal() {
      // Не слишком много кристаллов одновременно
      if (this.crystals.length >= 3) return;
      const x = rand(30, WORLD.width - 30);
      const y = -20;
      const speed = this.config.baseSpeed * 0.55 + rand(10, 40);
      this.crystals.push(new Crystal(x, y, speed));
    }

    _updateEntities(dt) {
      for (const a of this.asteroids) a.update(dt);
      for (const c of this.crystals) c.update(dt);
      this._updateParticles(dt);

      // Удаляем объекты за пределами экрана
      this.asteroids = this.asteroids.filter((a) => !a.isOffscreen(WORLD.height));
      this.crystals = this.crystals.filter((c) => !c.isOffscreen(WORLD.height));
    }

    _updateParticles(dt) {
      for (const p of this.particles) p.update(dt);
      this.particles = this.particles.filter((p) => !p.dead);
      for (const ex of this.explosions) ex.update(dt);
      this.explosions = this.explosions.filter((ex) => !ex.dead);
    }

    _handleCollisions() {
      const p = this.player;

      // Столкновение с астероидами
      if (!p.isInvulnerable()) {
        for (let i = this.asteroids.length - 1; i >= 0; i -= 1) {
          const a = this.asteroids[i];
          if (this._circleHit(p.x, p.y, p.radius * 0.85, a.x, a.y, a.radius * 0.9)) {
            this._onPlayerHit(a);
            break; // одно столкновение за кадр
          }
        }
      }

      // Сбор кристаллов
      for (let i = this.crystals.length - 1; i >= 0; i -= 1) {
        const c = this.crystals[i];
        if (this._circleHit(p.x, p.y, p.radius + 4, c.x, c.y, c.radius)) {
          this._collectCrystal(c, i);
        }
      }
    }

    _circleHit(x1, y1, r1, x2, y2, r2) {
      const dx = x1 - x2;
      const dy = y1 - y2;
      const rr = r1 + r2;
      return dx * dx + dy * dy <= rr * rr;
    }

    _onPlayerHit(asteroid) {
      // Щит поглощает удар
      if (this.hasBuff('shield')) {
        this.buffs.shield = 0;
        this._spawnBurst(asteroid.x, asteroid.y, '#8fc5ff', 20);
        this._showLevelBanner('Щит поглотил удар');
        asteroid.y = WORLD.height + 200;
        this.audio.playHit();
        this._renderBuffs();
        return;
      }

      this.lives -= 1;
      this.combo = 0;
      this.comboTimer = 0;
      this.player.hit();
      this._spawnBurst(asteroid.x, asteroid.y, '#ff8a7a', 18);
      this._spawnBurst(this.player.x, this.player.y, '#35f0d0', 10);
      this.audio.playHit();
      // Сдвигаем астероид, чтобы не засчитывало повторно
      asteroid.y = WORLD.height + 200;

      if (this.lives <= 0) {
        this.lives = 0;
        this._syncHud();
        // Даём короткую вспышку перед экраном окончания
        this._spawnBurst(this.player.x, this.player.y, '#ff4f8b', 28);
        this.render(0);
        this.gameOver();
      }
    }

    _collectCrystal(crystal, index) {
      this.combo = Math.min(this.combo + 1, 10);
      this.comboTimer = 4; // секунды на поддержание комбо
      const gained = calcScoreGain(crystal.value, this.difficultyKey, this.level, this.combo, this.hasBuff('double'));
      this.score += gained;
      this.energy += 1; // ресурс для крафта
      this._spawnBurst(crystal.x, crystal.y, '#35f0d0', 14);
      this._spawnBurst(crystal.x, crystal.y, '#a8fff0', 6);
      this.audio.playPickup();
      this.crystals.splice(index, 1);
      this._syncHud();
      this._renderBuffs();
    }

    _spawnBurst(x, y, color, count) {
      for (let i = 0; i < count; i += 1) {
        this.particles.push(new Particle(x, y, color));
      }
      // Спрайтовый взрыв для заметных событий
      if (count >= 10) {
        this.explosions.push(new Explosion(x, y, count >= 20 ? 1.4 : 0.9));
      }
      // Ограничиваем количество частиц
      if (this.particles.length > 220) {
        this.particles.splice(0, this.particles.length - 220);
      }
    }

    _checkLevelUp() {
      // Повышение уровня каждые 600 очков
      const targetLevel = Math.floor(this.score / 600) + 1;
      if (targetLevel > this.level) {
        this.level = targetLevel;
        this._showLevelBanner(`Уровень ${this.level}`);
      }

      // Условие победы: достичь 10 уровня (набор 5400+ очков и выживание)
      if (this.level >= 10 && this.state === 'playing') {
        this.victory();
      }
    }

    // ---------------------- Отрисовка ----------------------

    render() {
      const ctx = this.ctx;
      const w = WORLD.width;
      const h = WORLD.height;

      ctx.clearRect(0, 0, w, h);
      this._drawBackground(ctx, w, h);
      this._drawCrystals(ctx);
      this._drawPlayer(ctx);
      this._drawAsteroids(ctx);
      this._drawParticles(ctx);

      // Подсказка на старте (когда ещё не играли, но холст уже есть) - не нужно
      if (this.state === 'paused') {
        this._drawDim(ctx, w, h, 0.18);
      } else if (this.state === 'gameover') {
        this._drawDim(ctx, w, h, 0.35);
      }
    }

    _drawBackground(ctx, w, h) {
      // Градиент неба
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#0a0d1a');
      g.addColorStop(0.5, '#0b1020');
      g.addColorStop(1, '#070912');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);

      // Звёзды
      for (const s of this.stars) {
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = '#d9e6ff';
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Декоративная сетка внизу
      ctx.save();
      ctx.strokeStyle = 'rgba(53, 240, 208, 0.06)';
      ctx.lineWidth = 1;
      const horizon = h * 0.62;
      for (let i = 0; i < 8; i += 1) {
        const y = horizon + i * 28;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      // Вертикальные сходящиеся линии
      const cx = w / 2;
      for (let i = -6; i <= 6; i += 1) {
        ctx.beginPath();
        ctx.moveTo(cx + i * 34, horizon);
        ctx.lineTo(cx + i * 110, h);
        ctx.stroke();
      }
      ctx.restore();

      // Мягкое свечение по краям
      const glowL = ctx.createRadialGradient(0, h * 0.3, 20, 0, h * 0.3, 260);
      glowL.addColorStop(0, 'rgba(53, 240, 208, 0.10)');
      glowL.addColorStop(1, 'rgba(53, 240, 208, 0)');
      ctx.fillStyle = glowL;
      ctx.fillRect(0, 0, w, h);

      const glowR = ctx.createRadialGradient(w, h * 0.2, 20, w, h * 0.2, 260);
      glowR.addColorStop(0, 'rgba(255, 79, 139, 0.08)');
      glowR.addColorStop(1, 'rgba(255, 79, 139, 0)');
      ctx.fillStyle = glowR;
      ctx.fillRect(0, 0, w, h);
    }

    _drawPlayer(ctx) {
      const p = this.player;

      // След
      for (let i = 0; i < p.trail.length; i += 1) {
        const t = p.trail[i];
        const alpha = (i / p.trail.length) * 0.35;
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#35f0d0';
        ctx.beginPath();
        ctx.arc(t.x, t.y, 5 * (i / p.trail.length) + 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Мигание при неуязвимости
      if (p.isInvulnerable()) {
        const blink = Math.floor(performance.now() / 90) % 2 === 0;
        if (blink) ctx.globalAlpha = 0.45;
      }

      ctx.save();
      ctx.translate(p.x, p.y);

      // Свечение
      ctx.shadowColor = '#35f0d0';
      ctx.shadowBlur = 22;

      // Корпус корабля
      ctx.fillStyle = '#dffef8';
      ctx.beginPath();
      ctx.moveTo(0, -p.radius);
      ctx.lineTo(p.radius * 0.78, p.radius * 0.75);
      ctx.lineTo(0, p.radius * 0.38);
      ctx.lineTo(-p.radius * 0.78, p.radius * 0.75);
      ctx.closePath();
      ctx.fill();

      // Внутренняя часть
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#35f0d0';
      ctx.beginPath();
      ctx.moveTo(0, -p.radius * 0.55);
      ctx.lineTo(p.radius * 0.35, p.radius * 0.45);
      ctx.lineTo(0, p.radius * 0.2);
      ctx.lineTo(-p.radius * 0.35, p.radius * 0.45);
      ctx.closePath();
      ctx.fill();

      // Крылья
      ctx.strokeStyle = '#7af7e2';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-p.radius * 0.2, p.radius * 0.1);
      ctx.lineTo(-p.radius * 0.95, p.radius * 0.45);
      ctx.lineTo(-p.radius * 0.6, p.radius * 0.65);
      ctx.moveTo(p.radius * 0.2, p.radius * 0.1);
      ctx.lineTo(p.radius * 0.95, p.radius * 0.45);
      ctx.lineTo(p.radius * 0.6, p.radius * 0.65);
      ctx.stroke();

      // Пламя двигателя (спрайтовая покадровая анимация)
      const frame = this.sprites && this.sprites.thrusterFrames
        ? this.sprites.thrusterFrames[Math.floor(performance.now() / 90) % this.sprites.thrusterFrames.length]
        : null;
      if (frame) {
        ctx.drawImage(frame, -12, p.radius * 0.35, 24, 28);
      } else {
        const flame = 8 + Math.random() * 8;
        const flameGrad = ctx.createLinearGradient(0, p.radius * 0.4, 0, p.radius * 0.4 + flame);
        flameGrad.addColorStop(0, '#7affea');
        flameGrad.addColorStop(1, 'rgba(53, 240, 208, 0)');
        ctx.fillStyle = flameGrad;
        ctx.beginPath();
        ctx.moveTo(-5, p.radius * 0.45);
        ctx.lineTo(0, p.radius * 0.45 + flame);
        ctx.lineTo(5, p.radius * 0.45);
        ctx.closePath();
        ctx.fill();
      }

      ctx.restore();

      // Визуал щита
      if (this.hasBuff && this.hasBuff('shield')) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.strokeStyle = 'rgba(120, 180, 255, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#78b4ff';
        ctx.shadowBlur = 16;
        ctx.beginPath();
        ctx.arc(0, 0, p.radius + 10 + Math.sin(performance.now() / 120) * 2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.globalAlpha = 1;
    }

    _drawAsteroids(ctx) {
      for (const a of this.asteroids) {
        ctx.save();
        ctx.translate(a.x, a.y);
        ctx.rotate(a.rotation);

        // Тень/свечение
        ctx.shadowColor = 'rgba(255, 120, 90, 0.35)';
        ctx.shadowBlur = 14;

        // Тело астероида
        ctx.beginPath();
        for (let i = 0; i < a.vertices.length; i += 1) {
          const v = a.vertices[i];
          const r = a.radius * v.r;
          const x = Math.cos(v.angle) * r;
          const y = Math.sin(v.angle) * r;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.closePath();

        const grad = ctx.createRadialGradient(-a.radius * 0.3, -a.radius * 0.3, a.radius * 0.2, 0, 0, a.radius * 1.2);
        grad.addColorStop(0, '#8a6a64');
        grad.addColorStop(0.55, '#5a3f3f');
        grad.addColorStop(1, '#2f2328');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.shadowBlur = 0;

        ctx.strokeStyle = 'rgba(255, 150, 130, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Кратеры
        ctx.fillStyle = 'rgba(0, 0, 0, 0.18)';
        ctx.beginPath();
        ctx.arc(-a.radius * 0.2, -a.radius * 0.1, a.radius * 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(a.radius * 0.28, a.radius * 0.15, a.radius * 0.14, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      }
    }

    _drawCrystals(ctx) {
      for (const c of this.crystals) {
        const pulse = 1 + Math.sin(c.pulse) * 0.12;
        const r = c.radius * pulse;

        ctx.save();
        ctx.translate(c.x, c.y);

        // Свечение
        ctx.shadowColor = '#35f0d0';
        ctx.shadowBlur = 20;

        // Ромб
        ctx.beginPath();
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.75, 0);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.75, 0);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, -r, 0, r);
        grad.addColorStop(0, '#d8fff9');
        grad.addColorStop(0.5, '#35f0d0');
        grad.addColorStop(1, '#18b8a0');
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.shadowBlur = 0;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Внутренняя грань
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.beginPath();
        ctx.moveTo(0, -r * 0.65);
        ctx.lineTo(0, r * 0.65);
        ctx.moveTo(-r * 0.45, 0);
        ctx.lineTo(r * 0.45, 0);
        ctx.stroke();

        ctx.restore();
      }
    }

    _drawParticles(ctx) {
      for (const p of this.particles) {
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Спрайтовая анимация взрывов (sprite sheet frames)
      for (const ex of this.explosions) {
        const frame = this.sprites.explosionFrames[ex.frame];
        if (!frame) continue;
        const size = this.sprites.frameSize * ex.scale;
        ctx.drawImage(frame, ex.x - size / 2, ex.y - size / 2, size, size);
      }
    }

    _drawDim(ctx, w, h, alpha) {
      ctx.fillStyle = `rgba(5, 6, 12, ${alpha})`;
      ctx.fillRect(0, 0, w, h);
    }

    // ---------------------- UI / HUD ----------------------

    _syncHud() {
      this.ui.hudScore.textContent = String(Math.floor(this.score));
      this.ui.hudBest.textContent = String(Math.max(this.bestScore, Math.floor(this.score)));
      this.ui.hudLevel.textContent = String(this.level);
      this.ui.hudLives.textContent = this._livesText(this.lives);
      this.ui.hudTime.textContent = formatTime(this.elapsed);

      const energyEl = document.getElementById('hud-energy');
      if (energyEl) energyEl.textContent = String(this.energy);
      const energyTop = document.getElementById('hud-energy-top');
      if (energyTop) energyTop.textContent = String(this.energy);

      // Доступность кнопок крафта
      const map = [['craft-shield','shield'],['craft-boost','boost'],['craft-double','double']];
      map.forEach(([id, key]) => {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = this.state !== 'playing' || this.energy < BUFF_COST[key];
      });
    }

    _syncBestUI() {
      this.bestScore = Records.bestScore();
      this.ui.startBest.textContent = String(this.bestScore);
      this.ui.hudBest.textContent = String(this.bestScore);
    }

    _livesText(lives) {
      const safe = Math.max(0, lives);
      if (safe <= 0) return '—';
      // Показываем сердечки, но ограничиваем длину для очень большого числа
      if (safe <= 6) return '❤'.repeat(safe);
      return `❤×${safe}`;
    }

    _showLevelBanner(text) {
      const el = this.ui.levelBanner;
      el.textContent = text;
      el.classList.add('level-banner--show');
      this.levelBannerTimer = 1.6;
      // Дополнительная страховка скрытия
      window.clearTimeout(this._bannerTimeout);
      this._bannerTimeout = window.setTimeout(() => {
        this._hideLevelBanner();
      }, 1600);
    }

    _hideLevelBanner() {
      this.ui.levelBanner.classList.remove('level-banner--show');
    }

    _showScreen(name) {
      Object.keys(this.ui.screens).forEach((key) => {
        const el = this.ui.screens[key];
        el.classList.toggle('screen--active', key === name);
      });
    }

    _showOverlay(el) {
      el.classList.add('overlay--active');
      el.setAttribute('aria-hidden', 'false');
    }

    _hideOverlay(el) {
      el.classList.remove('overlay--active');
      el.setAttribute('aria-hidden', 'true');
    }

    _showGameOver(result, isVictory = false) {
      const score = Math.floor(this.score);
      const best = Records.bestScore();
      this.ui.resultScore.textContent = String(score);
      this.ui.resultBest.textContent = String(best);
      this.ui.resultLevel.textContent = String(this.level);
      this.ui.resultTime.textContent = formatTime(this.elapsed);

      // Заголовок и подзаголовок экрана завершения
      const title = document.getElementById('gameover-title');
      const eyebrow = this.ui.overlayGameOver.querySelector('.eyebrow');
      if (isVictory) {
        title.textContent = 'Победа!';
        title.classList.remove('overlay-title--danger');
        title.style.color = '#35f0d0';
        if (eyebrow) { eyebrow.textContent = 'Миссия выполнена'; eyebrow.classList.remove('eyebrow--danger'); eyebrow.style.color = '#35f0d0'; }
        this.ui.newRecord.textContent = result.isBest && score > 0
          ? '🏆 Победа и новый рекорд! Вы легенда Неонового сектора.'
          : 'Вы достигли 10 уровня и выжили. Отличная работа, пилот!';
      } else {
        title.textContent = 'Game Over';
        title.classList.add('overlay-title--danger');
        title.style.color = '';
        if (eyebrow) { eyebrow.textContent = 'Полёт окончен'; eyebrow.classList.add('eyebrow--danger'); eyebrow.style.color = ''; }
        if (result.isBest && score > 0) {
          this.ui.newRecord.textContent = '🏆 Новый рекорд! Отличный полёт.';
        } else if (result.place > 0) {
          this.ui.newRecord.textContent = `Ваш результат попал в Топ-5 (место ${result.place}).`;
        } else {
          this.ui.newRecord.textContent = 'До Топ-5 немного не хватило. Попробуйте ещё раз!';
        }
      }

      this._renderLeaderboard(result.records);
      this._showOverlay(this.ui.overlayGameOver);
    }

    _renderLeaderboard(records) {
      const list = this.ui.leaderboard;
      list.innerHTML = '';

      if (!records || records.length === 0) {
        const empty = document.createElement('li');
        empty.className = 'leaderboard__empty';
        empty.textContent = 'Рекордов пока нет — вы будете первым.';
        list.appendChild(empty);
        return;
      }

      records.forEach((record) => {
        const li = document.createElement('li');

        const meta = document.createElement('span');
        meta.className = 'lb-meta';
        const diffLabel = (DIFFICULTIES[record.difficulty] || DIFFICULTIES.normal).label;
        meta.textContent = `${diffLabel} · ур. ${record.level} · ${formatTime(record.time)}`;

        const score = document.createElement('span');
        score.className = 'lb-score';
        score.textContent = String(record.score);

        li.appendChild(meta);
        li.appendChild(score);
        list.appendChild(li);
      });
    }
  }

  // =========================================================
  // 6. ЗАПУСК
  // =========================================================

  function init() {
    // Защита от двойной инициализации
    if (typeof window !== 'undefined' && window.__neonDodgerInitialized) return;
    if (typeof window !== 'undefined') window.__neonDodgerInitialized = true;

    const game = new Game();
    // Экспортируем для отладки в консоли (не обязательно, но удобно)
    if (typeof window !== 'undefined') window.neonDodger = game;
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }

  // Экспорт чистых функций для модульных тестов (Node)
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { ...GameMath, DIFFICULTIES, Records };
  }
})();
