// Interface contracts between modules. Runtime code is plain JS with JSDoc
// (`@typedef {import('../types/contracts').X}`); this file is checked by `npm run typecheck`.
// Prose and rationale: docs/contracts.md. Numeric codes: miniprogram/shared/constants.js.

/* ------------------------------------------------------------------ */
/* 1. Shared codes                                                     */
/* ------------------------------------------------------------------ */

/** 0 先秦 | 1 汉魏 | 2 唐 | 3 五代 | 4 宋 | 5 元 | 6 清 */
export type DynastyCode = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type DynastySlug = 'xianqin' | 'hanwei' | 'tang' | 'wudai' | 'song' | 'yuan' | 'qing';
/** GENRE in constants.js: 0 unknown | 1 诗 | 2 词 | 3 曲 | 4 诗经 | 5 楚辞 */
export type GenreCode = 0 | 1 | 2 | 3 | 4 | 5;
/** FORM in constants.js (0 = not a 诗). */
export type FormCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 15;
/** Index into StarsData arrays. Only valid for one dataVersion. */
export type PoetIndex = number;
/** Index into PoetFrame.poems of the COMPLETE frame. Stable within one dataVersion. */
export type PoemIndex = number;
/** 7-char base36, stable across data versions. */
export type PoetId = string;

/* ------------------------------------------------------------------ */
/* 2. Embedded data (main package), parsed                             */
/* ------------------------------------------------------------------ */

/**
 * Result of parseStars(stars.bin). positions/sizes/seeds/poetIdHash are derived at parse
 * time with shared/layout.js (layoutStar, fnv1a32); the file only stores counts, dynasty, flags, names.
 */
export interface StarsData {
  count: number;
  dataVersion: number;
  /** length 3 * count; world units, galaxy radius about 106, Y up, disk in XZ plane. */
  positions: Float32Array;
  /** Relative magnitude, roughly 1.2 to 20 (famous poets doubled). */
  sizes: Float32Array;
  /** Per-star random in [0,1), drives twinkle phase. */
  seeds: Float32Array;
  poemCounts: Uint32Array;
  poetIdHash: Uint32Array;
  dynasty: Uint8Array;
  /** POET_FLAG bits. */
  flags: Uint8Array;
  nameAt(i: PoetIndex): string;
  poetIdAt(i: PoetIndex): PoetId;
  /** Binary search over poetIdHash is NOT possible (sorted by poemCount); implementations keep a Map. */
  indexOfPoetId(id: PoetId): PoetIndex | -1;
}

export interface BiosData {
  count: number;
  /** '' when the poet has no bio. */
  bioAt(i: PoetIndex): string;
}

/** search-meta.json (stored as search-meta.json.zst in the main package). */
export interface SearchMeta {
  v: 1;
  dataVersion: number;
  /** alias (simplified) -> poet indices. Includes 字/号 and curated aliases; never the poet's own name. */
  aliases: Record<string, PoetIndex[]>;
  /** Traditional->simplified single-char map as alternating code points: "蘇苏軾轼..." */
  t2s: string;
  /** cipaiId -> name, sorted by count desc. */
  cipai: string[];
  /** cipaiId -> number of poems with that cipai across the whole corpus. */
  cipaiCounts: number[];
}

/* ------------------------------------------------------------------ */
/* 3. Server / pack data                                               */
/* ------------------------------------------------------------------ */

export interface FileRef {
  /** Relative to the manifest's directory. */
  path: string;
  bytes: number;
  /** lowercase hex */
  sha256: string;
}

export interface PackEntry extends FileRef {
  /** 'famous-selected' | 'famous-full' | 'dynasty-<slug>' */
  id: string;
  kind: 'selected' | 'famous' | 'dynasty';
  /** Display name, e.g. '名家精选', '唐'. */
  name: string;
  /** Only for kind === 'dynasty'. */
  dynasty?: DynastyCode;
  poets: number;
  poems: number;
  /** false only for 'selected': frames hold a subset of each poet's poems. */
  complete: boolean;
  hasCatalog: boolean;
}

