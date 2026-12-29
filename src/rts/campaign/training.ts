// The lessons of the training mission. Each one says what to do (with a mouse and keyboard, or by
// touch), points at a place or a button, and is over when the player has done it. Pure logic over
// the simulation and a small view of the interface, so tests can play it through.

import { PACKAGES, SPEC, type UnitKey } from '../config';
import type { Sim } from '../sim/sim';
import type { Unit } from '../sim/unit';
import { isUnitLiving, type MissionState, resolvePlace } from './mission';
import { findFreeSpot } from './placement';
import { PLAYER_PKG } from './roles';
import { TRAINING, TRAINING_START } from './trainingMission';

/** What the lessons read from the interface. */
export interface TrainingView {
  cam: { tx: number; tz: number; dist: number; yaw: number };
  selection: readonly Unit[];
  paused: boolean;
  speed: number;
  groups: number;
}

/** Where a lesson points: a circle on the ground, or a unit (its position). */
export interface TrainingMark {
  x: number;
  z: number;
  r: number;
}

interface Start {
  cam: TrainingView['cam'];
  speed: number;
  time: number;
  queued: number;
  /** squads on foot (ids) */
  onFoot: number[];
}

/** The state a lesson is judged by: the battle, the view now, and how things were when it began. */
interface Ctx {
  sim: Sim;
  v: TrainingView;
  start: Start;
  /** camera travel (m), turn (rad), zoom ratio and a pause seen since the lesson began */
  moved: number;
  turned: number;
  zoomed: number;
  sawPause: boolean;
  own: Unit[];
  foes: Unit[];
}

export interface Lesson {
  id: string;
  title: string;
  mouse: string;
  touch: string;
  /** for the Godot version, where its panels differ from the browser's */
  desk?: string;
  /** ids of HUD elements to light up */
  hud?: readonly string[];
  mark?: (c: Ctx) => TrainingMark | null;
  enter?: (c: Ctx) => void;
  done: (c: Ctx) => boolean;
}

const SIDE = TRAINING.playerSide;
const MOVE_TO = { x: TRAINING_START.x + 160, z: TRAINING_START.z - 50 } as const;
/** seconds the "well done" stays before the next lesson */
const PRAISE_S = 1.4;

const wolka = (sim: Sim, dx: number, dz: number) => resolvePlace(sim, { site: 'Wólka', dx, dz });
const near = (u: Unit, p: { x: number; z: number }, r: number) => Math.hypot(u.x - p.x, u.z - p.z) <= r;
const isTank = (u: Unit) => u.spec.cls === 'tank';
const isCarrier = (u: Unit) => u.spec.cls === 'ifv';
const onUnit = (u: Unit | undefined, r = 14): TrainingMark | null => (u ? { x: u.x, z: u.z, r } : null);
const squadOut = (c: Ctx) => c.own.find((u) => u.isInfantry && u.onMap);
/** One of the squads that were on foot has got in (a bought squad drives up in its own vehicle: that does not count). */
const squadAboard = (c: Ctx) =>
  c.own.some((u) => u.isInfantry && u.carrierId >= 0 && (c.start.onFoot.length === 0 || c.start.onFoot.includes(u.id)));

/** The house on the near edge of the village that the squad is asked to take. */
function houseMark(sim: Sim): TrainingMark | null {
  const at = wolka(sim, -51, -4);
  let best: TrainingMark | null = null;
  let bestD = Infinity;
  sim.map.buildings.forEach((b, i) => {
    const d = Math.hypot(b.x - at.x, b.z - at.z);
    if (d < bestD && !sim.isBuildingWrecked(i)) {
      bestD = d;
      best = { x: b.x, z: b.z, r: 14 };
    }
  });
  return best;
}

