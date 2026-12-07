import { createApp, h, ref, shallowRef } from 'vue';
import { AssistantDock } from '..';
import { BALANCE, LEVEL_1, MockSim, StubController } from '../../../contracts/mocks';
import type { TourView } from '../../../contracts/modules';
import { C } from '../../../contracts/theme';
const sim = new MockSim();
sim.load(LEVEL_1, BALANCE);
const controller = shallowRef(new StubController(sim, BALANCE));
const tour = ref<TourView | null>(null);
(window as any).setTour = (t: TourView | null) => (tour.value = t);
(window as any).fire = (e: any) => (controller.value as any).listeners.forEach((l: any) => l(e));
const loop = (t: number) => { controller.value.update(t); requestAnimationFrame(loop); };
requestAnimationFrame(loop);
createApp({
  setup: () => () =>
    h('div', { style: { position: 'relative', width: '1280px', height: '720px', background: C.grass, overflow: 'hidden' } }, [
      tour.value?.target ? h('div', { style: { position: 'absolute', left: tour.value.target.x - 6 + 'px', top: tour.value.target.y - 6 + 'px', width: '12px', height: '12px', background: C.danger } }) : null,
      h(AssistantDock as any, { controller: controller.value, level: LEVEL_1, selected: null, tour: tour.value, ghost: null, onHighlight: (ids: string[]) => ((window as any).lastHighlight = ids), onTourNext: () => ((window as any).tourNext = ((window as any).tourNext ?? 0) + 1) }),
    ]),
}).mount('#app');
