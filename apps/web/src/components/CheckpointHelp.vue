<script setup lang="ts">
/**
 * Explains checkpoint types in the planner sidebar.
 * Help is local presentation state; it never changes the route or its checkpoints.
 */
import { nextTick, ref } from 'vue'

defineProps<{ count: number }>()
const expanded = ref(false)
const helpButton = ref<HTMLButtonElement | null>(null)

function closeHelp() {
  if (!expanded.value) return
  expanded.value = false
  void nextTick(() => helpButton.value?.focus())
}

function onEscape(event: KeyboardEvent) {
  if (!expanded.value) return
  event.preventDefault()
  event.stopPropagation()
  closeHelp()
}
</script>

<template>
  <div class="checkpoint-help" @keydown.esc="onEscape">
    <div class="section-title-row">
      <div class="section-label checkpoint-help-label">
        CHECKPOINTS
        <button ref="helpButton" type="button" class="checkpoint-help-icon"
          aria-label="Help: Checkpoints" title="Help: Checkpoints"
          :aria-expanded="expanded" aria-controls="checkpoint-types-help"
          @click="expanded = !expanded">?</button>
      </div>
      <span class="count-pill">{{ count }}</span>
    </div>
    <section v-show="expanded" id="checkpoint-types-help" class="checkpoint-help-panel"
      aria-labelledby="checkpoint-types-title">
      <div class="checkpoint-help-heading">
        <h3 id="checkpoint-types-title">Checkpoint types</h3>
        <button type="button" class="checkpoint-help-close" aria-label="Close checkpoint help" @click="closeHelp">×</button>
      </div>
      <p>Checkpoints divide a route into riding segments and help estimate arrival and departure times.</p>
      <dl class="checkpoint-types">
        <div>
          <dt><i class="dot split" aria-hidden="true"></i> Split <span>Default: 0 min</span></dt>
          <dd>An intermediate point for pacing or tracking progress. A stop is not required.</dd>
        </div>
        <div>
          <dt><i class="dot rest" aria-hidden="true"></i> Rest Stop <span>Default: 15 min</span></dt>
          <dd>A planned break for recovery, food, water or resupply.</dd>
        </div>
        <div>
          <dt><i class="dot aid_station" aria-hidden="true"></i> Aid Station (A) <span>Default: 15 min</span></dt>
          <dd>A supply, assistance or event control location.</dd>
        </div>
        <div>
          <dt><i class="dot finish" aria-hidden="true"></i> Finish <span>Default: 0 min</span></dt>
          <dd>Marks the end of the plan at the target distance. ERP creates it automatically; it cannot be removed.</dd>
        </div>
      </dl>
      <p><strong>Auto Compute:</strong> Rest Stop and Aid Station stop durations may be adjusted, subject to your strategy and constraints. Split and Finish stop durations stay fixed. Estimated arrival times can still change as pacing changes.</p>
    </section>
  </div>
</template>

<style scoped>
.checkpoint-help-label { display: flex; align-items: center; gap: 7px; }
.checkpoint-help-icon {
  display: inline-flex; align-items: center; justify-content: center;
  width: 24px; height: 24px; padding: 0; border-radius: 50%; border: 1px solid #6485a4;
  color: #dcecff; background: #20374b; font-size: 14px; font-weight: 700; cursor: pointer; flex-shrink: 0;
  letter-spacing: normal;
}
.checkpoint-help-icon:hover, .checkpoint-help-icon[aria-expanded=true] { background: #304d65; border-color: #8db5d3; }
.checkpoint-help-icon:focus-visible, .checkpoint-help-close:focus-visible { outline: 2px solid #43d99b; outline-offset: 2px; }
.checkpoint-help-panel {
  background: #122b3d; border: 1px solid #3c596e; border-radius: 8px;
  padding: 12px; margin: 0 0 12px; color: #d0dfed; font-size: 12px; line-height: 1.5;
  overflow-wrap: anywhere;
}
.checkpoint-help-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.checkpoint-help-heading h3 { font-size: 13px; color: #e8eef6; margin: 0; }
.checkpoint-help-close {
  width: 26px; height: 26px; flex-shrink: 0; padding: 0;
  border: 1px solid #516b81; border-radius: 5px; background: #20374b;
  color: #e8eef6; font-size: 19px; cursor: pointer;
}
.checkpoint-help-panel p { margin: 9px 0; }
.checkpoint-help-panel p:last-child { margin-bottom: 0; }
.checkpoint-types { margin: 0; display: grid; gap: 10px; }
.checkpoint-types dt { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; font-weight: 700; color: #e8eef6; }
.checkpoint-types dt span { margin-left: auto; font-weight: 400; color: #a6b9cc; font-size: 11px; }
.checkpoint-types dd { margin: 2px 0 0 15px; }
</style>
