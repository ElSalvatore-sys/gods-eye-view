<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { storeToRefs } from 'pinia';
import { VOICE_VISUALIZER_BARS } from '../../../voice/control.js';
import { createWaterfall } from '../../../voice/waterfall.js';
import { useVoiceStore } from '../../stores/voice.js';

// The dock waveform. Its bars change every animation frame while voice is
// live, so they render here alone, not with the rest of the control.
const { bars, view } = storeToRefs(useVoiceStore());
const barStyle = (index) => ({
  '--bar': index,
  ...(bars.value?.[index] && {
    '--audio-level': bars.value[index].level,
    '--audio-opacity': bars.value[index].opacity,
  }),
});

// The same levels drawn as falling water under a light (voice/waterfall.js).
// Layouts that want bars hide the canvas; the command bar shows it instead of
// the bars. While it is hidden (it then has no size), or voice is off, nothing
// is drawn.
const voiceMode = computed(() => view.value?.root?.assistantMode === 'voice');
const waterEl = ref(null);
const water = createWaterfall({ bars: VOICE_VISUALIZER_BARS });
let sizeObserver = null;
let frame = null;
let size = null;
let lastTime = null;

const stillMotion = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

function paint(now) {
  const canvas = waterEl.value;
  const ctx = canvas?.getContext('2d');
  if (!ctx || !size) return;
  const ratio = globalThis.devicePixelRatio || 1;
  const width = Math.round(size.width * ratio);
  const height = Math.round(size.height * ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  water.resize(size.width, size.height);
  const still = stillMotion();
  if (lastTime === null) {
    // Start with water already in the air, not with an empty frame.
    for (let i = 0; i < 20; i++) water.step(0.05, bars.value);
  }
  water.step(still || lastTime === null ? 0 : (now - lastTime) / 1000, bars.value);
  lastTime = now;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  water.draw(ctx);
  // Reduced motion: one still picture, redrawn only when the size changes.
  frame = still ? null : requestAnimationFrame(paint);
}

function stop() {
  if (frame !== null) cancelAnimationFrame(frame);
  frame = null;
  lastTime = null;
}

watch(waterEl, (element) => {
  sizeObserver?.disconnect();
  sizeObserver = null;
  size = null;
  stop();
  if (!element || typeof ResizeObserver !== 'function') return;
  sizeObserver = new ResizeObserver(([entry]) => {
    const { width, height } = entry.contentRect;
    size = width > 0 && height > 0 ? { width, height } : null;
    stop();
    if (size) frame = requestAnimationFrame(paint);
  });
  sizeObserver.observe(element);
});
onBeforeUnmount(() => {
  sizeObserver?.disconnect();
  stop();
});
</script>

<template>
  <div class="gev-voice-visualizer" aria-hidden="true">
        <span v-for="index in VOICE_VISUALIZER_BARS" :key="index" :style="barStyle(index - 1)"></span>
        <canvas v-if="voiceMode" ref="waterEl" class="gev-voice-wave"></canvas>
      </div>
</template>

<style scoped>
.gev-voice-wave { display: none; }
</style>