/** manifest.json at `${POETRY_BASE_URL}/v${dataVersion}/manifest.json`. JSON Schema: pipeline/schema/manifest.schema.json */
export interface Manifest {
  schema: 1;
  dataVersion: number;
  /** ISO 8601 UTC */
  generatedAt: string;
  source: { repo: 'chinese-poetry/chinese-poetry'; commit: string };
  totals: { poets: number; poems: number };
  /** Files shipped inside the mini program package (not on the server). */
  embedded: {
    stars: FileRef;
    bios: FileRef;
    searchMeta: FileRef;
    famousSelected: FileRef;
  };
  packs: PackEntry[];
  singles: {
    /** Always 'poets/{dynastySlug}/{poetId}.zst' */
    pathTemplate: string;
    count: number;
    totalBytes: number;
  };
}

/** One poem inside a PoetFrame. Text is simplified Chinese. */
export interface Poem {
  /** Canonical PoemIndex (equals array position in complete frames). */
  i: PoemIndex;
  /** Title. For 词 without own title: the cipai name. */
  t: string;
  /** Paragraphs as in the source, punctuation kept. */
  p: string[];
  g: GenreCode;
  f: FormCode;
  /** Cipai name, only for genre 词. */
  r?: string;
  /** Preface (词序 / 题注), optional. */
  pr?: string;
  /** POEM_FLAG bits, omitted when 0. */
  fl?: number;
}

/** Decompressed content of one zstd frame (pack frame or single poet file). UTF-8 JSON. */
export interface PoetFrame {
  v: 1;
  id: PoetId;
  /** Poet name, simplified. */
  n: string;
  d: DynastyCode;
  /** false in famous-selected frames. */
  complete: boolean;
  poems: Poem[];
}

/** Decoded catalog row (see formats.catalogLayout). */
export interface CatalogRef {
  poetIndex: PoetIndex;
  poemIndex: PoemIndex;
  /** NO_CIPAI (0xffff) when not a 词 */
  cipaiId: number;
  genre: GenreCode;
  form: FormCode;
  flags: number;
  /** For 词: `${cipai}·${first clause}`; otherwise the poem title. */
  title: string;
}

/* ------------------------------------------------------------------ */
/* 4. Engine (miniprogram/engine) — platform agnostic, no wx/window     */
/* ------------------------------------------------------------------ */

export interface EngineHost {
  /** WebGL1 context from canvas node `getContext('webgl')`. */
  gl: WebGLRenderingContext;
  /** canvas.requestAnimationFrame / cancelAnimationFrame of the same canvas. */
  requestAnimationFrame(cb: (t: number) => void): number;
  cancelAnimationFrame(id: number): void;
  now(): number;
}

export interface EngineOptions {
  /** CSS pixels */
  width: number;
  height: number;
  /** Already capped by the host (<= 2). Drawing buffer = width * pixelRatio. */
  pixelRatio: number;
  stars: StarsData;
  /** DynastyCode -> '#rrggbb'. Defaults to DYNASTIES colors. */
  palette?: string[];
  quality?: 'auto' | 'high' | 'low';
}

export interface CameraState {
  target: [number, number, number];
  distance: number;
  /** radians, around Y */
  yaw: number;
  /** radians, clamped to (-PI/2, PI/2) */
  pitch: number;
}

/** Touch point in CSS pixels relative to the canvas top-left. */
export interface TouchPoint {
  id: number;
  x: number;
  y: number;
}

export interface EngineEvents {
  /** Short tap that did not move. poetIndex -1 when nothing within 12 css px. */
  tap: { poetIndex: PoetIndex | -1; /** A cloud character was tapped (诗云模式), else -1. While the mode is on, poet stars are not tappable and poetIndex is always -1. */ cloudIndex: number; x: number; y: number };
  /** Throttled to about 10 Hz. `auto` is true when the only motion is the idle auto-rotation. */
  cameraChange: CameraState & { auto: boolean };
  /** Emitted about once per second. */
  fps: { fps: number; quality: 'high' | 'low'; drawnCount: number; /** Character sprites drawn in 诗云模式, 0 while the mode is off. */ cloudParticles: number };
  contextLost: {};
}

