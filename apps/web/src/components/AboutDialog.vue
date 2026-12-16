<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { buildMetadata } from '../buildMetadata'
import { API_BASE_URL, APPLICATION_MODE } from '../config/runtimeMode'
const mode = import.meta.env.MODE
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const backend = ref('Loading…')
onMounted(async () => {
  dialog.value?.showModal()
  try {
    const response = await fetch(`${API_BASE_URL}/version`, { credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(5000) }); if (!response.ok) throw Error(); const data = await response.json(); backend.value = typeof data.version === 'string' ? data.version : 'Unavailable' } catch { backend.value = 'Unavailable' }
})
</script>
<template>
  <dialog ref="dialog" class="erp-about" @close="emit('close')" @cancel.prevent="dialog?.close()"
    aria-labelledby="erp-about-title">
    <div class="modal-heading">
      <h2 id="erp-about-title"><span class="about-dialog-brand-mark" aria-hidden="true">⌁ </span>About Endurance Route Planner</h2>
      <button type="button" class="modal-close"
        aria-label="Close About dialog" autofocus @click="dialog?.close()">×</button>
    </div>
    <p>Plan endurance cycling routes, checkpoints, aid stations, rest stops and pacing.</p>
    <dl>
      <dt>Version</dt>
      <dd>{{ buildMetadata.version }}</dd>
      <dt>Build Date (UTC)</dt>
      <dd>{{ buildMetadata.buildDate || 'Development build' }}</dd>
      <dt>Git Revision</dt>
      <dd>{{ buildMetadata.commit || 'Unavailable' }}</dd>
      <dt>Application Mode</dt>
      <dd>{{ APPLICATION_MODE }} / {{ mode }}</dd>
      <dt>Backend Version</dt>
      <dd>{{ backend }}</dd>
    </dl>
    <p>
      <a href="https://georgedias.github.io/route_planner/"
        target="_blank" rel="noopener noreferrer">Documentation</a> · 
      <a :href="'https://github.com/georgedias/route_planner/releases/tag/v' + buildMetadata.version" 
        target="_blank" rel="noopener noreferrer">Release Notes</a> · 
      <a href="https://github.com/georgedias/route_planner"
        target="_blank" rel="noopener noreferrer">Repository</a> · 
      <a href="https://github.com/georgedias/route_planner/issues"
        target="_blank" rel="noopener noreferrer">Issues</a>
    </p>
  </dialog>
</template>
