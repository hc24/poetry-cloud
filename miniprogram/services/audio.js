// 全局背景音乐：一个 InnerAudioContext 在所有页面之间复用，切换页面不中断。
// 开关状态记在 SETTINGS.bgm 里（services/settings.js），下次启动沿用。
// 曲目放在 COS 上：小程序后台需把该域名加入 downloadFile 合法域名，否则真机播不响。
// 换曲目或改成本地文件（如 /assets/audio/bgm.mp3）时，只改 BGM_SRC。
const { getSettings, updateSettings } = require('./settings');

const BGM_SRC = 'https://poetry-1510382527.cos.ap-chengdu.myqcloud.com/assets/xjcy.mp3';

let ctx = null;
let playing = false;
const listeners = [];

function supported() {
  return typeof wx !== 'undefined' && typeof wx.createInnerAudioContext === 'function';
}

function isOn() {
  return getSettings().bgm !== false;
}

function isPlaying() {
  return playing;
}

function emit() {
  const state = { on: isOn(), playing };
  listeners.slice().forEach((cb) => cb(state));
}

/** 懒创建播放器；开发者工具或测试环境没有该 API 时安静地返回 null。 */
function context() {
  if (ctx || !supported()) return ctx;
  try {
    ctx = wx.createInnerAudioContext();
  } catch (err) {
    return null;
  }
  ctx.src = BGM_SRC;
  ctx.loop = true;
  // 音乐是用户自己打开的，不该被手机静音键吞掉。
  ctx.obeyMuteSwitch = false;
  ctx.onPlay(() => {
    playing = true;
    emit();
  });
  ctx.onPause(() => {
    playing = false;
    emit();
  });
  ctx.onStop(() => {
    playing = false;
    emit();
  });
  ctx.onError((err) => {
    playing = false;
    // 占位文件缺失或解码失败时只留一条控制台线索，不弹窗打扰。
    console.warn('[bgm] 背景音乐播放失败：', (err && err.errMsg) || err);
    emit();
  });
  return ctx;
}

/** 启动、回到前台、切换页面时调用：开着就继续放，已经在放就什么都不做。 */
function resume() {
  const c = context();
  if (c && isOn() && !playing) c.play();
}

/** 退到后台时静音，回到前台由 resume() 接上。 */
function suspend() {
  if (ctx && playing) ctx.pause();
}

function setOn(on) {
  updateSettings({ bgm: !!on });
  if (on) resume();
  else if (ctx && playing) ctx.pause();
  emit();
}

function toggle() {
  setOn(!isOn());
}

/** 订阅开关/播放状态变化，返回取消订阅函数。 */
function onChange(cb) {
  listeners.push(cb);
  return () => {
    const i = listeners.indexOf(cb);
    if (i >= 0) listeners.splice(i, 1);
  };
}

module.exports = {
  init: resume,
  resume,
  suspend,
  setOn,
  toggle,
  isOn,
  isPlaying,
  onChange,
  BGM_SRC,
};
