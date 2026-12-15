// Renders the 诗签 card with canvas 2d, shows it as a quiet full-screen preview and hands the image
// path to the page (event `ready`) so the share flow can use it as the share cover.
const { POSTER_WIDTH, POSTER_HEIGHT } = require('../../shared/poster');

// The drawing code is in the data subpackage: loaded when the first poster is made.
function loadDraw() {
  return typeof require.async === 'function' ? require.async('../../pkg-data/poster-draw.js') : Promise.resolve(require('../../pkg-data/poster-draw.js'));
}

Component({
  properties: {
    open: { type: Boolean, value: false },
    spec: { type: Object, value: null },
  },

  data: { src: '', busy: false, error: '' },

  observers: {
    'open, spec'(open, spec) {
      if (open && spec) this.render(spec);
    },
  },

  methods: {
    render(spec) {
      const key = `${spec.kind || 'daily'}:${spec.dateKey}:${spec.poet}:${(spec.entries || []).map((e) => e.lines[0]).join('|')}:${(spec.tint || []).join(',')}`;
      if (this.data.src && this.key === key) {
        this.triggerEvent('ready', { path: this.data.src });
        return;
      }
      this.key = key;
      this.setData({ busy: true, error: '', src: '' });
      loadDraw().then(
        ({ drawPoster }) => this.paint(spec, drawPoster),
        () => this.fail('图片没能生成')
      );
    },

    paint(spec, drawPoster) {
      this.createSelectorQuery()
        .select('#poster')
        .fields({ node: true })
        .exec((res) => {
          const node = res && res[0] && res[0].node;
          if (!node) return this.fail('图片没能生成');
          try {
            node.width = POSTER_WIDTH;
            node.height = POSTER_HEIGHT;
            const ctx = node.getContext('2d');
            drawPoster(ctx, spec);
          } catch (err) {
            return this.fail('图片没能生成');
          }
          wx.canvasToTempFilePath({
            canvas: node,
            fileType: 'jpg',
            quality: 0.92,
            success: (out) => {
              this.setData({ src: out.tempFilePath, busy: false });
              this.triggerEvent('ready', { path: out.tempFilePath });
            },
            fail: () => this.fail('图片没能生成'),
          });
        });
    },

    fail(error) {
      this.key = '';
      this.setData({ busy: false, error });
    },

    save() {
      if (!this.data.src) return;
      wx.saveImageToPhotosAlbum({
        filePath: this.data.src,
        success: () => wx.showToast({ title: '已保存到相册', icon: 'none' }),
        fail: () => wx.showToast({ title: '没有保存成功，请检查相册权限', icon: 'none' }),
      });
    },

    close() {
      this.triggerEvent('close', {});
    },

    noop() {},
  },
});