export const LESSONS: readonly Lesson[] = [
  {
    id: 'pan',
    title: 'Przesuń mapę',
    mouse: 'Klawisze W S A D albo strzałki. Możesz też przeciągnąć mapę środkowym przyciskiem myszy.',
    touch: 'Przeciągnij mapę jednym palcem.',
    done: (c) => c.moved > 120,
  },
  {
    id: 'zoom',
    title: 'Przybliż i oddal',
    mouse: 'Kręć kółkiem myszy. Działają też klawisze + i −.',
    touch: 'Rozsuń lub zsuń dwa palce.',
    done: (c) => c.zoomed > 1.6,
  },
  {
    id: 'turn',
    title: 'Obróć widok',
    mouse: 'Klawisze Q i E. Gdy nic nie jest zaznaczone, możesz też przeciągnąć prawym przyciskiem myszy.',
    touch: 'Połóż dwa palce i obróć je jak pokrętło.',
    done: (c) => c.turned > 0.5,
  },
  {
    id: 'select',
    title: 'Zaznacz czołg',
    mouse: 'Kliknij czołg w żółtym okręgu lewym przyciskiem.',
    touch: 'Stuknij czołg w żółtym okręgu.',
    mark: (c) => onUnit(c.own.find((u) => isTank(u) && u.onMap)),
    done: (c) => c.v.selection.some(isTank),
  },
  {
    id: 'move',
    title: 'Wyślij czołg',
    mouse: 'Przy zaznaczonym czołgu kliknij prawym przyciskiem miejsce w okręgu. Dwa kliknięcia to jazda pełną prędkością.',
    touch: 'Przy zaznaczonym czołgu stuknij miejsce w okręgu. Dwa stuknięcia to jazda pełną prędkością. Po rozkazie zaznaczenie znika.',
    mark: () => ({ ...MOVE_TO, r: 40 }),
    done: (c) => c.own.some((u) => isTank(u) && near(u, MOVE_TO, 60)),
  },
  {
    id: 'pause',
    title: 'Zatrzymaj czas',
    mouse: 'Naciśnij Spację, a potem jeszcze raz, żeby wznowić. W czasie pauzy też możesz wydawać rozkazy.',
    touch: 'Stuknij ⏸ u góry, a potem ▶, żeby wznowić. W czasie pauzy też możesz wydawać rozkazy.',
    hud: ['btn-pause'],
    done: (c) => c.sawPause && !c.v.paused,
  },
  {
    id: 'speed',
    title: 'Zmień prędkość gry',
    mouse: 'Kliknij zegar u góry albo użyj klawiszy [ i ]. Przydaje się, gdy jednostki daleko jadą.',
    desk: 'Kliknij inne tempo u góry (×2, ×3) albo użyj klawiszy [ i ]. Przydaje się, gdy jednostki daleko jadą.',
    touch: 'Stuknij zegar u góry. Przydaje się, gdy jednostki daleko jadą.',
    hud: ['clock'],
    done: (c) => c.v.speed !== c.start.speed,
  },
  {
    id: 'many',
    title: 'Zaznacz kilka jednostek',
    mouse: 'Przeciągnij ramkę lewym przyciskiem. Dwa kliknięcia w jednostkę zaznaczają ten sam typ, trzy wszystkie na ekranie.',
    touch: 'Stuknij swoją jednostkę trzy razy: zaznaczysz wszystkie na ekranie. Dwa stuknięcia zaznaczają ten sam typ.',
    done: (c) => c.v.selection.length >= 2,
  },
  {
    id: 'group',
    title: 'Zapamiętaj oddział',
    mouse: 'Naciśnij Ctrl+1 albo „+ Oddział” na dole. Potem klawisz 1 zaznaczy te same jednostki.',
    touch: 'Zaznacz jednostki i stuknij „+ Oddział” na dole. Potem jego przycisk zaznaczy te same jednostki.',
    hud: ['ctrl-groups'],
    done: (c) => c.v.groups > 0,
  },
  {
    id: 'front',
    title: 'Ustaw linię frontu',
    mouse: 'Zaznacz czołgi, przytrzymaj prawy przycisk i przeciągnij. Jednostki staną w linii i zwrócą się w stronę strzałki.',
    touch: 'Zaznacz czołgi (2 stuknięcia), przytrzymaj palec na ziemi i przeciągnij. Jednostki staną w linii i zwrócą się w stronę strzałki.',
    done: (c) =>
      c.own.some((u) => u.orders.some((o) => o.kind === 'move' && o.facing !== undefined)) ||
      [...c.sim.groups.values()].some((g) => g.front !== null),
  },
  {
    id: 'unload',
    title: 'Wysadź piechotę',
    mouse: 'Zaznacz bojowy wóz piechoty i naciśnij U albo przycisk „Wysadź”.',
    touch: 'Zaznacz bojowy wóz piechoty i stuknij „Wysadź”.',
    hud: ['cmd-unload'],
    mark: (c) => onUnit(c.own.find((u) => isCarrier(u) && u.onMap && u.passengers.length > 0)),
    done: (c) => Boolean(squadOut(c)),
  },
  {
    id: 'drone',
    title: 'Wyślij dron za Wólkę',
    mouse: 'Zaznacz drużynę piechoty, naciśnij I albo „Dron rozp.” i kliknij okrąg za wsią. Dron pokaże ukrytego wroga.',
    touch: 'Zaznacz drużynę piechoty, stuknij „Dron rozp.” i wskaż okrąg za wsią. Dron pokaże ukrytego wroga.',
    hud: ['cmd-drone-recon'],
    mark: (c) => ({ ...wolka(c.sim, 215, -160), r: 70 }),
    done: (c) => c.foes.length === 0 || (c.foes.some((u) => u.visibleTo[SIDE]) && c.sim.drones.some((d) => d.side === SIDE && d.kind === 'recon')),
  },
  {
    id: 'mortar',
    title: 'Ostrzelaj wroga z moździerza',
    mouse: 'Zaznacz moździerz, naciśnij J albo „Ostrzał” i kliknij czerwony znak wroga. Moździerz strzela tylko na rozkaz.',
    touch: 'Zaznacz moździerz, stuknij „Ostrzał” i wskaż czerwony znak wroga. Moździerz strzela tylko na rozkaz.',
    hud: ['cmd-fire'],
    mark: (c) => onUnit(c.own.find((u) => u.spec.cls === 'mortar'), 18),
    done: (c) => c.foes.length === 0 || c.own.some((u) => u.spec.cls === 'mortar' && u.firedAt > c.start.time),
  },
  {
    id: 'attack',
    title: 'Uderz czołgami',
    mouse: 'Zaznacz oba czołgi, naciśnij F albo „Atak w ruchu” i kliknij okrąg. Czołgi same staną do walki, gdy zobaczą wroga. Zniszcz wszystkich.',
    touch: 'Zaznacz oba czołgi (2 stuknięcia), stuknij „Atak w ruchu” i wskaż okrąg. Czołgi same staną do walki, gdy zobaczą wroga. Zniszcz wszystkich.',
    hud: ['cmd-attack'],
    mark: (c) => ({ ...(c.foes.find((u) => u.visibleTo[SIDE]) ?? wolka(c.sim, 215, -160)), r: 40 }),
    enter: (c) => {
      // the mortar may have hit everything already: there is always something left for the tanks
      if (c.foes.length === 0) {
        const at = wolka(c.sim, 215, -160);
        const u = c.sim.spawn('bmp2m', 1, at.x, at.z, -Math.PI / 2);
        c.sim.mission?.heldUnitIds.push(u.id);
        c.foes.push(u);
        c.sim.message(SIDE, 'Za Wólkę podjechał kolejny wóz wroga');
      }
      for (const u of c.foes) u.holdFire = false;
    },
    done: (c) => c.foes.length === 0,
  },
  {
    id: 'shop',
    title: 'Zamów posiłki',
    mouse: 'W panelu „Posiłki” po prawej kliknij wybraną jednostkę. Płacisz punktami dowodzenia (PD), a jednostka przyjedzie drogą.',
    desk: 'W panelu po prawej kliknij wybraną jednostkę. Płacisz punktami dowodzenia (PD), a jednostka przyjedzie drogą.',
    touch: 'W panelu „Posiłki” po prawej stuknij wybraną jednostkę. Płacisz punktami dowodzenia (PD), a jednostka przyjedzie drogą.',
    hud: ['shop'],
    enter: (c) => {
      const cost = Math.max(...PACKAGES.filter((p) => TRAINING.player.roles.some((r) => p.id === PLAYER_PKG[r][c.sim.factions[SIDE]])).map((p) => p.cost));
      const st = c.sim.sides[SIDE];
      st.points = Math.max(st.points, cost);
    },
    done: (c) => c.sim.sides[SIDE].queue.length > c.start.queued,
  },
  {
    id: 'board',
    title: 'Załaduj drużynę',
    mouse: 'Zaznacz drużynę piechoty i kliknij bojowy wóz piechoty prawym przyciskiem.',
    touch: 'Zaznacz drużynę piechoty i stuknij bojowy wóz piechoty.',
    mark: (c) => onUnit(c.own.find((u) => isCarrier(u) && u.passengers.length < u.spec.capacity)),
    done: squadAboard,
  },
  {
    id: 'unloadAt',
    title: 'Podwieź drużynę do wsi',
    mouse: 'Zaznacz wóz z drużyną, naciśnij Shift+U albo „Wysadź tam” i kliknij okrąg przy wsi.',
    touch: 'Zaznacz wóz z drużyną, stuknij „Wysadź tam” i wskaż okrąg przy wsi.',
    hud: ['cmd-unload-at'],
    mark: (c) => ({ ...wolka(c.sim, -95, 60), r: 35 }),
    done: (c) => c.own.some((u) => u.isInfantry && u.onMap && near(u, wolka(c.sim, -95, 60), 150)),
  },
  {
    id: 'house',
    title: 'Obsadź dom',
    mouse: 'Zaznacz drużynę i kliknij dom w okręgu prawym przyciskiem. W domu piechota jest dużo bezpieczniejsza.',
    touch: 'Zaznacz drużynę i stuknij dom w okręgu. W domu piechota jest dużo bezpieczniejsza.',
    mark: (c) => houseMark(c.sim),
    done: (c) => c.own.some((u) => u.garrison >= 0),
  },
  {
    id: 'capture',
    title: 'Utrzymaj Wólkę',
    mouse: 'Zostań we wsi. Miejscowość jest Twoja, gdy stoją w niej Twoje jednostki, a wroga już nie ma.',
    touch: 'Zostań we wsi. Miejscowość jest Twoja, gdy stoją w niej Twoje jednostki, a wroga już nie ma.',
    mark: (c) => ({ ...wolka(c.sim, 0, 0), r: 120 }),
    done: (c) => c.sim.objectives.some((o) => o.site.name === 'Wólka' && o.owner === SIDE),
  },
];

