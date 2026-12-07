<script setup lang="ts">
defineProps<{ kind: string }>();
</script>

<template>
  <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <template v-if="kind === 'select'">
      <path d="M8 4 8 22 13 17 17 25 20 23 16 16 22 16Z" fill="var(--paper)" stroke="var(--ink)" stroke-width="2" stroke-linejoin="round" />
    </template>
    <template v-else-if="kind === 'tower'">
      <path d="M14 3 8 25M14 3l6 22M9 12h10M10 18h8M6 8h16" stroke="var(--ink)" stroke-width="2" fill="none" />
    </template>
    <template v-else-if="kind === 'solar'">
      <path d="M4 20 9 8h16l-5 12Z" fill="var(--solar)" stroke="var(--ink)" stroke-width="2" />
      <path d="M7 14h15M14 8l-3 12M19 8l-3 12" stroke="var(--paper)" stroke-width="1" />
    </template>
    <template v-else-if="kind === 'wind'">
      <path d="M14 12v14" stroke="var(--ink)" stroke-width="2" />
      <path d="M14 12 14 2M14 12l9 5M14 12l-9 5" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" />
    </template>
    <template v-else-if="kind === 'gas'">
      <rect x="5" y="12" width="18" height="13" fill="var(--paper-hover)" stroke="var(--ink)" stroke-width="2" />
      <rect x="16" y="4" width="4" height="8" fill="var(--paper-hover)" stroke="var(--ink)" stroke-width="2" />
    </template>
    <template v-else-if="kind === 'battery'">
      <rect x="5" y="8" width="18" height="14" rx="2" fill="var(--money)" stroke="var(--ink)" stroke-width="2" />
      <rect x="10" y="5" width="8" height="3" fill="var(--ink)" />
    </template>
    <template v-else>
      <path d="M6 22h16M9 22l2-12h6l2 12M12 6l4 4M16 6l-4 4" stroke="var(--danger)" stroke-width="2" fill="none" />
    </template>
  </svg>
</template>
