// Stub: replaced by the assistant worker.
import type { ChatModule } from '../../contracts/modules';
export { default as AssistantDock } from './AssistantDock.vue';

export const fetchDebrief: ChatModule['fetchDebrief'] = async () => ({
  text: 'Not bad, intern. The grid survived. Mostly.',
  mood: 'neutral',
});