/** What the panel shows. */
export interface TrainingCard {
  step: number;
  total: number;
  lesson: Lesson;
  praise: boolean;
  /** the last lesson ends the mission by itself */
  skippable: boolean;
}

export class Training {
  private ctx: Ctx | null = null;
  private last: TrainingView['cam'] | null = null;
  private praise = 0;
  private careAt = -1;

  constructor(
    private readonly sim: Sim,
    private readonly mission: MissionState,
  ) {}

  get finished(): boolean {
    return this.mission.lesson >= LESSONS.length;
  }

  card(): TrainingCard | null {
    const lesson = LESSONS[this.mission.lesson];
    if (!lesson) return null;
    return { step: this.mission.lesson + 1, total: LESSONS.length, lesson, praise: this.praise > 0, skippable: this.mission.lesson < LESSONS.length - 1 };
  }

  mark(): TrainingMark | null {
    if (!this.ctx || this.praise > 0) return null;
    return LESSONS[this.mission.lesson]?.mark?.(this.ctx) ?? null;
  }

  /** Once a frame, in real seconds: the lessons go on while the battle is paused. */
  update(dt: number, v: TrainingView): void {
    const lesson = LESSONS[this.mission.lesson];
    if (!lesson || this.sim.winner >= 0) return;
    const fresh = !this.ctx;
    const c = this.refresh(v);
    if (fresh) lesson.enter?.(c);
    this.care(c, lesson);
    if (this.praise > 0) {
      this.praise -= dt;
      if (this.praise <= 0) this.next();
      return;
    }
    if (lesson.done(c)) this.praise = PRAISE_S;
  }

