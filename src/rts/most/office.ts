// Headquarters: everything of the program of rules round a battle. The campaigns, the briefings, the
// refit, the saved game and the end of a battle are worked out here (campaign/screens.ts) and told to
// Godot as SCREEN messages; the battle itself is in battle.ts. No input or output of its own but the
// storage it is given, so tests drive it directly.

import { commitPreMissionSnapshot, createNewCampaign, readCampaignSave, restorePreMissionSnapshot, type StorageLike, storeCampaignSave } from '../campaign/campaignSave';
import { CAMPAIGN_LAYOUT } from '../campaign/campaignMap';
import { parseCampaignDifficulty, parseWest } from '../campaign/missionUi';
import { campaignOf, missionById } from '../campaign/missions';
import { briefingOf, campaignMenu, describeSave, missionEnd, type MissionStart, nextMission, refitAct, refitOf, settleVictory, skirmishEnd } from '../campaign/screens';
import { TRAINING } from '../campaign/trainingMission';
import type { CampaignId, CampaignSave, MissionDef } from '../campaign/types';
import { GameMap } from '../map/gameMap';
import { type Fight, missionFight, openingView, saveMeta } from '../sim/launch';
import { loadGame, readSave, saveGame, storeSave } from '../sim/save';
import { type Message, RemoteBattle } from './battle';
import { type Command, MSG, type Screen } from './protocol';

const TRAINED = 'zelazna-kurtyna-szkolenie';

export class Office {
  battle: RemoteBattle | null = null;
  private readonly out: Message[] = [];
  /** the end of the battle has been told */
  private closed = false;

  constructor(private readonly storage: StorageLike | null, private readonly campaignMap = () => new GameMap(CAMPAIGN_LAYOUT.seed, CAMPAIGN_LAYOUT)) {}

  /** Messages written since the last call. */
  take(): Message[] {
    return [...this.out.splice(0), ...(this.battle?.take() ?? [])];
  }

  advance(seconds: number): void {
    this.battle?.advance(seconds);
    if (this.battle && this.battle.sim.winner >= 0 && !this.closed) this.close(this.battle);
  }

  command(c: Command): void {
    switch (c.k) {
      case 'home':
        return this.home();
      case 'campaign': {
        const id: CampaignId = c.id === 'east' ? 'east' : 'west';
        if (c.act === 'new') this.keep(createNewCampaign(parseWest(c.west), parseCampaignDifficulty(c.difficulty), id));
        const camp = this.campaign(id);
        const def = camp && nextMission(camp);
        if (!camp || !def) return this.home();
        if (c.act === 'brief' && camp.phase === 'refit') {
          camp.phase = 'briefing';
          commitPreMissionSnapshot(camp);
          this.keep(camp);
        }
        if (def.index > 1 && (camp.phase === 'refit' || c.act === 'refit')) return this.refit(camp, def);
        return this.show({ s: 'brief', brief: briefingOf(def, camp.faction, camp.difficulty, camp), back: def.index > 1 ? 'refit' : 'home' });
      }
      case 'refit': {
        const camp = this.campaign(c.id);
        const def = camp && nextMission(camp);
        if (!camp || !def) return this.home();
        if (refitAct(camp, def, c.act, c.what)) this.keep(camp);
        return this.refit(camp, def);
      }
      case 'brief': {
        const def = missionById(c.id);
        if (!def) return this.home();
        return this.show({ s: 'brief', brief: briefingOf(def, parseWest(c.west), def === TRAINING ? 'normal' : parseCampaignDifficulty(c.difficulty), null), back: 'home' });
      }
      case 'mission':
        return this.mission({ id: c.id, faction: parseWest(c.faction), difficulty: parseCampaignDifficulty(c.difficulty), campaign: c.campaign === true }, c.retry === true);
      case 'start':
        return this.begin(new RemoteBattle(c));
      case 'load':
        return this.load();
      case 'save':
        return this.save(c.cam);
      default:
        this.battle?.command(c);
    }
  }

  private show(s: Screen): void {
    this.out.push([MSG.SCREEN, new TextEncoder().encode(JSON.stringify(s))]);
  }