export interface Engine {
  start(): void;
  stop(): void;
  resize(width: number, height: number, pixelRatio: number): void;
  /** Releases GL buffers/programs and stops the loop. Instance unusable afterwards. */
  dispose(): void;

  /** Feed raw touches; the engine does rotate (1 finger), pinch zoom + pan (2 fingers) and tap detection. */
  handleTouch(phase: 'start' | 'move' | 'end' | 'cancel', touches: TouchPoint[]): void;
  /** CPU projection pick, nearest visible star within radiusPx (default 12). */
  pick(x: number, y: number, radiusPx?: number): PoetIndex | -1;
  /** Screen position of a star, for label overlays. */
  project(poetIndex: PoetIndex): { x: number; y: number; visible: boolean };

  getCamera(): CameraState;
  setCamera(state: Partial<CameraState>, opts?: { animate?: boolean; durationMs?: number }): Promise<void>;
  /** Animate camera to frame the star (default 1200 ms). Resolves when done or cancelled by a touch. */
  flyTo(poetIndex: PoetIndex, opts?: { durationMs?: number; distance?: number }): Promise<void>;

  /** Selection ring/glow; -1 clears. */
  setSelected(poetIndex: PoetIndex | -1): void;
  /**
   * Relation lines: `vertices` is the ribbon geometry built by pkg-data/relations-lib.js (`index.links(poetIndex, stars).vertices`,
   * 15 floats per vertex, triangles), `halo` the related star indices that get a soft ring (`.halo`). null / empty clears.
   * Uploaded once, fades in about 1.1 s; a visible set fades out first. Hidden while 诗云模式 is on and faded by the
   * dynasty filter of both ends.
   */
  setLinks(vertices: Float32Array | null, halo?: PoetIndex[]): void;
  /** Fades the relation lines and halos out (about 0.5 s). */
  clearLinks(): void;
  /** The line layer, for diagnostics: vertices (0 = nothing uploaded), fade, draw calls so far, and the first GL error seen after a draw (0 = none). */
  getLinkState(): { vertices: number; fade: number; visible: boolean; drawn: number; glError: number };
  /**
   * Slides the camera target (zoom and angle unchanged) so star `poetIndex` appears `screenY` (0 = top, 1 = bottom, a
   * fraction of the height) of the way down; default 700 ms. The poet sheet covers the lower part of the screen, so the
   * page lifts the selected star into the band above it. Resolves when done or interrupted by a touch.
   */
  revealAbove(poetIndex: PoetIndex, screenY: number, opts?: { durationMs?: number }): Promise<void>;
  /** Milliseconds after setLinks until the line animation is over; the host may pause rendering then. */
  readonly linkSettleMs: number;
  /** Light-up map: flags[i] = 1 draws star i bright (and slightly larger), 0 leaves it dim. null = feature off. */
  setLitStars(flags: Uint8Array | null): void;
  /** Collection members stay bright: flags[i] = 1 keeps star i, 0 dims it to 12%; null = no dimming. Independent of setLitStars and the dynasty filter. */
  setMemberStars(flags: Uint8Array | null): void;
  /** Fade star i from dim to lit over about 1.4 s. No-op until setLitStars was called with an array. */
  lightUp(poetIndex: PoetIndex): void;
  /**
   * 诗云模式: true disperses the star map into a slowly swirling cloud of character sprites (stars stay as brighter
   * nuclei), false gathers them back. About 2.6 s, reversible midway. The layer is built on first use and skipped while off.
   */
  setCloudMode(on: boolean): void;
  /** Glyph atlas for the cloud as raw RGBA bytes (alpha = glyph, cells of cols x rows, most frequent character first). null = soft dots. */
  setCloudAtlas(atlas: { width: number; height: number; pixels: Uint8Array; cols: number; rows: number; count: number } | null): void;
  /** Index of the character particle nearest to (x, y) CSS px within radiusPx (default 22), or -1. Only once the cloud is formed and has an atlas. */
  pickCloud(x: number, y: number, radiusPx?: number): number;
  /** Atlas glyph number of a particle (index into the characters the atlas was rendered from), or -1. */
  cloudGlyphAt(particleIndex: number): number;
  /** Screen position of a particle, for anchoring UI. */
  projectCloud(particleIndex: number): { x: number; y: number; visible: boolean };
  /** Enlarge and gild one character (neighbours part, the swirl slows, the galaxy and the other characters dim by about 40%); -1 lets everything settle back. */
  highlightCloud(particleIndex: number): void;
  getCloudState(): { on: boolean; progress: number; particles: number; atlas: boolean };
  /** Nebula skin: tint multiplies star and dust colours, clear is the background colour (rgb 0..1). */
  setSkin(skin: { tint?: [number, number, number]; clear?: [number, number, number] } | null): void;
  /** Bit i set = dynasty i fully readable offline; others drawn dimmer (still visible and tappable). 0x7f = all bright. */
  setDynastyHighlight(mask: number): void;
  /**
   * Dynasty view, part 1: only dynasties with their bit set are drawn and pickable; the others fade out in about half a
   * second (`immediate` skips the fade). 0 means all. Dust is never filtered. While 诗云模式 is on the whole sky is shown;
   * the mask is kept and applies again when the mode ends. Per-dynasty fades are one uniform array: no buffer is touched.
   */
  setDynastyFilter(mask: number, opts?: { immediate?: boolean }): void;
  /** Current mask and the opacity (0..1) each dynasty is drawn with right now, for overlays that must follow the fade (e.g. relation lines: use min of both ends). */
  getDynastyFilter(): { mask: number; show: number[] };
  /** Whether the poet's dynasty is shown now (on, and not still mostly faded out). Draw nothing for a poet where this is false. */
  isPoetVisible(poetIndex: PoetIndex): boolean;
  /**
   * Dynasty view, part 2: the positions (3 floats per star, same order as `stars.positions`) the stars rest at. They fly
   * there on the GPU (about `layoutMs`, staggered per star, source and target are uploaded once); null returns to the default
   * layout. 诗云模式 always uses the default layout and the chosen one comes back afterwards. Picking pauses while stars fly.
   * `project`, `pick`, `flyTo`, `revealAbove` and the relation lines use the positions the stars are heading to.
   */
  setLayout(positions: Float32Array | null, opts?: { immediate?: boolean; /** Multiplier for small stars (default 1), for a sparse galaxy; flies with the stars. */ starScale?: number }): void;
  /** Duration of a layout flight in ms; hosts time their camera flight to match. */
  layoutMs: number;
  setQuality(q: 'auto' | 'high' | 'low'): void;

