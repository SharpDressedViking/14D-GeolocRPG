import type { Journal } from './journal';
import type { AffixId, Rarity } from './data/gear';
import type { SavedBattle } from './savedBattle';

/** One piece of equipment: a base item (ITEMS id) with a rarity and its random suffixes. */
export interface Gear {
  uid: string;
  base: string;
  rarity: Rarity;
  /** Level it dropped / was bought at: sets suffix strength, fixed afterwards. */
  ilvl: number;
  affixes: AffixId[];
}

/** Map look: a CSS filter over the same OSM tiles (so the offline tile cache keeps working). */
export type MapStyle = 'parchment' | 'night' | 'plain';
/** Icon look: pixel art palettes, or the original emoji. */
export type IconStyle = 'neon' | 'sepia' | 'emoji';

export type ClassId = 'barbarian' | 'rogue' | 'cleric' | 'bard' | 'wizard' | 'warrior';
/** The 6 character stats (D&D style): STR, DEX, CON, INT, WIS, CHA. */
export type AttrId = 'audacity' | 'reflexes' | 'thickSkin' | 'bureaucratese' | 'streetSmarts' | 'smallTalk';
export type Attributes = Record<AttrId, number>;
export type ResourceId = 'dignity' | 'caffeine' | 'patience';
export type StatusId =
  | 'backPain'
  | 'heatwave'
  | 'exhaustion'
  | 'embarrassed'
  // internal combat-only effects
  | 'pumped' // +20% damage dealt (Group Selfie)
  | 'happyHour' // +30% damage dealt (Happy Hour)
  | 'taunt' // draws enemy attacks, damage taken -60% (Double Parking)
  | 'stunned' // skips next turn (Pointless Small Talk)
  | 'spotlight' // draws enemy attacks, no damage reduction (Well, Actually)
  | 'hyped'
  | 'toasted'
  | 'sanitized'
  | 'confused'
  | 'poisoned'
  | 'weakened'
  | 'exposed'
  | 'tagged'
  | 'dugIn';

export interface Stats {
  dignity: number;
  caffeine: number;
  patience: number;
}

export interface Character {
  id: string;
  name: string;
  classId: ClassId;
  level: number;
  xp: number;
  cur: Stats;
  /** Current stat values: class start + points spent. */
  attrs: Attributes;
  /** Stat points earned on level-up and not spent yet (+2 per level). */
  statPoints: number;
  /** Learned talents (own root first). */
  talents: string[];
  /** Talent points not spent yet (+1 every 3 levels). */
  talentPoints: number;
  weapon: Gear | null;
  accessory: Gear | null;
  /** Unique companion (e.g. a spared campaign boss): id in data/uniques.ts. Fixed progression, no build choice. */
  unique?: string;
}

export type PlaceType =
  | 'tavern'
  | 'alchemist'
  | 'emporium'
  | 'armorer'
  | 'guild'
  | 'travel'
  | 'hostile';

export interface Poi {
  id: string; // e.g. "node/123"
  name: string;
  type: PlaceType;
  /** Real-world kind from OSM tags, e.g. "Bus stop", "Post office". */
  kind?: string;
  lat: number;
  lon: number;
  fake?: boolean;
}

export type QuestKind = 'delivery' | 'pestControl' | 'zoneClearing' | 'errands' | 'bounty' | 'patrol';

export interface Quest {
  id: string;
  kind: QuestKind;
  title: string;
  text: string;
  rewardCoins: number;
  rewardXp: number;
  // delivery
  pickupPoi?: Poi;
  dropPoi?: Poi;
  pickedUp?: boolean;
  /** Local day a delivery place was last reported "not reachable" (once a day per quest). */
  rerollDay?: string;
  // pestControl, bounty (any enemy, no enemyId), patrol (count/progress in metres)
  enemyId?: string;
  count?: number;
  progress?: number;
  // zoneClearing (any daily Hostile Zone; zonePoi only on quests from older saves)
  zonePoi?: Poi;
  // errands
  placeType?: PlaceType;
  visited?: string[];
  /** Rare extra reward, rolled when the quest is offered (shown on the board). */
  bonus?: QuestBonus;
  /** The tutorial's practice quest (src/guide.ts). */
  tutorial?: boolean;
  done: boolean;
}