  private home(): void {
    const save = readSave(this.storage);
    this.show({
      s: 'home', west: campaignMenu('west', this.campaign('west')), east: campaignMenu('east', this.campaign('east')),
      save: save ? describeSave(save) : '', training: TRAINING.id, trained: Boolean(this.storage?.getItem(TRAINED)),
    });
  }

  private refit(camp: CampaignSave, next: MissionDef): void {
    // the way back from the briefing: what was bought stays
    camp.phase = 'refit';
    this.show({ s: 'refit', campaign: camp.campaign, refit: refitOf(camp, next) });
  }

  private campaign(id: CampaignId): CampaignSave | null {
    return this.storage && readCampaignSave(this.storage, id);
  }

  private keep(camp: CampaignSave): void {
    if (!this.storage || !storeCampaignSave(camp, this.storage)) throw new Error('Nie udało się zapisać kampanii na dysku.');
  }

  private begin(battle: RemoteBattle): void {
    this.battle = battle;
    this.closed = false;
  }

  private mission(s: MissionStart, retry: boolean): void {
    const def = missionById(s.id);
    if (!def) throw new Error(`Nieznana misja: ${s.id}`);
    const camp = s.campaign ? this.campaign(campaignOf(def)) : null;
    if (camp) {
      if (retry) restorePreMissionSnapshot(camp);
      else {
        camp.phase = 'briefing';
        commitPreMissionSnapshot(camp);
      }
      this.keep(camp);
    }
    const fight = missionFight(this.campaignMap(), def, s, camp);
    this.begin(new RemoteBattle({ fight, seed: CAMPAIGN_LAYOUT.seed, level: s.difficulty, def, camera: openingView(fight.sim, fight.side), loaded: false }));
  }

  private load(): void {
    const data = readSave(this.storage);
    if (!data) return this.home();
    const { meta } = data;
    let game: ReturnType<typeof loadGame>;
    try {
      game = loadGame(data, meta.mission ? this.campaignMap() : new GameMap(meta.seed));
    } catch (e) {
      return this.show({ s: 'saved', ok: false, text: `Nie da się wczytać gry: ${e instanceof Error ? e.message : String(e)}` });
    }
    const { sim, ai } = game;
    sim.playerSide = meta.side;
    if (sim.mission && meta.mission?.campaign) sim.mission.campaign = true;
    const fight: Fight = { sim, ai, side: meta.side, difficulty: meta.difficulty };
    const { tx, tz, dist, yaw, tilt } = meta.camera;
    const def = sim.mission ? missionById(sim.mission.defId) : undefined;
    this.begin(new RemoteBattle({ fight, seed: meta.seed, level: parseCampaignDifficulty(meta.mission?.difficulty), def, camera: { x: tx, z: tz, dist, yaw, tilt }, loaded: true }));
  }

  private save(cam: Extract<Command, { k: 'save' }>['cam']): void {
    const b = this.battle;
    if (!b) return;
    const { x, z, dist, yaw, tilt } = cam;
    const { fight: f, job } = b;
    const data = saveGame(f.sim, f.ai, saveMeta(f.sim, f.side, job.seed, f.difficulty, job.level, job.def, { tx: x, tz: z, dist, yaw: yaw - Math.PI, tilt }, Date.now()));
    const ok = storeSave(data, this.storage);
    this.show({ s: 'saved', ok, text: ok ? describeSave(data) : 'Nie udało się zapisać gry na dysku.' });
  }

  private close(b: RemoteBattle): void {
    this.closed = true;
    const { sim, side } = b;
    const { def, level } = b.job;
    if (!sim.mission || !def) return this.show({ s: 'end', end: skirmishEnd(sim, side), mission: null, campaign: null });
    if (def === TRAINING) this.storage?.setItem(TRAINED, '1');
    let camp = sim.mission.campaign ? this.campaign(campaignOf(def)) : null;
    const settled = settleVictory(sim, def, level, camp);
    if (settled) {
      this.keep(settled);
      camp = settled;
    }
    this.show({
      s: 'end', end: missionEnd(sim, def, camp), campaign: camp?.campaign ?? null,
      mission: { id: def.id, faction: sim.mission.playerFaction, difficulty: level, campaign: sim.mission.campaign === true },
    });
  }
}