  skip(): void {
    if (this.card()?.skippable) this.next();
  }

  private next(): void {
    this.praise = 0;
    this.ctx = null;
    this.last = null;
    this.mission.lesson++;
    if (!this.finished) return;
    // the mission itself ends at its next look at the objectives
    const o = this.mission.objectives.find((p) => p.id === 'lessons');
    if (o) o.status = 'done';
  }

  private refresh(v: TrainingView): Ctx {
    const units = this.sim.unitList.filter(isUnitLiving);
    const own = units.filter((u) => u.side === SIDE);
    const foes = units.filter((u) => u.side !== SIDE);
    if (!this.ctx) {
      this.ctx = {
        sim: this.sim, v, own, foes, moved: 0, turned: 0, zoomed: 1, sawPause: false,
        start: { cam: { ...v.cam }, speed: v.speed, time: this.sim.time, queued: this.sim.sides[SIDE].queue.length, onFoot: own.filter((u) => u.isInfantry && u.onMap).map((u) => u.id) },
      };
      this.last = { ...v.cam };
    }
    const c = this.ctx;
    const last = this.last!;
    c.v = v;
    c.own = own;
    c.foes = foes;
    c.moved += Math.hypot(v.cam.tx - last.tx, v.cam.tz - last.tz);
    c.turned += Math.abs(v.cam.yaw - last.yaw);
    c.zoomed = Math.max(c.zoomed, v.cam.dist / c.start.cam.dist, c.start.cam.dist / v.cam.dist);
    c.sawPause ||= v.paused;
    this.last = { ...v.cam };
    return c;
  }