/** Gear is rolled up front; a companion is only a name and class, built at the party's level on hand-in. */
export type QuestBonus = { kind: 'gear'; gear: Gear } | { kind: 'companion'; name: string; classId: ClassId };

export interface TavernOffer {
  expires: number;
  companions: Character[];
  quests: Quest[];
  /** Tutorial: this companion joins for free. */
  freeId?: string;
}

export interface WalkState {
  anchor: { lat: number; lon: number; t: number } | null;
  sinceRoll: number; // metres accumulated toward the next find roll
  total: number; // metres walked, lifetime
  day: string; // local date (YYYY-MM-DD) that `today` refers to
  today: number; // metres walked on `day`
  goalsClaimed: number; // how many DAILY_GOALS were awarded on `day`
  lastFixAt?: number; // time of the last position fix (gap detection, walk.ts maxGapMs)
}

/** An enemy group wandering on the map (Pokemon-Go style). Tap it when close to fight. */
export interface Spawn {
  id: string;
  lat: number;
  lon: number;
  enemies: { id: string; level: number }[];
  expires: number; // ms timestamp
  dir?: number; // wander heading in radians (0 = north)
  /** Tutorial enemy (src/guide.ts): stays put and never expires. */
  tutorial?: boolean;
}

/** A daily Hostile Zone: a mini-dungeon of waves ending with a boss and a chest. */
export interface Zone {
  id: string;
  name: string;
  theme: string; // key into ZONE_THEMES
  place?: string; // real place it sits on, if any
  lat: number;
  lon: number;
  found: boolean; // revealed by walking close enough
  wave: number; // waves already cleared in the current run
  cleared: boolean;
  lost?: boolean; // walked away mid-run: closed until tomorrow
  /** Campaign story zone (src/campaign.ts): not part of the daily list, its own waves and boss. */
  story?: boolean;
  /** Tutorial practice zone (src/guide.ts). */
  tutorial?: boolean;
  /** True while a zone run is in progress (DES-41). */
  run?: boolean;
}

export interface ZoneState {
  day: string; // local date the zones belong to; all reset at local midnight
  cells: string[]; // grid cells already generated today
  list: Zone[];
}

/** The player's own Base (src/base.ts). */
export interface Base {
  lat: number;
  lon: number;
  setAt: number;
  /** Last time it was moved (null = never moved since first set up). */
  movedAt: number | null;
  /** Gear kept at the Base (max BASE.storageMax). */
  storage: Gear[];
}

export interface GameState {
  version: number;
  createdAt: number;
  player: Character;
  companions: Character[];
  coins: number;
  /** Consumables by id (stack). */
  inventory: Record<string, number>;
  /** Equipment in the bag, one entry per piece (not equipped). */
  gear: Gear[];
  quests: Quest[];
  cooldowns: Record<string, number>; // key -> timestamp (ms) when available again
  tavernOffers: Record<string, TavernOffer>;
  humiliatedUntil: number | null;
  lastRegenAt: number;
  walk: WalkState;
  spawns: Spawn[];
  lastSpawnAt: number;
  zones: ZoneState;
  log: string[];
  settings: { debug: boolean; simSpeed: number; mapStyle: MapStyle; iconStyle: IconStyle; iconBg: boolean };
  lastPos: { lat: number; lon: number } | null;
  /** First-play tips already seen (see src/tutorial.ts). */
  tips: string[];
  /** Active mission for the map arrow: 'story' or a quest id (src/tracking.ts). */
  tracked?: string | null;
  /** Quests completed whose reward popup the player hasn't closed yet (src/ui/questReward.ts). */
  rewardCards?: QuestRewardCard[];
  /** Lifetime numbers for the Journal screen. */
  journal: Journal;
  /** Player-chosen Base, null until set up. */
  base: Base | null;
  /** Companions waiting at the Base (max COMPANION_DEPOT), swapped with the party only there. */
  reserve: Character[];
  /** Main quest campaign progress (src/campaign.ts). */
  campaign: CampaignState;
  /** Guided tutorial before Act I (src/guide.ts). */
  tutorial: TutorialState;
  /** Timestamp of the last write (DES-3). */
  savedAt: number;
  /** Saved in-progress battle (DES-2), null outside combat or in a Zone. */
  battle: SavedBattle | null;
}

