// Self-made test stub implementing the host/widget interface for smoke testing.
window.DaimonPetThree = {
  mount(el) {
    let state = 'idle';
    const ctx = el && el.getContext ? el.getContext('2d') : null;
    if (ctx) {
      ctx.fillStyle = '#3a9cff';
      ctx.fillRect(20, 20, 40, 40);
    }
    return {
      getBodyBounds() {
        return { x: 145, y: 259, width: 73, height: 73 };
      },
      setState(next) { state = next; },
      getState() { return state; },
      setCursor() {},
      resize() {},
      noteActivity() {},
      debugSlimeOverride() {},
      setPalette() {},
      setPaletteMix() {},
      setBodyFx() {},
      plead() {},
      setCrawlMotion() {}
    };
  }
};