  on<K extends keyof EngineEvents>(event: K, cb: (e: EngineEvents[K]) => void): () => void;
}

export type CreateEngine = (host: EngineHost, options: EngineOptions) => Engine;

/* ------------------------------------------------------------------ */
/* 5. Services (miniprogram/services)                                  */
/* ------------------------------------------------------------------ */

export type PackStatus = 'none' | 'queued' | 'downloading' | 'paused' | 'verifying' | 'ready' | 'error';

export interface PackState {
  id: string;
  status: PackStatus;
  bytesDone: number;
  bytesTotal: number;
  /** true for famous-selected (shipped in the main package). */
  builtin: boolean;
  error?: { code: OfflineErrorCode; message: string };
}

export type OfflineErrorCode =
  | 'NO_SERVER' // POETRY_BASE_URL empty
  | 'NETWORK'
  | 'HTTP'
  | 'CHECKSUM'
  | 'QUOTA' // USER_DATA_PATH quota (200MB) exceeded
  | 'VERSION' // manifest dataVersion != embedded dataVersion
  | 'CORRUPT';

export interface PoetPoemsResult {
  /** Where the poems came from. */
  source: 'pack' | 'single' | 'selected';
  /** false when only famous-selected data was available. */
  complete: boolean;
  poems: Poem[];
}

export interface OfflineStoreEvents {
  statechange: PackState;
  /** Fired when the set of fully-readable dynasties changes. */
  dynastymask: { mask: number };
}