  /** Keeps the lessons possible: lost units are replaced, a lost drone and spent ammunition come back. */
  private care(c: Ctx, lesson: Lesson): void {
    const sim = this.sim;
    if (sim.time - this.careAt < 1 && this.careAt >= 0) return;
    this.careAt = sim.time;
    const west = this.mission.playerFaction;
    const nato = west === 'nato';
    const need: [(u: Unit) => boolean, UnitKey, string][] = [
      [(u) => isTank(u) && !u.immobilized && !u.gunDamaged, nato ? 'm1a2' : 'k2', 'czołg'],
      [(u) => isCarrier(u) && !u.immobilized, nato ? 'm2a4' : 'borsuk', 'bojowy wóz piechoty'],
      [(u) => u.isInfantry, nato ? 'usInf' : 'plInf', 'drużyna piechoty'],
      [(u) => u.spec.cls === 'mortar', nato ? 'm1129' : 'rak', 'moździerz'],
    ];
    need.forEach(([ok, key, name], i) => {
      if (c.own.some(ok)) return;
      const spec = SPEC[key];
      const spot = findFreeSpot(sim.map, TRAINING_START.x, TRAINING_START.z + i * 30, sim.map.navClass(spec.mobility, spec.amphibious), sim.unitList.filter((u) => u.onMap), spec.cls === 'infantry');
      sim.spawn(key, SIDE, spot.x, spot.z, Math.PI / 2);
      sim.message(SIDE, `Na poligon dojeżdża zastępstwo: ${name}`);
    });
    for (const u of c.own) for (const w of u.weapons) if (w.ammo < w.spec.burst) w.ammo = Math.min(w.spec.ammo, w.spec.burst * 5);
    if (lesson.id === 'drone' && !sim.drones.some((d) => d.side === SIDE && d.kind === 'recon') && !c.own.some((u) => u.isInfantry && u.reconDrones > 0)) {
      const squad = c.own.find((u) => u.isInfantry);
      if (squad) squad.reconDrones = 1;
    }
    // easy targets: nobody shoots before the lesson about attacking, and nothing they have stops a tank
    const quiet = LESSONS.findIndex((l) => l.id === 'attack') > this.mission.lesson;
    for (const u of c.foes) {
      if (quiet) u.holdFire = true;
      for (const w of u.weapons) if (w.spec.kind === 'atgm' || w.spec.kind === 'rocket') w.ammo = 0;
    }
  }
}