export interface TutorialState {
  /** Index in GUIDE_STEPS. */
  step: number;
  done: boolean;
  /** Tutorial places shown on the map while their part lasts. */
  places: Poi[];
  tavernId: string | null;
  shopId: string | null;
  /** The tutorial enemy currently waiting on the map. */
  spawnId: string | null;
  zone: Zone | null;
  questDone: boolean;
  shopVisited: boolean;
  unread: { title: string; text: string } | null;
  /** Cards waiting behind `unread` (several can come at once, none is dropped). */
  queue?: { title: string; text: string }[];
  /** The last card shown: the tutorial panel (tap on the tracker) shows it again. */
  last?: { title: string; text: string } | null;
  /** One-time cards already shown inside a step (e.g. 'questTaken', 'questReady'). */
  said?: string[];
  /** Local day each objective ('tavern', 'shop', 'enemy', 'zone') was last reported "not reachable". */
  reported?: Record<string, string>;
  /** Real places reported "not reachable", never picked again by the tutorial. */
  rejected?: string[];
  /** Tutorial things (place / spawn / zone ids) already checked against the walkable ways. */
  checked?: string[];
}

/** A story popup: lines to read. `note`: a line along the way, OK just closes it. */
export interface StoryCard {
  title: string;
  lines: string[];
  note?: boolean;
}

/** A fixed story place: a real place when one fits, otherwise a spot near the Base. */
export interface StoryPlace {
  lat: number;
  lon: number;
  name: string;
  poiId?: string;
  /** Checked against the walkable ways (roads.ts): moved onto a street, or picked again if none is near. */
  checked?: boolean;
}

export interface CampaignState {
  /** Current act (0-based) and step inside it. step = steps.length means the act is over. */
  act: number;
  step: number;
  /** The current step was started (its intro read). */
  started: boolean;
  /** Counter for walk / defeat / errand steps. */
  progress: number;
  /** Errands: place types already visited. */
  visited: string[];
  /** Fixed place of the current step (visit / fight / zone), picked around the Base when it starts. */
  place: StoryPlace | null;
  /** Story zone of the current step, while it is active. */
  zone: Zone | null;
  /** Local day a step was last completed (STEPS_PER_DAY a day). */
  lastDoneDay: string | null;
  /** Steps completed on lastDoneDay (older saves: missing = 1). */
  doneToday?: number;
  /** End-of-act choices, by act index. */
  choices: Record<number, 'spare' | 'item'>;
  /** Act boss beaten, choice not made yet. */
  pendingChoice: number | null;
  /** Story lines not read yet (shown in a card). `note`: a line along the way, OK just closes it. */
  unread: StoryCard | null;
  /** Cards waiting behind `unread`: none replaces another (user, 21/12). */
  queue?: StoryCard[];
  /** Local day the current step's place was last reported "not reachable" (once a day per objective). */
  rerollDay?: string | null;
  /** Places of the current step reported "not reachable", never picked again for it. */
  rejected?: string[];
  /** Reply picked in the light dialogue, by key (flavour only). */
  replies: Record<string, number>;
}

/** What a completed quest paid out, for the popup the player closes (user, 20/12). */
export interface QuestRewardCard {
  title: string;
  /** e.g. "Delivered to Bar Sport!" */
  headline: string;
  icon: string;
  coins: number;
  xp: number;
  /** Bonus gear or companion line, if any. */
  bonus?: string;
  /** "X reached level N!" lines. */
  levelUps: string[];
  /** Guild hand-in bonus label, e.g. "+10% coins on hand-in". */
  guild?: string;
}
