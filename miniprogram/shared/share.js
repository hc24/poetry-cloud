// Share cards for "send to friends" (onShareAppMessage) and Moments (onShareTimeline).
// The cover is a 5:4 image shipped in the main package.

const COVER = '/assets/share-cover.jpg';
const GALAXY_PATH = '/pages/galaxy/index';
const POET_PARAM = 'poet';

const TITLES = {
  app: '点亮三千年的诗人星空',
  timeline: '每一位诗人都是一颗星，点亮你的诗云宇宙',
  offline: '把三千年的诗装进手机，离线也能读',
  search: '想找的诗人和诗，在诗云里一搜就到',
};

function poetTitle(name, poemCount, timeline) {
  if (timeline) return poemCount > 0 ? `${name}：诗云宇宙里一颗有 ${poemCount} 首诗的星` : `${name}：诗云宇宙里的一颗星`;
  return poemCount > 0 ? `${name}在诗云里有 ${poemCount} 首诗，来看看TA的星` : `${name}是诗云里的一颗星，来看看TA的诗`;
}

function validPoetId(id) {
  return typeof id === 'string' && /^[0-9a-z]{1,8}$/.test(id);
}

/** poet: { name, poemCount, poetId } or null for the whole galaxy. */
function appMessage(poet, kind) {
  if (poet && validPoetId(poet.poetId)) {
    return { title: poetTitle(poet.name, poet.poemCount, false), path: `${GALAXY_PATH}?${POET_PARAM}=${poet.poetId}`, imageUrl: COVER };
  }
  return { title: TITLES[kind] || TITLES.app, path: GALAXY_PATH, imageUrl: COVER };
}

/** Share card for today's 诗签: the poster image as cover, deep link to the poet. */
function dailyMessage(daily, imagePath) {
  const title = `今日之星 · ${daily.name}：「${daily.lines[0].replace(/[，。？！；、]$/, '')}」`;
  if (validPoetId(daily.poetId)) return { title, path: `${GALAXY_PATH}?${POET_PARAM}=${daily.poetId}`, imageUrl: imagePath || COVER };
  return { title, path: GALAXY_PATH, imageUrl: imagePath || COVER };
}

/** A fished line (从云里捞诗): the couplet in the title, deep link to its poet. */
function fishMessage(entry, imagePath) {
  const first = String(entry.lines[0] || '').replace(/[，。？！；、]$/, '');
  const title = `「${first}」· ${entry.poet}《${entry.title}》`;
  const path = validPoetId(entry.poetId) ? `${GALAXY_PATH}?${POET_PARAM}=${entry.poetId}` : GALAXY_PATH;
  return { title, path, imageUrl: imagePath || COVER };
}

/** Moments cards carry a query string (no path): the page reopens with it in onLoad. */
function timeline(poet, kind) {
  if (poet && validPoetId(poet.poetId)) {
    return { title: poetTitle(poet.name, poet.poemCount, true), query: `${POET_PARAM}=${poet.poetId}`, imageUrl: COVER };
  }
  return { title: kind && kind !== 'app' ? TITLES[kind] : TITLES.timeline, query: '', imageUrl: COVER };
}

/**
 * Shows the share entries in the capsule menu; ignored where the API is missing.
 * Only the galaxy page offers Moments: a Moments card reopens the page it was shared from,
 * and search / offline are not good landing pages.
 */
function enableMenu(options) {
  const withTimeline = !options || options.timeline !== false;
  if (typeof wx !== 'undefined' && wx.showShareMenu) {
    try {
      wx.showShareMenu({ withShareTicket: false, menus: withTimeline ? ['shareAppMessage', 'shareTimeline'] : ['shareAppMessage'] });
    } catch (err) {
      // Older base libraries only know the default menu.
    }
  }
}

module.exports = { COVER, GALAXY_PATH, POET_PARAM, TITLES, appMessage, dailyMessage, fishMessage, timeline, enableMenu, validPoetId };