export interface OfflineStore {
  init(): Promise<void>;
  /** Network fetch unless cached in memory; rejects with OfflineError on failure. */
  getManifest(opts?: { refresh?: boolean }): Promise<Manifest>;
  listPacks(): PackState[];
  download(packId: string): Promise<void>;
  pause(packId: string): void;
  remove(packId: string): Promise<void>;
  /** Bit i = every poet of dynasty i readable offline with complete poem lists. */
  readyDynastyMask(): number;
  /**
   * Lookup order: complete packs > single-file cache > network single file (only if allowNetwork)
   * > famous-selected (complete=false). Rejects with OfflineError when nothing is available.
   */
  getPoetPoems(poetIndex: PoetIndex, opts?: { allowNetwork?: boolean }): Promise<PoetPoemsResult>;
  storageUsage(): Promise<{ usedBytes: number; quotaBytes: number }>;
  on<K extends keyof OfflineStoreEvents>(event: K, cb: (e: OfflineStoreEvents[K]) => void): () => void;
}

export interface PoetSearchItem {
  poetIndex: PoetIndex;
  /** Set when matched through an alias, e.g. '东坡'. */
  matchedAlias?: string;
}

export interface PoemSearchFilters {
  /** Empty or omitted = all dynasties. */
  dynasties?: DynastyCode[];
  genre?: GenreCode;
  /** Only used when genre === 诗. */
  forms?: FormCode[];
  /** Only used when genre === 词. */
  cipaiId?: number;
  /** POEM_FLAG bits that must all be set, e.g. TANG300. */
  flags?: number;
}

export interface PoemSearchResult {
  total: number;
  items: CatalogRef[];
  /** Requested dynasties whose poems are not on the device; UI shows a download hint. */
  missingDynasties: DynastyCode[];
}

export interface SearchService {
  /** Sync; uses embedded data only. Rank: exact > prefix > contains > alias, then poemCount desc. */
  searchPoets(query: string, opts?: { dynasties?: DynastyCode[]; offset?: number; limit?: number }): {
    total: number;
    items: PoetSearchItem[];
  };
  /** Empty query + filters = browse. Scans only catalogs of packs on the device. */
  searchPoems(query: string, filters?: PoemSearchFilters, page?: { offset?: number; limit?: number }): Promise<PoemSearchResult>;
  listCipai(query?: string): { id: number; name: string; count: number }[];
  /** Free decompressed catalogs (call from the search page onHide/onUnload). */
  releaseCatalogs(): void;
  /** Trim, NFC, traditional->simplified per char. Exposed for tests. */
  normalizeQuery(q: string): string;
}

/* ------------------------------------------------------------------ */
/* 6. Pages and components                                             */
/* ------------------------------------------------------------------ */

export interface Settings {
  /** 'poets' = never touch the network; 'poems' = may fetch single poet files on demand. */
  mode: 'poets' | 'poems';
  /** Ask before downloading packs on non-Wi-Fi networks. */
  confirmCellular: boolean;
  /** First-launch mode chooser already shown. */
  onboarded: boolean;
  /** Global background music is on (services/audio.js). */
  bgm: boolean;
}

/** Payload sent from pages/search to pages/galaxy through the EventChannel event 'openPoet'. */
export interface OpenPoetPayload {
  poetIndex: PoetIndex;
  /** Expand this poem once the sheet has loaded; -1 or omitted = none. */
  poemIndex?: PoemIndex;
  from: 'search';
}

/** components/poet-sheet properties. */
export interface PoetSheetProps {
  /** -1 = closed */
  poetIndex: PoetIndex;
  focusPoemIndex: PoemIndex;
}

/** components/poet-sheet triggerEvent names and detail payloads. */
export interface PoetSheetEvents {
  close: {};
  /** The poet's poems were shown (counts as read). */
  viewed: { poetIndex: PoetIndex };
  /** The user opened (expanded) one poem. */
  poemread: { poetIndex: PoetIndex; poemIndex: PoemIndex };
  /** User asked to download the pack containing this poet. */
  requestpack: { packId: string };
  /** User wants to switch Settings.mode to 'poems'. */
  requestmode: { mode: 'poems' };
  /** User tapped a 诗友 chip: fly to and open that poet (the page also adds a hidden dynasty to the filter). */
  openpoet: { poetIndex: PoetIndex };
}
