// State behind the galaxy dock: launch count (captions for the first launches only), the one-time
// hint, and the attention dots. Local only (wx storage key `shiyun:dock:v1`), pure and testable.

const STORAGE_KEY = 'shiyun:dock:v1';
const CAPTION_LAUNCHES = 3;

function defaults() {
  return { launches: 0, hintDone: false, dailySeen: '', seenMilestones: 0, seenSkins: 1 };
}

function normalize(raw) {
  const s = defaults();
  if (!raw || typeof raw !== 'object') return s;
  if (Number.isFinite(raw.launches) && raw.launches > 0) s.launches = Math.floor(raw.launches);
  s.hintDone = raw.hintDone === true;
  s.dailySeen = typeof raw.dailySeen === 'string' ? raw.dailySeen : '';
  if (Number.isFinite(raw.seenMilestones) && raw.seenMilestones > 0) s.seenMilestones = Math.floor(raw.seenMilestones);
  if (Number.isFinite(raw.seenSkins) && raw.seenSkins > 0) s.seenSkins = Math.floor(raw.seenSkins);
  return s;
}

function wxStorage() {
  return {
    get(key) {
      try {
        return wx.getStorageSync(key) || null;
      } catch (err) {
        return null;
      }
    },
    set(key, value) {
      try {
        wx.setStorageSync(key, value);
      } catch (err) {
        // Keep going without persistence.
      }
    },
  };
}

/** @param {{storage?: {get(key: string): any, set(key: string, value: any): void}}} [options] */
function createDockState(options) {
  const storage = (options && options.storage) || wxStorage();
  // Read-modify-write on every change so two page instances never overwrite each other with stale state.
  let state = normalize(storage.get(STORAGE_KEY));
  const load = () => {
    state = normalize(storage.get(STORAGE_KEY));
  };
  const save = () => storage.set(STORAGE_KEY, state);

  return {
    /** Call once per galaxy page load. Captions show for the first CAPTION_LAUNCHES launches; the hint once ever. */
    beginLaunch() {
      load();
      state.launches += 1;
      save();
      return { launch: state.launches, captions: state.launches <= CAPTION_LAUNCHES, hint: !state.hintDone };
    },
    markHintDone() {
      load();
      if (state.hintDone) return;
      state.hintDone = true;
      save();
    },
    /** Today's star was seen: its card appeared (auto-popup included), or the user opened it, its poster or the dock entry. */
    markDailySeen(dateKey) {
      load();
      state.dailySeen = dateKey;
      save();
    },
    /** The progress panel was opened: current milestones and unlocked skins are now "seen". */
    markProgressSeen(summary) {
      load();
      state.seenMilestones = summary.milestones.length;
      state.seenSkins = summary.skins.unlocked.length;
      save();
    },
    /**
     * @param {{milestones: number[], skins: {unlocked: string[]}, game: {today: {plays: number}}}} summary progress.getSummary()
     * @returns {{daily: boolean, progress: boolean, game: boolean}}
     */
    dots(summary, dateKey) {
      load();
      return {
        daily: state.dailySeen !== dateKey,
        progress: summary.milestones.length > state.seenMilestones || summary.skins.unlocked.length > state.seenSkins,
        game: !(summary.game && summary.game.today && summary.game.today.plays > 0),
      };
    },
    snapshot: () => Object.assign({}, state),
  };
}

module.exports = { STORAGE_KEY, CAPTION_LAUNCHES, createDockState };
